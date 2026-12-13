const express = require('express');
const path = require('path');
const crypto = require('crypto');
const S = require('./public/slots');
const { createStore } = require('./src/store');

const LIMITS = { dates: 21, participants: 100, title: 80, description: 500, name: 30 };
const clean = (s, max) => String(s ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
const tokenEq = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function createApp({ dataFile, baseUrl = '' } = {}) {
  const store = createStore(dataFile, { events: {} });
  const db = store.data;
  const streams = new Map(); // eventId -> Set(res)
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  const slotsOf = e => S.buildSlots(e);
  const publicEvent = e => {
    const slots = slotsOf(e);
    const participants = Object.values(e.participants).map(p => ({ name: p.name, availability: p.availability, protected: !!p.pinHash, updatedAt: p.updatedAt }));
    return { id: e.id, title: e.title, description: e.description, dates: e.dates, startHour: e.startHour, endHour: e.endHour, slotMinutes: e.slotMinutes, timezone: e.timezone, createdAt: e.createdAt, final: e.final || null, slots, participants };
  };
  const broadcast = e => {
    const set = streams.get(e.id); if (!set) return;
    const payload = `event: update\ndata: ${JSON.stringify(publicEvent(e))}\n\n`;
    for (const res of set) res.write(payload);
  };
  const getEvent = (req, res) => { const e = db.events[req.params.id]; if (!e) res.status(404).json({ error: 'event not found' }); return e; };
  const isAdmin = (req, e) => tokenEq(req.get('x-admin-token') || req.query.token, e.adminToken);

  function validateEvent(b) {
    const title = clean(b.title, LIMITS.title);
    if (!title) return { error: 'title is required' };
    if (!Array.isArray(b.dates) || !b.dates.length || b.dates.length > LIMITS.dates) return { error: `dates must contain 1-${LIMITS.dates} days` };
    const dates = [...new Set(b.dates)];
    if (!dates.every(S.isValidDate)) return { error: 'dates must be YYYY-MM-DD' };
    const startHour = Number(b.startHour ?? 9), endHour = Number(b.endHour ?? 17), slotMinutes = Number(b.slotMinutes ?? 30);
    if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || startHour < 0 || endHour > 24 || startHour >= endHour) return { error: 'hours must satisfy 0 <= startHour < endHour <= 24' };
    if (![15, 30, 60].includes(slotMinutes)) return { error: 'slotMinutes must be 15, 30 or 60' };
    const timezone = b.timezone || 'UTC';
    if (!S.isValidTz(timezone)) return { error: 'unknown timezone' };
    if (dates.length * (endHour - startHour) * 60 / slotMinutes > 2000) return { error: 'too many slots — shorten the range or use bigger slots' };
    return { title, description: clean(b.description, LIMITS.description), dates: dates.sort(), startHour, endHour, slotMinutes, timezone };
  }

  app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'slotsync-planner', events: Object.keys(db.events).length }));

  app.post('/api/events', (req, res) => {
    const v = validateEvent(req.body || {}); if (v.error) return res.status(400).json({ error: v.error });
    const id = crypto.randomBytes(5).toString('base64url'), adminToken = crypto.randomBytes(16).toString('hex');
    db.events[id] = { id, ...v, adminToken, participants: {}, createdAt: Date.now() };
    store.save();
    res.status(201).json({ id, adminToken, url: `/e/${id}`, adminUrl: `/e/${id}?token=${adminToken}` });
  });

  app.get('/api/events/:id', (req, res) => { const e = getEvent(req, res); if (e) res.json({ ...publicEvent(e), isAdmin: isAdmin(req, e) }); });

  // Create or update your availability. An optional PIN protects your row from edits by others.
  app.put('/api/events/:id/participants/:name', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    const name = clean(decodeURIComponent(req.params.name), LIMITS.name);
    if (name.length < 1) return res.status(400).json({ error: 'name is required' });
    const key = name.toLowerCase();
    const existing = e.participants[key];
    const { availability, pin } = req.body || {};
    if (pin !== undefined && pin !== '' && !/^\d{4,8}$/.test(String(pin))) return res.status(400).json({ error: 'pin must be 4-8 digits' });
    if (existing?.pinHash && !(pin && tokenEq(hashPin(pin, existing.salt), existing.pinHash)) && !isAdmin(req, e)) return res.status(403).json({ error: 'this name is protected — enter its PIN' });
    if (!existing && Object.keys(e.participants).length >= LIMITS.participants) return res.status(409).json({ error: 'participant limit reached' });
    if (typeof availability !== 'object' || availability === null || Array.isArray(availability)) return res.status(400).json({ error: 'availability must be an object of slotIndex → level' });
    const total = slotsOf(e).length, clean2 = {};
    for (const [k, lvl] of Object.entries(availability)) {
      const i = Number(k);
      if (!Number.isInteger(i) || i < 0 || i >= total) return res.status(400).json({ error: `slot ${k} out of range` });
      if (lvl === 1 || lvl === 2) clean2[i] = lvl; else if (lvl !== 0) return res.status(400).json({ error: 'level must be 0, 1 or 2' });
    }
    const p = existing || { name, createdAt: Date.now() };
    p.availability = clean2; p.updatedAt = Date.now();
    if (!existing && pin) { p.salt = crypto.randomBytes(8).toString('hex'); p.pinHash = hashPin(pin, p.salt); }
    e.participants[key] = p;
    store.save(); broadcast(e);
    res.json({ name: p.name, slots: Object.keys(clean2).length, protected: !!p.pinHash });
  });

  app.delete('/api/events/:id/participants/:name', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    if (!isAdmin(req, e)) return res.status(403).json({ error: 'admin token required' });
    const key = decodeURIComponent(req.params.name).toLowerCase();
    if (!e.participants[key]) return res.status(404).json({ error: 'participant not found' });
    delete e.participants[key]; store.save(); broadcast(e); res.json({ ok: true });
  });

  app.get('/api/events/:id/best', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    const minutes = Number(req.query.duration || e.slotMinutes);
    if (!Number.isFinite(minutes) || minutes < e.slotMinutes || minutes % e.slotMinutes) return res.status(400).json({ error: `duration must be a multiple of ${e.slotMinutes} minutes` });
    const pub = publicEvent(e);
    res.json({ duration: minutes, participants: pub.participants.length, windows: S.bestWindows(pub.slots, pub.participants, minutes / e.slotMinutes, Math.min(20, Number(req.query.limit) || 5)) });
  });

  app.post('/api/events/:id/finalize', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    if (!isAdmin(req, e)) return res.status(403).json({ error: 'admin token required' });
    const { start, end } = req.body || {};
    if (start === null) { e.final = null; store.save(); broadcast(e); return res.json({ final: null }); }
    const slots = slotsOf(e), len = S.slotLen(slots);
    if (!slots.some(s => s.start === start) || !Number.isFinite(end) || end <= start || (end - start) % len || end - start > 12 * 3600000) return res.status(400).json({ error: 'start must be a slot start and end a later slot boundary' });
    e.final = { start, end, at: Date.now() };
    store.save(); broadcast(e);
    res.json({ final: e.final });
  });

  app.get('/api/events/:id/ics', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    if (!e.final) return res.status(409).json({ error: 'event is not finalized yet' });
    res.type('text/calendar').set('Content-Disposition', `attachment; filename="${e.id}.ics"`)
      .send(S.toICS({ id: e.id, title: e.title, description: e.description, start: e.final.start, end: e.final.end, url: `${baseUrl || req.protocol + '://' + req.get('host')}/e/${e.id}` }));
  });

  app.get('/api/events/:id/csv', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    const pub = publicEvent(e), q = s => `"${String(s).replace(/"/g, '""')}"`;
    const head = ['slot_start_utc', ...pub.participants.map(p => p.name)].map(q).join(',');
    const rows = pub.slots.map(s => [new Date(s.start).toISOString(), ...pub.participants.map(p => ({ 2: 'yes', 1: 'if-needed' }[p.availability[s.i]] || ''))].map(q).join(','));
    res.type('text/csv').set('Content-Disposition', `attachment; filename="${e.id}.csv"`).send([head, ...rows].join('\n'));
  });

  app.delete('/api/events/:id', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    if (!isAdmin(req, e)) return res.status(403).json({ error: 'admin token required' });
    delete db.events[e.id]; store.save();
    for (const r of streams.get(e.id) || []) { r.write('event: deleted\ndata: {}\n\n'); r.end(); }
    streams.delete(e.id);
    res.json({ ok: true });
  });

  // Live updates: everyone viewing the event sees new availability instantly.
  app.get('/api/events/:id/stream', (req, res) => {
    const e = getEvent(req, res); if (!e) return;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.flushHeaders();
    res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ viewers: (streams.get(e.id)?.size || 0) + 1 })}\n\n`);
    if (!streams.has(e.id)) streams.set(e.id, new Set());
    streams.get(e.id).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); streams.get(e.id)?.delete(res); });
  });

  app.get('/e/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'event.html')));
  app.locals.flush = () => store.flush();
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createApp({ dataFile: process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json'), baseUrl: process.env.BASE_URL || '' })
    .listen(PORT, () => console.log(`SlotSync running at http://localhost:${PORT}`));
}
module.exports = { createApp };
