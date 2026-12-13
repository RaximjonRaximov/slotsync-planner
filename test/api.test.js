const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');

const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slotsync-')), 'db.json');
const app = createApp({ dataFile });
let server, base;
const req = (u, { method = 'GET', body, headers = {} } = {}) => fetch(base + u, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
const json = async r => ({ status: r.status, ...(await r.json()) });

test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => server.close());

const NEW = { title: 'Team retro', dates: ['2026-12-15', '2026-12-14'], startHour: 9, endHour: 12, slotMinutes: 30, timezone: 'Asia/Tashkent' };
let ev;

test('creates an event and validates input', async () => {
  for (const bad of [{ ...NEW, title: '' }, { ...NEW, dates: [] }, { ...NEW, dates: ['2026-02-30'] }, { ...NEW, startHour: 12, endHour: 9 }, { ...NEW, slotMinutes: 20 }, { ...NEW, timezone: 'Mars/Base' }])
    assert.strictEqual((await req('/api/events', { method: 'POST', body: bad })).status, 400);
  ev = await json(await req('/api/events', { method: 'POST', body: NEW }));
  assert.strictEqual(ev.status, 201);
  assert.match(ev.adminToken, /^[0-9a-f]{32}$/);
  const got = await json(await req('/api/events/' + ev.id));
  assert.strictEqual(got.slots.length, 12);
  assert.strictEqual(new Date(got.slots[0].start).toISOString(), '2026-12-14T04:00:00.000Z');
  assert.strictEqual(got.isAdmin, false);
  assert.strictEqual(got.adminToken, undefined);
  assert.strictEqual((await json(await req('/api/events/' + ev.id, { headers: { 'x-admin-token': ev.adminToken } }))).isAdmin, true);
});

test('participants save availability; PIN protects edits', async () => {
  const put = (name, body, headers) => req(`/api/events/${ev.id}/participants/${encodeURIComponent(name)}`, { method: 'PUT', body, headers });
  assert.strictEqual((await put('Ali', { availability: { 0: 2, 1: 2, 2: 1 } })).status, 200);
  assert.strictEqual((await put('Vali', { availability: { 1: 2, 2: 2 }, pin: '1234' })).status, 200);
  assert.strictEqual((await put('Guli', { availability: { 1: 2, 2: 2, 6: 2 } })).status, 200);
  assert.strictEqual((await put('vali', { availability: {} })).status, 403);
  assert.strictEqual((await put('Vali', { availability: {}, pin: '9999' })).status, 403);
  assert.strictEqual((await put('Vali', { availability: { 1: 2, 2: 2, 3: 1 }, pin: '1234' })).status, 200);
  assert.strictEqual((await put('X', { availability: { 99: 2 } })).status, 400);
  assert.strictEqual((await put('X', { availability: { 1: 5 } })).status, 400);
  assert.strictEqual((await put('X', { availability: {}, pin: 'abc' })).status, 400);
  const got = await json(await req('/api/events/' + ev.id));
  assert.strictEqual(got.participants.length, 3);
  assert.strictEqual(got.participants.find(p => p.name === 'Vali').protected, true);
  assert.ok(!JSON.stringify(got).includes('pinHash'));
});

test('best windows rank the time everyone can make', async () => {
  const one = await json(await req(`/api/events/${ev.id}/best?duration=30`));
  assert.strictEqual(one.windows[0].startIndex, 1);
  assert.ok(one.windows[0].everyone);
  const hour = await json(await req(`/api/events/${ev.id}/best?duration=60`));
  assert.strictEqual(hour.windows[0].startIndex, 1);
  assert.deepStrictEqual(hour.windows[0].available.sort(), ['Guli', 'Vali']);
  assert.deepStrictEqual(hour.windows[0].ifNeeded, ['Ali']);
  assert.strictEqual((await req(`/api/events/${ev.id}/best?duration=45`)).status, 400);
});

test('organizer finalizes and attendees download .ics and CSV', async () => {
  const got = await json(await req('/api/events/' + ev.id));
  const start = got.slots[1].start, end = got.slots[3].start;
  assert.strictEqual((await req(`/api/events/${ev.id}/ics`)).status, 409);
  assert.strictEqual((await req(`/api/events/${ev.id}/finalize`, { method: 'POST', body: { start, end } })).status, 403);
  assert.strictEqual((await req(`/api/events/${ev.id}/finalize`, { method: 'POST', body: { start: start + 1, end }, headers: { 'x-admin-token': ev.adminToken } })).status, 400);
  const f = await json(await req(`/api/events/${ev.id}/finalize`, { method: 'POST', body: { start, end }, headers: { 'x-admin-token': ev.adminToken } }));
  assert.strictEqual(f.final.start, start);
  const ics = await (await req(`/api/events/${ev.id}/ics`)).text();
  assert.match(ics, /DTSTART:20261214T043000Z/); assert.match(ics, /SUMMARY:Team retro/);
  const csv = await (await req(`/api/events/${ev.id}/csv`)).text();
  assert.match(csv.split('\n')[0], /"slot_start_utc","Ali","Vali","Guli"/);
  assert.match(csv.split('\n')[2], /"yes","yes","yes"/);
});

test('live stream pushes updates to viewers', async () => {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/events/${ev.id}/stream`, { signal: ctrl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  const until = async pat => { while (!pat.test(buf)) buf += dec.decode((await reader.read()).value); };
  await until(/event: hello/);
  await req(`/api/events/${ev.id}/participants/Nodir`, { method: 'PUT', body: { availability: { 4: 2 } } });
  await until(/event: update[\s\S]*Nodir/);
  ctrl.abort();
});

test('admin removes participants, deletes event; data persists', async () => {
  const H = { 'x-admin-token': ev.adminToken };
  assert.strictEqual((await req(`/api/events/${ev.id}/participants/Nodir`, { method: 'DELETE' })).status, 403);
  assert.strictEqual((await req(`/api/events/${ev.id}/participants/Nodir`, { method: 'DELETE', headers: H })).status, 200);
  app.locals.flush();
  const disk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.strictEqual(Object.keys(disk.events[ev.id].participants).length, 3);
  assert.ok(disk.events[ev.id].participants.vali.pinHash);
  assert.strictEqual((await req(`/api/events/${ev.id}`, { method: 'DELETE', headers: H })).status, 200);
  assert.strictEqual((await req(`/api/events/${ev.id}`)).status, 404);
  assert.strictEqual((await fetch(`${base}/e/${ev.id}`)).status, 200); // page itself still renders (shows "not found")
});
