const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
async function api(url, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || r.statusText), { status: r.status });
  return d;
}
function fillTimezones(select, selected) {
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [mine, 'UTC', 'Asia/Tashkent', 'Europe/London', 'America/New_York'];
  if (!zones.includes('UTC')) zones = ['UTC', ...zones];
  if (!zones.includes(mine)) zones.unshift(mine);
  select.innerHTML = zones.map(z => `<option ${z === (selected || mine) ? 'selected' : ''}>${z}</option>`).join('');
}
