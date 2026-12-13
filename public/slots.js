/* SlotSync core — time-zone-safe slot generation, availability analysis and ICS export (UMD: browser + Node). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Slots = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const fmtCache = {};
  function partsIn(tz, ms) {
    const f = fmtCache[tz] ||= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const o = {}; for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = +p.value;
    return o;
  }
  // Offset (ms) of tz from UTC at instant ms.
  function tzOffset(tz, ms) {
    const p = partsIn(tz, ms);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  // Convert a wall-clock time in tz to a UTC instant (handles DST by re-checking the offset).
  function zonedToUtc(dateStr, minutes, tz) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const guess = Date.UTC(y, m - 1, d, 0, minutes);
    let ms = guess - tzOffset(tz, guess);
    const ms2 = guess - tzOffset(tz, ms);
    return ms2;
  }
  function isValidTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (_) { return false; } }
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function isValidDate(s) { if (!DATE_RE.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }

  // Build the slot grid: rows = time-of-day, cols = dates. Each slot is a UTC start instant.
  function buildSlots({ dates, startHour, endHour, slotMinutes, timezone }) {
    const slots = [];
    const sorted = [...dates].sort();
    sorted.forEach((date, col) => {
      for (let min = startHour * 60, row = 0; min < endHour * 60; min += slotMinutes, row++) {
        slots.push({ i: slots.length, date, col, row, start: zonedToUtc(date, min, timezone) });
      }
    });
    return slots;
  }

  // levels: 2 = available, 1 = if needed. participants: [{ name, availability: { [slotIndex]: level } }]
  function heat(slots, participants) {
    return slots.map(s => {
      const yes = [], maybe = [];
      for (const p of participants) { const v = p.availability[s.i]; if (v === 2) yes.push(p.name); else if (v === 1) maybe.push(p.name); }
      return { i: s.i, yes, maybe, score: yes.length + maybe.length * 0.5 };
    });
  }

  // Rank meeting windows of `length` consecutive slots on the same date.
  function bestWindows(slots, participants, length = 1, limit = 5) {
    const h = heat(slots, participants), out = [];
    const n = participants.length;
    for (let k = 0; k + length <= slots.length; k++) {
      const win = slots.slice(k, k + length);
      if (win.some(s => s.date !== win[0].date)) continue;
      // A person counts as available for the window only if they are available for every slot in it.
      let all = 0, partial = 0; const who = [], ifNeeded = [];
      for (const p of participants) {
        const levels = win.map(s => p.availability[s.i] || 0), min = Math.min(...levels);
        if (min === 2) { all++; who.push(p.name); } else if (min === 1) { partial++; ifNeeded.push(p.name); }
      }
      if (!all && !partial) continue;
      out.push({ startIndex: k, start: win[0].start, end: win[win.length - 1].start + slotLen(slots), available: who, ifNeeded, missing: participants.filter(p => !who.includes(p.name) && !ifNeeded.includes(p.name)).map(p => p.name), score: all + partial * 0.5, everyone: all === n });
    }
    return out.sort((a, b) => b.score - a.score || a.start - b.start).slice(0, limit);
  }
  function slotLen(slots) {
    for (let k = 1; k < slots.length; k++) if (slots[k].date === slots[0].date) return slots[k].start - slots[0].start;
    return 30 * 60000;
  }

  // RFC 5545 calendar file for the finalized meeting.
  function toICS({ id, title, description = '', start, end, url = '' }) {
    const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const escTxt = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const fold = line => line.length <= 75 ? line : line.match(/.{1,74}/g).join('\r\n ');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SlotSync//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      `UID:${id}@slotsync`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      fold(`SUMMARY:${escTxt(title)}`), fold(`DESCRIPTION:${escTxt(description + (url ? `\n${url}` : ''))}`), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
  }

  return { zonedToUtc, tzOffset, partsIn, isValidTz, isValidDate, buildSlots, heat, bestWindows, slotLen, toICS };
});
