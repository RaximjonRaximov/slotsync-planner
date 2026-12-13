/* SlotSync event page: paint availability, live group heatmap, ranked windows, organizer finalize. */
const id = location.pathname.split('/').pop();
const params = new URLSearchParams(location.search);
const token = params.get('token') || localStorage.getItem('slotsync-admin-' + id) || '';
if (params.get('token')) localStorage.setItem('slotsync-admin-' + id, params.get('token'));
const E = { ev: null, me: null, pin: '', mine: {}, brush: 2, viewTz: localStorage.getItem('slotsync-tz') || Intl.DateTimeFormat().resolvedOptions().timeZone, focus: null, pick: null, isAdmin: false, best: [] };
const adminHeaders = () => token ? { 'x-admin-token': token } : {};

const fmt = (ms, opts) => new Intl.DateTimeFormat(undefined, { timeZone: E.viewTz, ...opts }).format(new Date(ms));
const timeLabel = ms => fmt(ms, { hour: '2-digit', minute: '2-digit', hour12: false });
const rangeLabel = (a, b) => `${fmt(a, { weekday: 'short', day: 'numeric', month: 'short' })}, ${timeLabel(a)}–${timeLabel(b)}`;

// ---------- Grid ----------
function gridShape() {
  const ev = E.ev, cols = ev.dates.length, rows = ev.slots.length / cols;
  return { cols, rows };
}
function buildGrid(el, kind) {
  const ev = E.ev, { cols, rows } = gridShape();
  el.style.gridTemplateColumns = `48px repeat(${cols}, minmax(38px, 1fr))`;
  let html = '<div></div>';
  for (let c = 0; c < cols; c++) { const s = ev.slots[c * rows]; html += `<div class="h">${fmt(s.start, { weekday: 'short' })}<b>${fmt(s.start, { day: 'numeric', month: 'short' })}</b></div>`; }
  const perHour = 60 / ev.slotMinutes;
  for (let r = 0; r < rows; r++) {
    const s0 = ev.slots[r];
    html += `<div class="t">${r % perHour === 0 ? timeLabel(s0.start) : ''}</div>`;
    for (let c = 0; c < cols; c++) { const i = c * rows + r; html += `<div class="c ${r % perHour === 0 && r ? 'hour' : ''}" data-i="${i}" data-k="${kind}"></div>`; }
  }
  el.innerHTML = html;
}
function paintMine() { document.querySelectorAll('#mine .c').forEach(c => { const l = E.mine[c.dataset.i] || 0; c.className = c.className.replace(/ ?l[12]/g, '') + (l ? ' l' + l : ''); }); }
function paintGroup() {
  const ev = E.ev, ps = E.focus ? ev.participants.filter(p => p.name === E.focus) : ev.participants;
  const heat = Slots.heat(ev.slots, ps), max = Math.max(1, ps.length);
  const fin = ev.final, len = Slots.slotLen(ev.slots);
  document.querySelectorAll('#group .c').forEach(c => {
    const h = heat[c.dataset.i], s = ev.slots[c.dataset.i];
    c.style.background = h.score ? mix(h.score / max) : '';
    c.classList.toggle('fin', !!fin && s.start >= fin.start && s.start < fin.end);
    c.classList.toggle('pick', !!E.pick && pickSet().has(+c.dataset.i));
  });
  $('#scale').innerHTML = [0.15, 0.4, 0.65, 0.9, 1].map(f => `<div style="flex:1;background:${mix(f)}"></div>`).join('');
  $('#scale-max').textContent = ps.length;
}
function mix(f) { const a = [241, 239, 234], b = [26, 140, 92]; return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * Math.min(1, f))).join(',')})`; }

// ---------- Painting ----------
let drag = null;
function cellFromEvent(e) { const t = document.elementFromPoint(e.clientX, e.clientY); return t && t.classList.contains('c') ? t : null; }
document.addEventListener('pointerdown', e => {
  const c = e.target.closest('.c'); if (!c) return;
  e.preventDefault();
  if (c.dataset.k === 'mine') { const i = +c.dataset.i; drag = { kind: 'mine', level: E.brush === 2 && E.mine[i] === 2 ? 0 : E.brush }; setMine(i, drag.level); }
  else if (c.dataset.k === 'group' && E.isAdmin) { drag = { kind: 'group' }; E.pick = { a: +c.dataset.i, b: +c.dataset.i }; paintGroup(); }
});
document.addEventListener('pointermove', e => {
  const c = cellFromEvent(e);
  if (drag && c && c.dataset.k === drag.kind) {
    if (drag.kind === 'mine') setMine(+c.dataset.i, drag.level);
    else { const a = E.ev.slots[E.pick.a], s = E.ev.slots[+c.dataset.i]; if (s.date === a.date) { E.pick.b = +c.dataset.i; paintGroup(); } }
  }
  showTip(e, c);
});
document.addEventListener('pointerup', () => {
  if (!drag) return;
  if (drag.kind === 'mine') saveSoon();
  else if (drag.kind === 'group' && E.pick) { const [a, b] = [Math.min(E.pick.a, E.pick.b), Math.max(E.pick.a, E.pick.b)]; const start = E.ev.slots[a].start, end = E.ev.slots[b].start + Slots.slotLen(E.ev.slots); if (confirm(`Set the final time to ${rangeLabel(start, end)}?`)) finalize(start, end); E.pick = null; paintGroup(); }
  drag = null;
});
const pickSet = () => { const [a, b] = [Math.min(E.pick.a, E.pick.b), Math.max(E.pick.a, E.pick.b)]; const s = new Set(); for (let i = a; i <= b; i++) s.add(i); return s; };
function setMine(i, level) { if (level) E.mine[i] = level; else delete E.mine[i]; const c = document.querySelector(`#mine .c[data-i="${i}"]`); if (c) { c.classList.remove('l1', 'l2'); if (level) c.classList.add('l' + level); } $('#save-state').textContent = 'unsaved…'; }

let saveT;
function saveSoon() { clearTimeout(saveT); saveT = setTimeout(save, 400); }
async function save() {
  try {
    await api(`/api/events/${id}/participants/${encodeURIComponent(E.me)}`, { method: 'PUT', body: { availability: E.mine, pin: E.pin || undefined }, headers: adminHeaders() });
    $('#save-state').textContent = '✓ saved';
  } catch (e) { $('#save-state').textContent = ''; toast('⚠ ' + e.message); }
}

// ---------- Tooltip ----------
function showTip(e, c) {
  const tip = $('#tip');
  if (!c || c.dataset.k !== 'group') { tip.classList.add('hidden'); $('#hover-info').textContent = ''; return; }
  const ev = E.ev, i = +c.dataset.i, s = ev.slots[i], h = Slots.heat([s], ev.participants)[0];
  const off = ev.participants.filter(p => !h.yes.includes(p.name) && !h.maybe.includes(p.name)).map(p => p.name);
  tip.innerHTML = `<div>${esc(rangeLabel(s.start, s.start + Slots.slotLen(ev.slots)))}</div>${h.yes.length ? `<b>✓ ${h.yes.map(esc).join(', ')}</b><br>` : ''}${h.maybe.length ? `<i>~ ${h.maybe.map(esc).join(', ')}</i><br>` : ''}${off.length ? `<span style="opacity:.6">✗ ${off.map(esc).join(', ')}</span>` : ''}`;
  tip.style.left = Math.min(innerWidth - 270, e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px'; tip.classList.remove('hidden');
  $('#hover-info').textContent = `${h.yes.length}/${ev.participants.length} free`;
}

// ---------- Sidebar ----------
function renderPeople() {
  const ps = E.ev.participants;
  $('#pcount').textContent = ps.length; $('#c-people').textContent = `👥 ${ps.length} responded`;
  $('#people').innerHTML = ps.length ? ps.map(p => `<div class="p ${E.focus && E.focus !== p.name ? 'dim' : ''} ${E.focus === p.name ? 'on' : ''}" data-n="${esc(p.name)}"><span>${p.protected ? '🔒 ' : ''}${esc(p.name)}</span><span class="muted small">${Object.keys(p.availability).length} slots${E.isAdmin ? ` <a href="#" data-del="${esc(p.name)}">✕</a>` : ''}</span></div>`).join('') : '<p class="muted small">No responses yet. Share the invite link!</p>';
}
async function renderBest() {
  try {
    const r = await api(`/api/events/${id}/best?duration=${$('#duration').value}`);
    E.best = r.windows;
    $('#best').innerHTML = r.windows.length ? r.windows.map((w, k) => `<div class="w ${w.everyone ? 'all' : ''}" data-k="${k}">${w.everyone ? '⭐ ' : ''}<b>${esc(rangeLabel(w.start, w.end))}</b><small>${w.available.length}/${r.participants} available${w.ifNeeded.length ? ` · ${w.ifNeeded.length} if needed` : ''}${w.missing.length ? ` · missing: ${w.missing.map(esc).join(', ')}` : ''}</small></div>`).join('') : '<p class="muted small">Best times will appear once people respond.</p>';
  } catch (_) {}
}
function renderFinal() {
  const f = E.ev.final;
  $('#final').classList.toggle('hidden', !f);
  if (f) { $('#final-text').textContent = `${rangeLabel(f.start, f.end)} (${E.viewTz})`; $('#ics').href = `/api/events/${id}/ics`; }
  $('#unfinal').classList.toggle('hidden', !E.isAdmin);
}
function renderAll(rebuild) {
  const ev = E.ev;
  document.title = `${ev.title} · SlotSync`;
  $('#title').textContent = ev.title; $('#desc').textContent = ev.description;
  $('#c-tz').textContent = `🌍 organizer: ${ev.timezone}`;
  if (rebuild) { buildGrid($('#group'), 'group'); if (E.me) buildGrid($('#mine'), 'mine'); }
  if (E.me) paintMine();
  paintGroup(); renderPeople(); renderFinal(); renderBest();
}

// ---------- Actions ----------
async function finalize(start, end) {
  try { const r = await api(`/api/events/${id}/finalize`, { method: 'POST', body: { start, end }, headers: adminHeaders() }); E.ev.final = r.final; renderFinal(); paintGroup(); toast(start === null ? 'Event reopened' : '✅ Final time set'); }
  catch (e) { toast('⚠ ' + e.message); }
}
function join(name, pin) {
  name = name.trim(); if (!name) return toast('Enter your name');
  E.me = name; E.pin = pin;
  const existing = E.ev.participants.find(p => p.name.toLowerCase() === name.toLowerCase());
  E.mine = existing ? { ...existing.availability } : {};
  if (existing) E.me = existing.name;
  localStorage.setItem('slotsync-me-' + id, JSON.stringify({ name: E.me, pin }));
  $('#join-box').classList.add('hidden'); $('#me-box').classList.remove('hidden'); $('#me-name').textContent = E.me;
  buildGrid($('#mine'), 'mine'); paintMine();
  if (!existing) save();
}

$('#join').onclick = () => join($('#name').value, $('#pin').value);
$('#name').addEventListener('keydown', e => { if (e.key === 'Enter') $('#join').click(); });
$('#switch').onclick = e => { e.preventDefault(); E.me = null; localStorage.removeItem('slotsync-me-' + id); $('#join-box').classList.remove('hidden'); $('#me-box').classList.add('hidden'); };
$('#brush').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; E.brush = +b.dataset.l; $('#brush').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
$('#viewtz').onchange = e => { E.viewTz = e.target.value; localStorage.setItem('slotsync-tz', E.viewTz); renderAll(true); };
$('#duration').onchange = renderBest;
$('#people').addEventListener('click', async e => {
  const del = e.target.dataset.del;
  if (del) { e.preventDefault(); if (confirm(`Remove ${del}?`)) { try { await api(`/api/events/${id}/participants/${encodeURIComponent(del)}`, { method: 'DELETE', headers: adminHeaders() }); } catch (err) { toast('⚠ ' + err.message); } } return; }
  const p = e.target.closest('.p'); if (!p) return; E.focus = E.focus === p.dataset.n ? null : p.dataset.n; renderPeople(); paintGroup();
});
$('#best').addEventListener('click', e => { const w = e.target.closest('.w'); if (!w || !E.isAdmin) return; const win = E.best[w.dataset.k]; if (confirm(`Set the final time to ${rangeLabel(win.start, win.end)}?`)) finalize(win.start, win.end); });
$('#unfinal').onclick = () => finalize(null);
$('#share').onclick = () => navigator.clipboard.writeText(`${location.origin}/e/${id}`).then(() => toast('Invite link copied'));
$('#copy-admin').onclick = () => navigator.clipboard.writeText(`${location.origin}/e/${id}?token=${token}`).then(() => toast('Admin link copied — keep it private'));
$('#delete').onclick = async () => { if (!confirm('Delete this event for everyone?')) return; try { await api(`/api/events/${id}`, { method: 'DELETE', headers: adminHeaders() }); location.href = '/'; } catch (e) { toast('⚠ ' + e.message); } };
document.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { const i = $('#' + b.dataset.copy); i.select(); navigator.clipboard.writeText(i.value).then(() => toast('Copied')); });
$('#w-close').onclick = () => { $('#welcome').classList.add('hidden'); history.replaceState(null, '', `/e/${id}`); };

// ---------- Boot ----------
(async function init() {
  fillTimezones($('#viewtz'), E.viewTz);
  try { E.ev = await api(`/api/events/${id}`, { headers: adminHeaders() }); }
  catch (e) { $('#title').textContent = 'Event not found'; $('#desc').innerHTML = '<a href="/">Create a new event →</a>'; document.querySelector('.layout').classList.add('hidden'); return; }
  E.isAdmin = E.ev.isAdmin;
  $('#c-admin').classList.toggle('hidden', !E.isAdmin); $('#admin-tools').classList.toggle('hidden', !E.isAdmin); $('#admin-hint').classList.toggle('hidden', !E.isAdmin);
  $('#csv').href = `/api/events/${id}/csv`;
  const m = E.ev.slotMinutes;
  $('#duration').innerHTML = [m, m * 2, m * 3, m * 4, 120, 180].filter((v, k, a) => v % m === 0 && a.indexOf(v) === k && v <= 240).sort((a, b) => a - b).map(v => `<option value="${v}" ${v === 60 || (v === m && m > 60) ? 'selected' : ''}>${v >= 60 ? (v / 60) + ' h' : v + ' min'}</option>`).join('');
  renderAll(true);
  const saved = JSON.parse(localStorage.getItem('slotsync-me-' + id) || 'null');
  if (saved) join(saved.name, saved.pin);
  if (params.get('new') && E.isAdmin) { $('#w-invite').value = `${location.origin}/e/${id}`; $('#w-admin').value = `${location.origin}/e/${id}?token=${token}`; $('#welcome').classList.remove('hidden'); }
  // Live updates
  const es = new EventSource(`/api/events/${id}/stream`);
  es.addEventListener('update', e => { const fresh = JSON.parse(e.data); E.ev = { ...fresh, isAdmin: E.isAdmin }; renderAll(false); });
  es.addEventListener('deleted', () => { toast('This event was deleted'); setTimeout(() => location.href = '/', 1500); });
  es.onerror = () => $('#c-live').style.opacity = .4; es.onopen = () => $('#c-live').style.opacity = 1;
})();
