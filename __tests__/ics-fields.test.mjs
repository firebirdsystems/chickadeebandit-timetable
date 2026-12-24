// How calendar files spell things: text, encodings, zones, durations and repeat rules, and what is said about the
// events that could not be read. Every school system writes these a little differently.
import { describe, expect, it } from 'vitest';
import { decodeImportFile, eventText, parseIcs, resolveZone, zonedToUtc } from '../src/ics.js';

const cal = (...events) => `BEGIN:VCALENDAR\r\n${events.map(e => `BEGIN:VEVENT\r\n${e.join('\r\n')}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
// 14 September 2026 is a Monday.
const read = (text, opts) => parseIcs(text, { timezone: 'Europe/London', from: '2026-09-14', to: '2026-10-11', ...opts });
const START = 'DTSTART:20260914T083000', END = 'DTEND:20260914T092000';
const maths = (...more) => [...more, START, END, 'SUMMARY:Maths'];
const days = parsed => parsed.observations.map(o => o.date.slice(5));
const times = parsed => parsed.observations.map(o => `${o.date.slice(5)} ${o.start_time}-${o.end_time}`);

describe('event text', () => {
  const text = fields => ({ subject: '', notes: '', room: '', teacher: '', ...fields });
  const from = details => eventText({ summary: 'X', description: details });

  it('finds the teacher, subject and room on lines of their own', () => {
    for (const line of ['Teacher: Ms Hu', 'teachers :Ms Hu', '  Staff:\tMs Hu  ', 'Tutor: Ms Hu', 'INSTRUCTOR: Ms Hu', 'Professeur: Ms Hu', 'Professeurs : Ms Hu', 'Professeur(s) : Ms Hu', 'Group 9X\nTeacher: Ms Hu\nBring a book']) {
      expect(from(line), line).toEqual(text({ subject: 'X', teacher: 'Ms Hu' }));
    }
    for (const line of ['Matière : ANGLAIS LV1', 'matiere:ANGLAIS LV1', ' MATIERE\t: ANGLAIS LV1 ']) expect(from(line), line).toEqual(text({ subject: 'ANGLAIS LV1' }));
    for (const line of ['Salle : B12', 'Salles:B12', 'Salle(s) :  B12 ', '\tsalle\t: B12']) expect(from(line), line).toEqual(text({ subject: 'X', room: 'B12' }));
    for (const line of ['No teacher: cover', 'Une matière : libre', 'La salle : fermée', 'Teacher:']) expect(from(line), line).toEqual(text({ subject: 'X' }));
  });

  it('prefers the event’s own place, without its "Room:"', () => {
    for (const location of ['Room: S12', 'rm:S12', ' ROOM :  S12 ']) expect(eventText({ summary: 'X', location, description: 'Salle : B1' }).room, location).toBe('S12');
    expect(eventText({ summary: 'X', location: 'Music Room: left' }).room).toBe('Music Room: left');
    expect(eventText({})).toEqual(text());
    expect(eventText({ summary: null, description: null, location: null, uid: null })).toEqual(text());
  });

  it('takes a class group off the end of a title, and only there', () => {
    const titles = { 'Maths: 9X/Ma1': ['Maths', '9X/Ma1'], 'Maths:9X/Ma1': ['Maths', '9X/Ma1'], ' Maths –  9X/Ma1 ': ['Maths', '9X/Ma1'], 'Art - Textiles: 8/2': ['Art - Textiles', '8/2'],
      'Maths-9X/Ma1': ['Maths-9X/Ma1', ''], 'Maths: 9X/Ma1 moved': ['Maths: 9X/Ma1 moved', ''], 'Maths: Set 1': ['Maths: Set 1', ''] };
    for (const [summary, [subject, notes]] of Object.entries(titles)) expect(eventText({ summary }), summary).toEqual(text({ subject, notes }));
  });

  it('reads Somtoday’s room, group and teacher, and no one else’s', () => {
    const summary = 'a12 - wis1 -  JAN ';
    expect(eventText({ summary, uid: 'x@SOMtoday.nl' })).toEqual(text({ subject: 'wis1', room: 'a12', teacher: 'JAN' }));
    expect(eventText({ summary, uid: 'x@somtoday.nl', location: 'b1' }).room).toBe('b1');
    expect(eventText({ summary }).subject).toBe('a12 - wis1 -  JAN');
    for (const other of ['wis1 - JAN', 'a12 -  - JAN', 'a - b - c - d']) expect(eventText({ summary: other, uid: 'somtoday' }).teacher, other).toBe('');
  });

  it('decodes HTML, leaving what is not a character alone', () => {
    const decoded = { 'Caf&eacute;': 'Café', 'A &amp; B': 'A & B', '&lt;b&gt;': '<b>', '&#233;&#xE9;&#x1F600;': 'éé😀', '&AMP;': '&', '&quot;Hi&quot;&apos;': '"Hi"\'', 'a&ndash;b&mdash;c&hellip;': 'a–b—c…',
      '&rsquo;&lsquo;&rdquo;&ldquo;': '’‘”“', '&egrave;&aacute;&agrave;&oacute;&iacute;&uacute;&ntilde;&ccedil;&ouml;&uuml;&auml;&szlig;': 'èáàóíúñçöüäß', 'a&nbsp;b': 'a\u00a0b',
      '&#0;': '&#0;', '&#xD800;': '&#xD800;', '&#xDFFF;': '&#xDFFF;', '&#xE000;': '\uE000', '&#x10FFFF;': '\u{10FFFF}', '&#x110000;': '&#x110000;', '&nosuch;': '&nosuch;', '&amp': '&amp' };
    for (const [html, plain] of Object.entries(decoded)) expect(eventText({ summary: html }).subject.replace('\u00a0', ' '), html).toBe(plain.replace('\u00a0', ' '));
  });

  it('reads block tags in a description as line ends and drops the rest', () => {
    for (const html of ['<p>Set 1</p>Teacher: Ms Hu<br>Books', 'x<br/>Teacher: Ms Hu<BR />y', '<div class="a">Teacher: <b>Ms</b> Hu</div>', '<ul><li>Set 1</li><li>Teacher: Ms Hu</li></ul>', '<h2>Maths</h2>Teacher: <a href="x">Ms Hu</a>', '<table><tr><td>Teacher: Ms Hu</td></tr></table>', '<P align=left>Teacher: Ms Hu</P>']) {
      expect(from(html).teacher, html).toBe('Ms Hu');
    }
  });
});

describe('decodeImportFile', () => {
  const bytes = (...parts) => Uint8Array.from(parts.flatMap(p => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : [p]))).buffer;
  const utf16 = (text, little) => bytes(...(little ? [0xff, 0xfe] : [0xfe, 0xff]), ...[...text].flatMap(c => { const u = c.charCodeAt(0); return little ? [u & 255, u >> 8] : [u >> 8, u & 255]; }));

  it('reads both byte orders, joining a calendar’s folded lines and no other file’s', () => {
    for (const little of [true, false]) {
      expect(decodeImportFile(utf16('day\r\n Café', little))).toBe('day\r\n Café');
      expect(decodeImportFile(utf16('BEGIN:VCALENDAR\r\nSUMMARY:Caf\r\n é\r\nEND', little)).replace('\uFEFF', '')).toBe('BEGIN:VCALENDAR\r\nSUMMARY:Café\r\nEND');
    }
    expect(decodeImportFile(bytes('day\n Maths'))).toBe('day\n Maths');
    expect(decodeImportFile(bytes('note: BEGIN:VCALENDAR\n x'))).toBe('note: BEGIN:VCALENDAR\n x');
    for (const fold of ['\r\n ', '\n ', '\r ', '\r\n\t', '\n\t', '\r\t']) expect(decodeImportFile(bytes(`BEGIN:VCALENDAR\nSUMMARY:Ma${fold}ths\nEND`)), JSON.stringify(fold)).toBe('BEGIN:VCALENDAR\nSUMMARY:Maths\nEND');
  });

  it('keeps UTF-8 text with one bad byte, whatever the length of its characters', () => {
    for (const char of ['é', '\u0080', '߿', '€', '\u0800', '\uFFFD', '😀', '\u{10000}', '\u{10FFFF}']) {
      expect(decodeImportFile(bytes('a', char, 'b', 0xff)), char.codePointAt(0).toString(16)).toBe(`a${char}b\uFFFD`);
      expect(decodeImportFile(bytes(0xff, char)), char.codePointAt(0).toString(16)).toBe(`\uFFFD${char}`);
    }
  });

  it('reads a file with no whole UTF-8 character as a Windows export', () => {
    expect(decodeImportFile(bytes('Caf', 0xe9, ' S', 0xfc, 'd'))).toBe('Café Süd');
    // The start of a character with too few bytes after it is not one.
    expect(decodeImportFile(bytes(0xe9, 0x80, 'x'))).toBe('é€x');
    expect(decodeImportFile(bytes(0xf0, 0x9f, 0x80, 'x'))).toBe('ðŸ€x');
    expect(decodeImportFile(bytes('Caf', 0xe9))).toBe('Café');
    expect(decodeImportFile(bytes(0xc1, 0x80, 'x'))).toBe('Á€x');
    expect(decodeImportFile(bytes(0xf5, 0x80, 0x80, 0x80))).toBe('õ€€€');
  });
});

describe('zones', () => {
  it('knows the names Windows gives them', () => {
    const zones = { 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago',
      'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix', 'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage', 'Hawaiian Standard Time': 'Pacific/Honolulu',
      'Atlantic Standard Time': 'America/Halifax', 'AUS Eastern Standard Time': 'Australia/Sydney', 'E. Australia Standard Time': 'Australia/Brisbane', 'Cen. Australia Standard Time': 'Australia/Adelaide',
      'W. Australia Standard Time': 'Australia/Perth', 'New Zealand Standard Time': 'Pacific/Auckland', 'Singapore Standard Time': 'Asia/Singapore', 'South Africa Standard Time': 'Africa/Johannesburg', 'Tokyo Standard Time': 'Asia/Tokyo' };
    for (const [name, zone] of Object.entries(zones)) expect(resolveZone(name), name).toBe(zone);
  });

  it('finds the zone inside a longer name, and none in one that is not a zone', () => {
    expect(resolveZone(' Europe/London ')).toBe('Europe/London');
    expect(resolveZone('/mozilla.org/20050126_1/Europe/London')).toBe('Europe/London');
    expect(resolveZone('/x/America/Argentina/Buenos_Aires')).toBe(resolveZone('America/Argentina/Buenos_Aires'));
    expect(resolveZone('America/Argentina/Buenos_Aires')).toMatch(/Buenos_Aires$/);
    for (const name of ['', null, undefined, 'Customized Time Zone', '+01:00', 'No/Where', 'Europe/London!', 'tzone://Microsoft/Custom']) expect(resolveZone(name), String(name)).toBeNull();
  });

  it('places a wall time either side of a clock change', () => {
    const at = (date, time, zone = 'Europe/London') => new Date(zonedToUtc(date, time, zone)).toISOString().slice(0, 16);
    expect(at('2026-10-24', '09:00:00')).toBe('2026-10-24T08:00');
    expect(at('2026-10-25', '09:00:00')).toBe('2026-10-25T09:00');
    expect(at('2026-10-25', '01:30:00')).toBe('2026-10-25T00:30');
    expect(at('2026-03-29', '09:00:00')).toBe('2026-03-29T08:00');
    expect(at('2026-03-29', '01:30:00')).toBe('2026-03-29T01:30');
    expect(at('2026-03-28', '09:00:00')).toBe('2026-03-28T09:00');
  });

  const zoneBlock = (id, ...offsets) => `BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:${id} \r\n${offsets.map(o => `BEGIN:STANDARD\r\nTZOFFSETTO:${o}\r\nEND:STANDARD\r\n`).join('')}END:VTIMEZONE\r\nBEGIN:VEVENT\r\nDTSTART;TZID="${id}":20260914T083000\r\nDTEND;TZID="${id}":20260914T092000\r\nSUMMARY:Maths\r\nEND:VEVENT\r\nEND:VCALENDAR`;

  it('reads a zone it cannot name as the household’s when their clocks agree', () => {
    const unknown = id => [`Unrecognised time zone "${id}": those times were read as local times. Check the bell times below.`];
    const warnings = (id, timezone, ...offsets) => { const p = read(zoneBlock(id, ...offsets), { timezone }); expect(times(p)).toEqual(['09-14 08:30-09:20']); return p.warnings; };
    expect(warnings('Custom', 'Europe/London', '+0000', '+0100')).toEqual([]);
    expect(warnings('Custom', 'Europe/London', '+0000')).toEqual(unknown('Custom'));
    expect(warnings('Custom', 'Europe/London', '+0100', '+0200')).toEqual(unknown('Custom'));
    expect(warnings('Custom', 'Europe/London', '-0100', '+0100')).toEqual(unknown('Custom'));
    expect(warnings('Custom', 'America/New_York', '-0500', '-0400')).toEqual([]);
    expect(warnings('Custom', 'Asia/Kolkata', '+0530')).toEqual([]);
    expect(warnings('Custom', 'Asia/Kolkata', '+053000')).toEqual([]);
    expect(warnings('Custom', 'Asia/Kolkata', '0530')).toEqual(unknown('Custom'));
    // Named by its offset only, with no block that says when its clocks change.
    expect(warnings('(UTC-05:00) Eastern Time', 'America/New_York')).toEqual([]);
    expect(warnings('(GMT+05:30) Chennai', 'Asia/Kolkata')).toEqual([]);
    expect(warnings('(UTC) Dublin', 'Europe/London')).toEqual([]);
    expect(warnings('(UTC-06:00) Central', 'America/New_York')).toEqual(unknown('(UTC-06:00) Central'));
    expect(warnings('School (UTC-05:00)', 'America/New_York')).toEqual(unknown('School (UTC-05:00)'));
  });

  it('names three unknown zones at most', () => {
    const events = ['A1!', 'B1!', 'C1!', 'D1!'].map(z => [`DTSTART;TZID=${z}:20260914T083000`, END, 'SUMMARY:x']);
    expect(read(cal(...events)).warnings).toEqual(['Unrecognised time zone "A1!", "B1!", "C1!": those times were read as local times. Check the bell times below.']);
  });

  it('warns when the calendar was made for a zone with another clock', () => {
    const made = (zone, timezone = 'Europe/London') => read(cal(maths()).replace('VCALENDAR\r\n', `VCALENDAR\r\nX-WR-TIMEZONE: ${zone} \r\n`), { timezone }).warnings;
    expect(made('America/New_York')).toEqual([expect.stringMatching(/^This calendar was made for America\/New_York time, but the household time zone is Europe\/London;/)]);
    // Lisbon keeps London's clock; Reykjavik only in winter.
    expect(made('Europe/Lisbon')).toEqual([]);
    expect(made('Atlantic/Reykjavik')).toHaveLength(1);
    for (const zone of ['Europe/London', 'UTC', 'Nowhere!']) expect(made(zone), zone).toEqual([]);
  });
});

describe('lines', () => {
  it('are read whatever their case, ends, byte-order mark or stray blanks', () => {
    const text = cal(maths());
    for (const variant of [`\uFEFF${text}`, text.replace(/\r\n/g, '\n'), text.replace(/\r\n/g, '\r'), text.replace(/\r\n/g, '\r\n\r\n'), text.replace('SUMMARY', 'summary').replace('BEGIN:VEVENT', 'begin:vevent').replace('END:VEVENT', 'end:vevent'), text.replace('SUMMARY', 'junk\r\nSUMMARY')]) {
      expect(read(variant).observations, JSON.stringify(variant.slice(0, 40))).toEqual(read(text).observations);
    }
    expect(read(text).observations).toHaveLength(1);
  });

  it('unescape a title, and keep a colon in a quoted value out of the way', () => {
    const event = [`DTSTART;X="a:b;c";TZID="Europe/London";=odd;flag:20260914T083000`, END.replace(':', ';TZID=Europe/London:'), String.raw`SUMMARY:Food\, Drink\; Fun \\ more\nTwo\NThree`];
    expect(read(cal(event)).observations).toMatchObject([{ start_time: '08:30', subject: 'Food, Drink; Fun \\ more\nTwo\nThree' }]);
  });

  it('take nothing from outside an event, or from a component inside one', () => {
    const text = cal(['BEGIN:VALARM', 'BEGIN:X-INNER', 'SUMMARY:No', 'END:X-INNER', 'SUMMARY:No', 'END:VALARM', ...maths()]).replace('BEGIN:VEVENT', 'SUMMARY:Outside\r\nBEGIN:VTODO\r\nSUMMARY:Todo\r\nEND:VTODO\r\nBEGIN:VEVENT');
    expect(read(text).observations.map(o => o.subject)).toEqual(['Maths']);
    expect(read('BEGIN:VEVENT\r\nEND:VEVENT').errors).toEqual(['This is not a calendar (.ics) file.']);
    expect(read('BEGIN:VCALENDAR\r\nEND:VCALENDAR')).toEqual({ observations: [], warnings: [], errors: ['The calendar has no events.'] });
    expect(read(undefined).errors).toEqual(['This is not a calendar (.ics) file.']);
  });
});

describe('starts, ends and lengths', () => {
  const at = (...props) => read(cal([...props, 'SUMMARY:x']));

  it('reads a length written as a duration', () => {
    for (const [d, end] of [['PT50M', '09:20'], ['PT1H', '09:30'], ['PT1H10M', '09:40'], ['PT120M', '10:30'], ['PT3000S', '09:20'], ['PT12H15M', '20:45'], ['PT10M60S', '08:41'], [' +PT50M ', '09:20'], ['P0DT50M', '09:20']]) expect(times(at(START, `DURATION:${d}`)), d).toEqual([`09-14 08:30-${end}`]);
    for (const d of ['-PT50M', '50M', 'PT50', 'PT50Mx', 'xPT50M']) expect(at(START, `DURATION:${d}`).warnings, d).toEqual(['1 event has no end time and was skipped.']);
    for (const d of ['P1D', 'P1W', 'P1DT1H']) expect(at(START, `DURATION:${d}`).warnings, d).toEqual(['1 event runs past midnight and was skipped.']);
  });

  it('reads how many days an all-day event lasts', () => {
    const span = (...props) => at('DTSTART;VALUE=DATE:20260914', ...props).observations.map(o => [o.date, o.end_date, o.all_day]);
    const until = end => [['2026-09-14', end, true]];
    expect(span()).toEqual(until('2026-09-14'));
    for (const [d, end] of [['P1D', '14'], ['P2D', '15'], ['P1W', '20'], ['P1W2D', '22'], ['P10D', '23'], ['PT48H', '15']]) expect(span(`DURATION:${d}`), d).toEqual(until(`2026-09-${end}`));
    expect(span('DTEND;VALUE=DATE:20260917')).toEqual(until('2026-09-16'));
    expect(span('DTEND;VALUE=DATE:20260914')).toEqual(until('2026-09-14'));
    expect(at('DTSTART;VALUE=DATE:20260914', 'DTEND;VALUE=DATE:20260912')).toMatchObject({ observations: [], warnings: ['1 event has unreadable dates and was skipped.'] });
  });

  it('skips a start that is not a date or time, and says how many', () => {
    const one = '1 event has unreadable dates and was skipped.', two = '2 events have unreadable dates and were skipped.';
    for (const start of ['20260230T083000', '20260914T240000', '20260914T086000', '2026-09-14', '20260914T083000X', 'x20260914T083000', '']) expect(at(`DTSTART:${start}`, END), start).toEqual({ observations: [], warnings: [one], errors: [] });
    expect(read(cal([END], [END])).warnings).toEqual([two]);
    expect(at(START, 'DTEND:20260914T082000').warnings).toEqual([one]);
    expect(at('DTSTART:20260914T083010', 'DTEND:20260914T083050').warnings).toEqual([one]);
    expect(times(at('DTSTART: 20260914T0830 ', 'DTEND:20260914T235959'))).toEqual(['09-14 08:30-23:59']);
  });

  it('skips deadlines, events without an end and events over midnight, and says how many', () => {
    const count = (n, ...props) => read(cal(...Array.from({ length: n }, () => props))).warnings;
    expect([count(1, START, START.replace('START', 'END')), count(2, START, START.replace('START', 'END'))]).toEqual([
      ['1 event starts and ends at the same time (such as a deadline) and was skipped.'], ['2 events start and end at the same time (such as a deadline) and were skipped.']]);
    expect([count(1, START), count(2, START)]).toEqual([['1 event has no end time and was skipped.'], ['2 events have no end time and were skipped.']]);
    expect(count(2, START, 'DTEND:20260915T010000')).toEqual(['2 events run past midnight and were skipped.']);
    expect(count(1, START, 'DTEND:20260916T000000')).toEqual(['1 event runs past midnight and was skipped.']);
    expect(times(at('DTSTART:20260914T200000', 'DTEND:20260915T000000'))).toEqual(['09-14 20:00-23:59']);
  });

  it('keeps the days inside the dates asked for, and says what was not', () => {
    const outside = '1 event has dates outside 2026-09-14 to 2026-10-11; those dates were ignored.';
    const day = date => read(cal([`DTSTART:${date}T083000`, `DTEND:${date}T092000`]));
    for (const date of ['20260914', '20261011']) expect(day(date), date).toMatchObject({ observations: { length: 1 }, warnings: [] });
    for (const date of ['20260913', '20261012']) expect(day(date), date).toMatchObject({ observations: [], warnings: [outside] });
    const span = (from, to) => { const p = read(cal([`DTSTART;VALUE=DATE:${from}`, `DTEND;VALUE=DATE:${to}`])); return [p.observations.map(o => o.date), p.warnings]; };
    expect(span('20260901', '20260914')).toEqual([[], [outside]]);
    expect(span('20260901', '20260915')).toEqual([['2026-09-14'], [outside]]);
    expect(span('20261012', '20261013')).toEqual([[], [outside]]);
    expect(span('20260914', '20260915')).toEqual([['2026-09-14'], []]);
    expect(span('20261011', '20261020')).toEqual([['2026-10-11'], []]);
  });
});

describe('repeat rules', () => {
  const repeat = (rule, ...more) => read(cal(maths(`RRULE:${rule}`, ...more)));
  const weeks = ['09-14', '09-21', '09-28', '10-05'];

  it('are read whatever their case, order or stray separators', () => {
    for (const rule of ['FREQ=WEEKLY', 'freq=weekly;byday=mo', ';FREQ=WEEKLY;;WKST=SU', 'FREQ=WEEKLY;BYDAY=MO,', 'FREQ=WEEKLY;BYDAY= MO ', 'FREQ=WEEKLY;INTERVAL=1;COUNT=99']) expect(days(repeat(rule)), rule).toEqual(weeks);
    expect(days(repeat('FREQ=WEEKLY;INTERVAL=2'))).toEqual(['09-14', '09-28']);
    expect(days(repeat('FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4'))).toEqual(['09-14', '09-16', '09-18', '09-21']);
    expect(days(repeat('FREQ=DAILY;INTERVAL=3;COUNT=3'))).toEqual(['09-14', '09-17', '09-20']);
    expect(days(repeat('FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR;COUNT=4'))).toEqual(['09-14', '09-16', '09-18', '09-22']);
    expect(days(repeat('FREQ=WEEKLY;COUNT=1'))).toEqual(['09-14']);
  });

  it('that mean something else are used for the first date only, and counted', () => {
    const one = '1 repeating event uses a repeat rule this import does not read (only daily and weekly repeats); only the first occurrence was used.';
    for (const rule of ['FREQ=MONTHLY', 'FREQ=WEEKLY;BYMONTH=9', 'FREQ=WEEKLY;INTERVAL=0', 'FREQ=WEEKLY;INTERVAL=1.5', 'FREQ=WEEKLY;INTERVAL=x', 'FREQ=WEEKLY;COUNT=0', 'FREQ=WEEKLY;COUNT=2.5', 'FREQ=WEEKLY;COUNT=x',
      'FREQ=WEEKLY;BYDAY=MO,XX', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=WEEKLY;WKST=XX', 'FREQ=WEEKLY;UNTIL=soon', 'INTERVAL=2', '']) {
      const p = repeat(rule);
      expect([days(p), p.warnings], rule).toEqual([['09-14'], [one]]);
    }
    expect(read(cal(maths('RRULE:FREQ=MONTHLY'), maths('RRULE:FREQ=YEARLY'))).warnings).toEqual([one.replace('1 repeating event uses', '2 repeating events use')]);
    expect(repeat('FREQ=WEEKLY', 'RRULE:FREQ=DAILY').warnings).toEqual([one]);
  });

  it('stop on the last date named, whatever form it takes', () => {
    for (const until of ['20260928', '20260928T083000', '20260928T073000Z']) expect(days(repeat(`FREQ=WEEKLY;UNTIL=${until}`)), until).toEqual(['09-14', '09-21', '09-28']);
    for (const until of ['20260927', '20260928T082959', '20260928T072959Z']) expect(days(repeat(`FREQ=WEEKLY;UNTIL=${until}`)), until).toEqual(['09-14', '09-21']);
    const zoned = until => days(read(cal(['DTSTART;TZID=Europe/London:20260914T083000', 'DURATION:PT50M', `RRULE:FREQ=WEEKLY;UNTIL=${until}`])));
    expect([zoned('20260928T073000Z'), zoned('20260928T072959Z')]).toEqual([['09-14', '09-21', '09-28'], ['09-14', '09-21']]);
  });

  it('leave out excluded dates, and ignore an exclusion that is not one', () => {
    expect(days(repeat('FREQ=WEEKLY', 'EXDATE:20260921T083000, 20261005T083000', 'EXDATE;VALUE=DATE:20260928'))).toEqual(['09-14']);
    expect(days(repeat('FREQ=WEEKLY', 'EXDATE:,junk', 'EXDATE:20260921T093000'))).toEqual(weeks);
  });

  it('say when extra dates were ignored', () => {
    const extra = n => [`${n} extra dates (RDATE or EXRULE) that were ignored.`];
    for (const prop of ['RDATE:20260915T083000', 'EXRULE:FREQ=DAILY']) expect(repeat('FREQ=WEEKLY;COUNT=2', prop).warnings, prop).toEqual(extra('1 event lists'));
    expect(read(cal(maths('RDATE:20260915T083000'), maths('RDATE:20260915T083000'))).warnings).toEqual(extra('2 events list'));
  });

  it('that began before the dates asked for carry on inside them, and are said to', () => {
    const old = start => { const p = read(cal([`DTSTART:${start}T083000`, 'DURATION:PT50M', 'RRULE:FREQ=WEEKLY;INTERVAL=2'])); return [days(p), p.warnings.length]; };
    expect(old('20260831')).toEqual([['09-14', '09-28'], 1]);
    expect(old('20250908')).toEqual([['09-21', '10-05'], 1]);
    expect(old('20260907')).toEqual([['09-21', '10-05'], 1]);
  });
});

describe('changed occurrences', () => {
  const series = ['UID:s', ...maths('RRULE:FREQ=WEEKLY')];
  const change = (id, ...props) => ['UID:s', `RECURRENCE-ID:${id}`, ...props];
  const moved = (day, start, end, ...more) => [`DTSTART:${day}T${start}00`, `DTEND:${day}T${end}00`, 'SUMMARY:Moved', ...more];
  const list = (...events) => read(cal(...events)).observations.map(o => `${o.date.slice(5)} ${o.start_time} ${o.subject}`);

  it('replace the date they name, from inside the dates asked for or from outside', () => {
    expect(list(series, change('20260921T083000', ...moved('20260922', '1000', '1050')))).toEqual(['09-14 08:30 Maths', '09-22 10:00 Moved', '09-28 08:30 Maths', '10-05 08:30 Maths']);
    expect(list(series, change('20261012T083000', ...moved('20261009', '1000', '1050'))).at(-1)).toBe('10-09 10:00 Moved');
    expect(list(series, change('20260921T083000', 'STATUS:cancelled'))).toEqual(['09-14 08:30 Maths', '09-28 08:30 Maths', '10-05 08:30 Maths']);
    expect(list([...series, 'STATUS:CANCELLED'], change('20260921T083000', ...moved('20260922', '1000', '1050')))).toEqual([]);
  });

  it('take the highest SEQUENCE, then the later in the file', () => {
    const at = (hour, ...more) => change('20260914T083000', ...moved('20260914', `${hour}00`, `${hour}30`, ...more));
    const first = (...events) => list(series, ...events)[0];
    expect(first(at(10, 'SEQUENCE:3'), at(11, 'SEQUENCE:2'), at(12))).toBe('09-14 10:00 Moved');
    expect(first(at(10), at(11, 'SEQUENCE:0'))).toBe('09-14 11:00 Moved');
    expect(first(at(10, 'SEQUENCE:x'), at(11, 'SEQUENCE:1'), at(12, 'SEQUENCE:1'))).toBe('09-14 12:00 Moved');
  });

  it('that match no date are counted', () => {
    const twice = ['UID:s', ...maths('RRULE:FREQ=WEEKLY;COUNT=2')];
    const lost = day => change(`${day}T083000`, ...moved(day, '1000', '1050'));
    expect(read(cal(twice, lost('20260922'))).warnings).toEqual(['1 changed occurrence does not match any date of its repeating event and was ignored.']);
    expect(read(cal(twice, lost('20260922'), lost('20260923'))).warnings).toEqual(['2 changed occurrences do not match any date of their repeating event and were ignored.']);
  });

  it('change every later date by the same amount when they say so', () => {
    const after = (id, day, start, end) => ['UID:s', `RECURRENCE-ID;RANGE=THISANDFUTURE:${id}`, ...moved(day, start, end)];
    expect(list(series, after('20260921T083000', '20260922', '1000', '1050'))).toEqual(['09-14 08:30 Maths', '09-22 10:00 Moved', '09-29 10:00 Moved', '10-06 10:00 Moved']);
    expect(list(series, after('20260928T083000', '20260930', '1400', '1450'), after('20260921T083000', '20260922', '1000', '1050'))).toEqual(['09-14 08:30 Maths', '09-22 10:00 Moved', '09-30 14:00 Moved', '10-07 14:00 Moved']);
    const allDay = [['UID:s', 'DTSTART;VALUE=DATE:20260914', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Off'], ['UID:s', 'RECURRENCE-ID;VALUE=DATE;RANGE=THISANDFUTURE:20260921', 'DTSTART;VALUE=DATE:20260923', 'SUMMARY:Off later']];
    expect(list(...allDay)).toEqual(['09-14  Off', '09-23  Off later', '09-30  Off later', '10-07  Off later']);
  });
});
