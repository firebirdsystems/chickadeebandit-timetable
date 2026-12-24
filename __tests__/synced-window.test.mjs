// Which days of a synced calendar can be trusted, and what becomes of rows that are not lessons. A day read as
// complete when the hub's list stopped partway through it would look like a timetable with lessons missing.
import { describe, expect, it } from 'vitest';
import { calendarSources, parseSyncedCalendar, sourceName, studentForCalendar } from '../src/synced.js';

const row = (startAt, endAt, more = {}) => ({ id: 'ical:u:1', connectionId: 'c', calendarName: null, title: 'Maths', startAt, endAt, allDay: false, ...more });
const lesson = (date, more) => row(`${date}T09:00:00Z`, `${date}T10:00:00Z`, more);
const parse = (rows, more = {}) => parseSyncedCalendar(rows, { timezone: 'UTC', source: 'c|', today: '2026-10-01', ...more });
const dates = (rows, more) => parse(rows, more).observations.map(o => o.date);
const addDays = (date, n) => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);
const days = (from, count) => Array.from({ length: count }, (_, i) => lesson(addDays(from, i)));

describe('the days read', () => {
  it('leave out today and the last day of the eight weeks', () => {
    const got = dates(days('2026-09-30', 60));
    expect([got[0], got.at(-1), got.length]).toEqual(['2026-10-02', '2026-11-25', 55]);
  });

  it('leave out a day more where the household’s date and the UTC date differ', () => {
    // Evening in Los Angeles: already 2 October in UTC.
    const west = dates(days('2026-09-30', 60), { now: '2026-10-02T03:00:00Z' });
    expect([west[0], west.at(-1)]).toEqual(['2026-10-03', '2026-11-25']);
    // Morning in Tokyo: still 1 October in UTC.
    const east = dates(days('2026-09-30', 60), { today: '2026-10-02', now: '2026-10-01T20:00:00Z' });
    expect([east[0], east.at(-1)]).toEqual(['2026-10-03', '2026-11-25']);
  });

  it('end before the point a full list can have been cut at', () => {
    const upTo = last => dates([...Array.from({ length: 499 - 20 }, () => lesson('2026-10-02', { connectionId: 'other' })), ...days('2026-10-02', 20), last]).at(-1);
    // Read at UTC+14, 15:00 on the 21st is 01:00 that day, so the 20th is the last whole one.
    expect(upTo(row('2026-10-21T15:00:00Z', '2026-10-21T16:00:00Z'))).toBe('2026-10-20');
    expect(upTo(row('2026-10-21T13:59:00Z', '2026-10-21T16:00:00Z'))).toBe('2026-10-19');
    // A bare date sorts as the start of that day.
    expect(upTo(row('2026-10-21', '2026-10-22', { allDay: true }))).toBe('2026-10-19');
    expect(parse([...days('2026-10-02', 20), ...Array.from({ length: 479 }, () => lesson('2026-10-02', { connectionId: 'other' }))]).observations).toHaveLength(20);
  });

  it('are none when tomorrow alone fills the list', () => {
    const full = parse(Array.from({ length: 500 }, () => lesson('2026-10-02')));
    expect(full).toEqual({ observations: [], warnings: [], errors: ['This student\'s synced calendars have too many events tomorrow to read. Import the school\'s calendar file (.ics) instead.'] });
  });

  it('come from the calendar chosen, with a reason when there is none', () => {
    expect(dates([lesson('2026-10-05', { calendarName: 'Work' }), lesson('2026-10-06')])).toEqual(['2026-10-06']);
    const none = { observations: [], warnings: [], errors: ['No events from this calendar yet. Sync it in Calendar, then try again.'] };
    expect(parse([lesson('2026-10-05')], { source: 'x|' })).toEqual(none);
    expect(parse(undefined)).toEqual(none);
  });
});

describe('rows that are not lessons', () => {
  const only = (...rows) => { const p = parse([...rows, lesson('2026-11-20')]); return { observations: p.observations.slice(0, -1), warnings: p.warnings.slice(1) }; };

  it('are skipped and counted, one or several', () => {
    const [D, bad] = ['2026-10-05', 'not a date'];
    const cases = [
      [row(`${D}T09:00:00Z`, `${D}T09:00:00Z`), '1 event starts and ends at the same time (such as a deadline) and was skipped.', '2 events start and end at the same time (such as a deadline) and were skipped.'],
      [row(`${D}T22:00:00Z`, `${addDays(D, 1)}T01:00:00Z`), '1 event runs past midnight and was skipped.', '2 events run past midnight and were skipped.'],
      [row(`${D}T22:00:00Z`, `${addDays(D, 2)}T00:00:00Z`), '1 event runs past midnight and was skipped.', '2 events run past midnight and were skipped.'],
    ];
    for (const broken of [row(bad, `${D}T10:00:00Z`), row(`${D}T09:00:00Z`, bad), row(`${D}T10:00:00Z`, `${D}T09:00:00Z`), row(`${D}T09:00:10Z`, `${D}T09:00:50Z`), row(bad, D, { allDay: true }), row(D, bad, { allDay: true })]) {
      cases.push([broken, '1 event has unreadable dates and was skipped.', '2 events have unreadable dates and were skipped.']);
    }
    for (const [r, one, two] of cases) {
      expect(only(r)).toEqual({ observations: [], warnings: [one] });
      expect(only(r, r)).toEqual({ observations: [], warnings: [two] });
    }
  });

  it('end at 23:59 when they run to midnight exactly', () => {
    expect(only(row('2026-10-05T22:00:00Z', '2026-10-06T00:00:00Z')).observations).toMatchObject([{ date: '2026-10-05', start_time: '22:00', end_time: '23:59' }]);
  });

  it('say when lessons stop more than two weeks short', () => {
    const last = date => parse([lesson('2026-10-06'), lesson(date), row('2026-11-24', '2026-11-25', { allDay: true })]).warnings.length;
    expect([last('2026-11-11'), last('2026-11-10')]).toEqual([1, 2]);
    expect(parse([lesson('2026-11-10'), lesson('2026-10-06')]).warnings[1]).toContain('no lessons after 2026-11-10');
  });
});

describe('all-day rows', () => {
  const spans = (startAt, endAt, zone = 'America/Los_Angeles') => parse([row(startAt, endAt, { allDay: true })], { timezone: zone, now: '2026-10-01T19:00:00Z' }).observations.map(o => [o.all_day, o.date, o.end_date, o.start_time, o.end_time]);

  it('are on the date written, west of UTC too, and end before the end date', () => {
    expect(spans('2026-10-12', '2026-10-13')).toEqual([[true, '2026-10-12', '2026-10-12', '', '']]);
    expect(spans('2026-10-12T00:00:00.000Z', '2026-10-15T00:00:00Z')).toEqual([[true, '2026-10-12', '2026-10-14', '', '']]);
    expect(spans('2026-10-12', '2026-10-12')).toEqual([[true, '2026-10-12', '2026-10-12', '', '']]);
    expect(spans('2026-10-12', null)).toEqual([[true, '2026-10-12', '2026-10-12', '', '']]);
  });

  it('keep only the part inside the days read', () => {
    expect(spans('2026-09-28', '2026-10-04')).toEqual([[true, '2026-10-02', '2026-10-03', '', '']]);
    expect(spans('2026-11-24', '2026-12-05')).toEqual([[true, '2026-11-24', '2026-11-25', '', '']]);
    expect(spans('2026-09-28', '2026-10-02')).toEqual([]);
    expect(spans('2026-11-26', '2026-11-27')).toEqual([]);
  });
});

describe('titles', () => {
  const subject = more => parse([lesson('2026-10-05', more)]).observations[0].subject;
  it('are blank for an untitled feed event, and as written from Google', () => {
    expect(subject({ title: '(No title)' })).toBe('');
    expect(subject({ title: '(No title)', id: 'google:1' })).toBe('(No title)');
    expect(subject({ title: null })).toBe('');
  });
});

describe('calendarSources', () => {
  it('counts each calendar’s events and names up to three of its titles', () => {
    const rows = [lesson('2026-10-06', { title: ' Art ' }), lesson('2026-10-05', { title: 'Maths' }), lesson('2026-10-07', { title: 'Art' }), lesson('2026-10-08', { title: '  ' }), lesson('2026-10-09', { title: null }),
      row('2026-10-01', '2026-10-02', { allDay: true, title: 'Holiday' }), lesson('2026-10-10', { title: 'PE' }), lesson('2026-10-11', { title: 'French' }), row('bad', 'bad'),
      lesson('2026-10-05', { connectionId: 'b', id: 'google:1', calendarName: 'Work' }), lesson('2026-10-05', { connectionId: 'a', id: 'apple:1', calendarName: 'Home' })];
    expect(calendarSources(rows, { timezone: 'America/Los_Angeles' })).toEqual([
      { key: 'c|', name: '', provider: 'ical', count: 9, first: '2026-10-01', last: '2026-10-11', samples: ['Art', 'Maths', 'PE'] },
      { key: 'a|Home', name: 'Home', provider: 'apple', count: 1, first: '2026-10-05', last: '2026-10-05', samples: ['Maths'] },
      { key: 'b|Work', name: 'Work', provider: 'google', count: 1, first: '2026-10-05', last: '2026-10-05', samples: ['Maths'] },
    ]);
    expect(calendarSources(null)).toEqual([]);
    expect(calendarSources([row('2026-10-05T02:00:00Z', '2026-10-05T03:00:00Z')], { timezone: 'No/Where' })[0].first).toBe('2026-10-05');
  });

  it('gives a calendar without a name its provider’s, numbered when there are several', () => {
    const src = (provider, name = '') => ({ provider, name });
    const [g1, named, g2, apple, feed] = [src('google'), src('google', 'School'), src('google'), src('apple'), src('ical')], all = [g1, named, g2, apple, feed];
    expect(all.map(s => sourceName(s, all))).toEqual(['Google calendar 1', 'School', 'Google calendar 2', 'Apple calendar', 'Calendar feed']);
  });
});

describe('studentForCalendar', () => {
  const people = (...roles) => roles.map((role, i) => ({ id: `m${i}`, role }));
  it('is the child whose calendar it is, else the first child, else its owner', () => {
    const family = people('owner', 'admin', 'adult', 'guest', 'child', 'child');
    expect(studentForCalendar(family, 'm5').id).toBe('m5');
    for (const id of ['m0', 'm1', 'm2', 'm3', 'gone']) expect(studentForCalendar(family, id).id).toBe('m4');
    expect(studentForCalendar(people('owner', 'adult'), 'm1').id).toBe('m1');
    expect(studentForCalendar(people('owner', 'adult'), 'gone').id).toBe('m0');
  });
});
