// Changes to part of a repeating calendar event, and events that reach over the edge of the dates being read. Getting
// one wrong shows a lesson at its old time, or on a day it was moved away from, with no error.
import { describe, expect, it } from 'vitest';
import { parseIcs, resolveZone } from '../src/ics.js';

const cal = (...events) => `BEGIN:VCALENDAR\r\n${events.map(e => `BEGIN:VEVENT\r\n${e.join('\r\n')}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
// 14 September 2026 is a Monday.
const read = (text, opts) => parseIcs(text, { timezone: 'Europe/London', from: '2026-09-14', to: '2026-10-11', ...opts });
const times = parsed => parsed.observations.map(o => (o.all_day ? `${o.date.slice(5)}..${o.end_date.slice(5)}` : `${o.date.slice(5)} ${o.start_time}-${o.end_time}`));
const weekly = (first = '20260914') => ['UID:m', `DTSTART:${first}T083000`, `DTEND:${first}T092000`, 'RRULE:FREQ=WEEKLY', 'SUMMARY:Maths'];
const onwards = (key, start, end, ...more) => ['UID:m', `RECURRENCE-ID;RANGE=THISANDFUTURE:${key}T083000`, `DTSTART:${start}`, `DTEND:${end}`, 'SUMMARY:Maths', ...more];

describe('"this and following" changes', () => {
  it('uses the latest change before each lesson, whatever order the file lists them in', () => {
    const a = onwards('20260921', '20260921T100000', '20260921T105000'), b = onwards('20261005', '20261005T110000', '20261005T115000');
    for (const changes of [[a, b], [b, a]]) {
      const parsed = read(cal(weekly(), ...changes), { to: '2026-10-17' });
      expect(times(parsed)).toEqual(['09-14 08:30-09:20', '09-21 10:00-10:50', '09-28 10:00-10:50', '10-05 11:00-11:50', '10-12 11:00-11:50']);
      expect(parsed.warnings).toEqual([]);
    }
  });

  it('brings in a lesson moved back from after the last date, and leaves out the ones that stay after it', () => {
    const parsed = read(cal(weekly(), onwards('20261005', '20261001T083000', '20261001T092000')));
    expect(times(parsed)).toEqual(['09-14 08:30-09:20', '09-21 08:30-09:20', '09-28 08:30-09:20', '10-01 08:30-09:20', '10-08 08:30-09:20']);
    expect(parsed.warnings).toEqual([]);
  });

  it('brings in a lesson moved on from before the first date', () => {
    const parsed = read(cal(weekly('20260601'), onwards('20260831', '20260909T083000', '20260909T092000')), { to: '2026-09-27' });
    expect(times(parsed)).toEqual(['09-16 08:30-09:20', '09-23 08:30-09:20']);
  });

  it('does not bring back a lesson the series leaves out', () => {
    const parsed = read(cal([...weekly('20260601'), 'EXDATE:20260907T083000'], onwards('20260831', '20260909T083000', '20260909T092000')), { to: '2026-09-27' });
    expect(times(parsed)).toEqual(['09-23 08:30-09:20']);
  });
});

describe('all-day events', () => {
  const allDay = (...more) => ['UID:h', 'DTSTART;VALUE=DATE:20260914', 'DTEND;VALUE=DATE:20260915', 'RRULE:FREQ=DAILY;COUNT=5', 'SUMMARY:Camp', ...more];

  it('covers the first dates with a repeat that began before them', () => {
    const parsed = read(cal(['UID:h', 'DTSTART;VALUE=DATE:20260803', 'DTEND;VALUE=DATE:20260808', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Camp']), { from: '2026-09-18', to: '2026-09-27' });
    expect(times(parsed)).toEqual(['09-18..09-18', '09-21..09-25']);
  });

  it('leaves out the date a UTC time names', () => {
    const left = (exdate, timezone) => times(read(cal(allDay(`EXDATE:${exdate}`)), { timezone })).map(d => d.slice(0, 5));
    // Midnight in London, as Google writes it.
    expect(left('20260915T230000Z', 'Europe/London')).toEqual(['09-14', '09-15', '09-17', '09-18']);
    // Midnight UTC names its own date even where that is still the evening before.
    expect(left('20260916T000000Z', 'America/New_York')).toEqual(['09-14', '09-15', '09-17', '09-18']);
    // Any other time names the household's date.
    expect(left('20260917T010000Z', 'America/New_York')).toEqual(['09-14', '09-15', '09-17', '09-18']);
  });
});

describe('changes that match no lesson', () => {
  const change = key => ['UID:m', `RECURRENCE-ID:${key}T083000`, `DTSTART:${key}T100000`, `DTEND:${key}T105000`, 'SUMMARY:Maths'];
  it('mentions one near the dates being read, and counts one years away as outside them', () => {
    expect(read(cal(weekly(), change('20260916')), { to: '2026-10-10' }).warnings).toEqual(['1 changed occurrence does not match any date of its repeating event and was ignored.']);
    for (const far of ['20240917', '20290917']) {
      expect(read(cal(weekly(), change(far)), { to: '2026-10-10' }).warnings, far).toEqual(['1 event has dates outside 2026-09-14 to 2026-10-10; those dates were ignored.']);
    }
  });
});

describe('Windows zone names', () => {
  // Node versions spell some places differently (Asia/Calcutta, Asia/Kolkata), so both sides go through Intl.
  const spelled = zone => new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  it('reads each as the place it means', () => {
    const zones = {
      'Greenwich Standard Time': 'Atlantic/Reykjavik', 'Central Europe Standard Time': 'Europe/Budapest', 'E. Europe Standard Time': 'Europe/Chisinau',
      'Canada Central Standard Time': 'America/Regina', 'AUS Central Standard Time': 'Australia/Darwin', 'Tasmania Standard Time': 'Australia/Hobart',
      'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai', 'Central European Standard Time': 'Europe/Warsaw',
      'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest', 'SE Asia Standard Time': 'Asia/Bangkok', 'Arabian Standard Time': 'Asia/Dubai',
      'Korea Standard Time': 'Asia/Seoul', 'E. South America Standard Time': 'America/Sao_Paulo', 'Newfoundland Standard Time': 'America/St_Johns',
    };
    for (const [name, zone] of Object.entries(zones)) expect(spelled(resolveZone(name)), name).toBe(spelled(zone));
  });
});
