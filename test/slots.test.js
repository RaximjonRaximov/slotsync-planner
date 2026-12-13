const test = require('node:test');
const assert = require('node:assert');
const S = require('../public/slots');

test('zonedToUtc converts wall-clock times across zones and DST', () => {
  assert.strictEqual(new Date(S.zonedToUtc('2026-12-14', 9 * 60, 'Asia/Tashkent')).toISOString(), '2026-12-14T04:00:00.000Z');
  assert.strictEqual(new Date(S.zonedToUtc('2026-07-01', 9 * 60, 'Europe/London')).toISOString(), '2026-07-01T08:00:00.000Z');
  assert.strictEqual(new Date(S.zonedToUtc('2026-01-15', 9 * 60, 'Europe/London')).toISOString(), '2026-01-15T09:00:00.000Z');
  assert.strictEqual(new Date(S.zonedToUtc('2026-03-09', 9 * 60, 'America/New_York')).toISOString(), '2026-03-09T13:00:00.000Z'); // day after DST start
});

test('buildSlots creates a sorted date × time grid', () => {
  const slots = S.buildSlots({ dates: ['2026-12-15', '2026-12-14'], startHour: 9, endHour: 11, slotMinutes: 30, timezone: 'UTC' });
  assert.strictEqual(slots.length, 8);
  assert.strictEqual(slots[0].date, '2026-12-14');
  assert.strictEqual(slots[4].col, 1);
  assert.strictEqual(slots[1].start - slots[0].start, 30 * 60000);
  assert.strictEqual(S.slotLen(slots), 30 * 60000);
});

test('date and timezone validation', () => {
  assert.ok(S.isValidDate('2028-02-29')); assert.ok(!S.isValidDate('2026-02-30')); assert.ok(!S.isValidDate('26-1-1'));
  assert.ok(S.isValidTz('Asia/Tashkent')); assert.ok(!S.isValidTz('Mars/Olympus'));
});

test('bestWindows requires availability for every slot and never spans days', () => {
  const slots = S.buildSlots({ dates: ['2026-12-14', '2026-12-15'], startHour: 9, endHour: 10, slotMinutes: 30, timezone: 'UTC' });
  const ps = [
    { name: 'A', availability: { 0: 2, 1: 2, 2: 2 } },
    { name: 'B', availability: { 1: 2, 2: 2 } },
    { name: 'C', availability: { 0: 1, 1: 2 } },
  ];
  const w = S.bestWindows(slots, ps, 2);
  assert.strictEqual(w[0].startIndex, 0);
  assert.deepStrictEqual(w[0].available, ['A']);
  assert.deepStrictEqual(w[0].ifNeeded, ['C']);
  assert.ok(w.every(x => x.startIndex !== 1)); // slots 1-2 cross midnight to the next date
  const single = S.bestWindows(slots, ps, 1);
  assert.strictEqual(single[0].startIndex, 1); assert.ok(single[0].everyone);
});

test('ICS output is valid and escaped', () => {
  const ics = S.toICS({ id: 'x1', title: 'Retro, Q4; plan', description: 'line1\nline2', start: Date.UTC(2026, 11, 14, 4), end: Date.UTC(2026, 11, 14, 5) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261214T040000Z/);
  assert.match(ics, /SUMMARY:Retro\\, Q4\\; plan/);
  assert.match(ics, /DESCRIPTION:line1\\nline2/);
});
