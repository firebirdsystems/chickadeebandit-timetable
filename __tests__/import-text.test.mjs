// What a pasted or uploaded timetable is read as. Schools name columns, write times and fill cells in many ways; a
// spelling that stops being read, or is read as something else, puts lessons at the wrong time without an error.
import { describe, expect, it } from 'vitest';
import {
  buildCandidate, carryOver, diffCandidate, normalizeTime, parseDayLabel, parseDelimited, parseTimeRange, parseTimetableText, planImportBatches, spanningPeriods,
} from '../src/import.js';

const read = text => { const p = parseTimetableText(text); return { entries: p.entries.map(({ slot, start_time, end_time, subject, room, teacher, label, notes }) => ({ slot, start_time, end_time, subject, room, teacher, label, notes })), errors: p.errors, warnings: p.warnings }; };
const maths = extra => ({ slot: 0, start_time: '08:30', end_time: '09:20', subject: 'Maths', room: '', teacher: '', label: '', notes: '', ...extra });

describe('parseDelimited', () => {
  it('finds the separator from the heading row, outside quotes', () => {
    expect(parseDelimited('a;b\n1,2;3').rows[1].cells).toEqual(['1,2', '3']);
    expect(parseDelimited('"a;b;c;d",e\n1,2').delimiter).toBe(',');
    expect(parseDelimited('a\tb,c,d\n1\t2').rows[1].cells).toEqual(['1', '2']);
    expect(parseDelimited('a;b,c\n').delimiter).toBe(',');
  });

  it('reads quoted cells, Windows line ends and a byte-order mark', () => {
    expect(parseDelimited('\uFEFFday,note\r\n Mon ,"say ""hi"", then\nstop"\r\n\r\nTue,x').rows).toEqual([
      { line: 1, cells: ['day', 'note'] }, { line: 2, cells: ['Mon', 'say "hi", then\nstop'] }, { line: 5, cells: ['Tue', 'x'] },
    ]);
    expect(parseDelimited('a,b\r\n').rows).toEqual([{ line: 1, cells: ['a', 'b'] }]);
    expect(() => parseDelimited('a,b\n1,"2')).toThrow('Row 2: a quoted cell is never closed.');
  });
});

describe('times', () => {
  const range = text => { const r = parseTimeRange(text); return r && `${r.start_time}-${r.end_time}${r.assumedPm ? ' pm?' : ''}${r.label ? ` ${r.label}` : ''}`; };

  it('reads one time however it is written', () => {
    const times = { '8:30': '08:30', '08.30': '08:30', '8h30': '08:30', ' 08:30:00 ': '08:30', '1:15 pm': '13:15', '1:15 P.M.': '13:15', '9am': '09:00', '12 am': '00:00', '12pm': '12:00', '12:30 a': '00:30' };
    for (const [text, time] of Object.entries(times)) expect(normalizeTime(text), text).toBe(time);
    for (const text of ['8', '13pm', '0:30am', '24:00', '8:75', 'at 8:30', '8:30 today', '', null]) expect(normalizeTime(text), String(text)).toBeNull();
  });

  it('gives a start the am or pm its end names, when that keeps them in order', () => {
    expect(range('1:00-1:50pm')).toBe('13:00-13:50');
    expect(range('9:00–9:50 am')).toBe('09:00-09:50');
    expect(range('11:30 to 12:20pm')).toBe('11:30-12:20');
    expect(range('10:45-1:15pm')).toBe('10:45-13:15');
    expect(range('9:00am - 1:15pm')).toBe('09:00-13:15');
  });

  it('takes 1:00 to 6:59 as afternoon only when nothing says am or pm', () => {
    expect(range('1:00-1:50')).toBe('13:00-13:50 pm?');
    expect(range('12:30-1:15')).toBe('12:30-13:15 pm?');
    expect(range('07:00-07:50')).toBe('07:00-07:50');
    expect(range('1:00am-1:50am')).toBe('01:00-01:50');
    expect(range('00:30-01:15')).toBe('00:30-01:15');
    expect(range('8:30am-1:15')).toBeNull();
  });

  it('refuses a range that does not run forwards, and keeps what is written beside one', () => {
    expect(range('09:00-09:00')).toBeNull();
    expect(range('09:50-09:00')).toBeNull();
    expect(range('')).toBeNull();
    expect(range('P1 - 08:30-09:20')).toBe('08:30-09:20 P1');
    expect(range('Period 2 (09:30–10:20)')).toBe('09:30-10:20 Period 2');
  });
});

// Now read as 00:00-09:00: after a range is refused, the search goes on from inside its first number.
describe('a range typed backwards from ten o’clock', () => {
  it('is refused, not read from its second digit', () => {
    for (const text of ['10:00-09:00', 'P3 10:00-09:00', '12:30 - 11:00', '10:00-10:00']) expect(parseTimeRange(text), text).toBeNull();
  });
  it('does not hide a real range after it', () => {
    expect(parseTimeRange('10:00-09:00-09:50')).toMatchObject({ start_time: '09:00', end_time: '09:50' });
    expect(parseTimeRange('P1 - 08:30-09:15')).toMatchObject({ start_time: '08:30', end_time: '09:15' });
  });
});

describe('parseDayLabel', () => {
  it('reads a weekday with its week, or a day number', () => {
    const labels = { Mon: [0, 0], 'Week A Monday': [0, 0], 'Mon (B)': [0, 1], 'Week 3 - Fri': [4, 2], 'thursday   week  d': [3, 3], ' Tues ': [1, 0], SUN: [6, 0] };
    for (const [text, [weekday, week]] of Object.entries(labels)) expect(parseDayLabel(text), text).toEqual({ weekday, week });
    for (const [text, day] of [['Day 3', 2], ['d12', 11], ['DAY10', 9]]) expect(parseDayLabel(text), text).toEqual({ rotationDay: day });
  });

  it('takes a bare number only where every day is one', () => {
    expect(parseDayLabel('12')).toBeNull();
    expect(parseDayLabel('12', { allowBareNumber: true })).toEqual({ rotationDay: 11 });
    for (const text of ['x12', '12x', '123']) expect(parseDayLabel(text, { allowBareNumber: true }), text).toBeNull();
  });

  it('refuses text it only partly understands', () => {
    for (const text of ['', null, 'Monday next', 'Mon E', 'Mon week 5', 'Day 3 late', 'Holiday', 'Day']) expect(parseDayLabel(text), String(text)).toBeNull();
  });
});

describe('a list of lessons', () => {
  const row = { day: 'Mon', start: '08:30', end: '09:20', subject: 'Maths', room: 'S12', teacher: 'Mr Smith', period: 'P1' };
  const list = (rename = {}, values = row) => `${Object.keys(values).map(k => rename[k] ?? k).join(',')}\n${Object.values(values).join(',')}`;
  const whole = maths({ room: 'S12', teacher: 'Mr Smith', label: 'P1' });

  it('knows each column by the names school systems give it', () => {
    const names = {
      day: ['Day', 'Weekday', 'Day of Week', 'Cycle Day', 'Rotation day'], start: ['Start time', 'From', 'Begins', 'Time start'], end: ['End time', 'To', 'Finish', 'Finishes', 'Time end'],
      subject: ['Subject name', 'Course', 'Course name', 'Class', 'Class name', 'Lesson'], period: ['Period name', 'Block', 'Lesson number', 'Period number'],
      room: ['Rm', 'Location', 'Classroom', 'Room number'], teacher: ['Staff', 'Instructor', 'Tutor', 'Teacher name'],
    };
    for (const [field, list_] of Object.entries(names)) for (const name of list_) expect(read(list({ [field]: name })), name).toEqual({ entries: [whole], errors: [], warnings: [] });
    for (const name of ['Week', 'Wk', 'Cycle week', 'Week A/B', 'Timetable week']) expect(read(list({ week: name }, { ...row, week: 'B' })).entries, name).toEqual([{ ...whole, slot: 7 }]);
    for (const name of ['Time', 'Times', 'Period time', 'Period times']) expect(read(`day,${name},subject\nMon,08:30-09:20,Maths`).entries, name).toEqual([maths()]);
  });

  it('prefers a column named for the subject to a lesson number or class group', () => {
    expect(read('day,lesson,class,time,subject\nMon,3,9X,08:30-09:20,Maths').entries).toEqual([maths()]);
  });

  it('reads times out of a period column', () => {
    expect(read('day,period,subject\nMon,P1 08:30-09:20,Maths').entries).toEqual([maths({ label: 'P1' })]);
    expect(read('day,period,time,subject\nMon,P1,08:30-09:20,Maths').entries).toEqual([maths({ label: 'P1' })]);
    expect(read('day,start,end,subject\nMon,1:00,1:50 PM,Maths').entries).toEqual([maths({ start_time: '13:00', end_time: '13:50' })]);
    expect(read('day,start,time,subject\nMon,junk,08:30-09:20,Maths').entries).toEqual([maths()]);
  });

  it('takes numbered days only when every lesson has one', () => {
    expect(read('day,time,subject\n1,08:30-09:20,Maths\n10,08:30-09:20,Art').entries.map(e => e.slot)).toEqual([0, 9]);
    expect(read('day,time,subject\n1,08:30-09:20,Maths\nMon,08:30-09:20,Art').errors).toEqual(['Row 2: day "1" is not a weekday or "Day N".']);
    expect(read('day,time,subject\nx,,\n2,08:30-09:20,Maths').entries.map(e => e.slot)).toEqual([1]);
  });

  it('says which row is wrong, and why', () => {
    const one = (day, week = '', time = '08:30-09:20', subject = 'Maths') => read(`day,week,time,subject\n${day},${week},${time},${subject}`);
    expect(one('Someday').errors).toEqual(['Row 2: day "Someday" is not a weekday or "Day N".']);
    expect(one('Mon', 'E').errors).toEqual(['Row 2: week "E" should be A–D or 1–4.']);
    expect(one('Mon', '')).toEqual({ entries: [maths()], errors: [], warnings: [] });
    expect(one('Day 2', 'E')).toEqual({ entries: [maths({ slot: 1 })], errors: [], warnings: [] });
    expect(one('Sat').errors).toEqual(['Row 2: weekend lessons are not supported.']);
    for (const day of ['Day 0', 'Day 11']) expect(one(day)).toEqual({ entries: [], errors: ['Row 2: rotations have Day 1 to Day 10.'], warnings: [] });
    expect(one('Day 10').entries).toEqual([maths({ slot: 9 })]);
    expect(one('Mon', '', '09:20-08:30').errors).toEqual(['Row 2: times are missing or end before they start.']);
    expect(one('Mon', '', '08:30-09:20', ' ')).toEqual({ entries: [], errors: [], warnings: ['Row 2: no subject, skipped.'] });
    expect(read('day,period,subject\nMon,P1,Maths').errors).toEqual(['Row 2: Add start and end times (or a time like 08:30-09:15); period names alone do not give bell times.']);
    expect(read('day,start,subject\nMon,08:30,Maths').errors).toEqual(['Row 2: times are missing or end before they start.']);
  });
});

describe('a grid of days', () => {
  const cell = text => read(`Time\tMon\n08:30-09:20\t"${text}"`).entries[0];

  it('separates subject, room, teacher and the rest of a cell', () => {
    const cells = {
      'Maths Rm 12': { room: 'Rm 12' }, 'Maths  room 12': { room: 'room 12' }, 'Maths (S12)': { room: 'S12' }, 'Maths - S12': { room: 'S12' }, 'Maths | Sports Hall': { room: 'Sports Hall' },
      'Maths; Lab 3; Dr Who': { room: 'Lab 3', teacher: 'Dr Who' }, 'Maths\n9X/Ma2\nMr. Smith\nS12': { teacher: 'Mr. Smith', room: 'S12', notes: '9X/Ma2' },
      'Maths,upstairs': { room: 'upstairs' }, 'Maths, upstairs, bring a book': { room: 'upstairs', notes: 'bring a book' }, 'Maths, Room 4, 9X, set 2': { room: 'Room 4', notes: '9X · set 2' },
      'Maths, 9X/Ma2': { notes: '9X/Ma2' }, 'Maths (extra) help, S12': { subject: 'Maths (extra) help', room: 'S12' }, 'Gym': { subject: 'Gym' }, 'IT2, IT2': { subject: 'IT2', room: 'IT2' },
      'Mr Smith, Maths': { teacher: 'Mr Smith' }, 'Maths, Mr Smith, Ms Jones, S12': { teacher: 'Mr Smith', room: 'S12', notes: 'Ms Jones' }, 'Maths, S12A': { room: 'S12A' },
    };
    for (const [text, parts] of Object.entries(cells)) expect(cell(text), text).toEqual(maths(parts));
  });

  it('puts each column on its own day', () => {
    expect(read('Time,Mon,Fri,Week B Tue\nP1 08:30-09:20,Maths,,Art').entries).toEqual([maths({ label: 'P1' }), maths({ slot: 8, subject: 'Art', label: 'P1' })]);
  });

  it('skips a row with nothing in it and refuses one with lessons but no times', () => {
    const grid = row => read(`Time,Mon,Tue\n${row}\n08:30-09:20,Maths,`);
    expect(grid('Morning,,')).toEqual({ entries: [maths()], errors: [], warnings: ['Row 2: "Morning" has no times or lessons, skipped.'] });
    expect(grid('Morning,Art,').errors).toEqual(['Row 2: "Morning" — Add start and end times (or a time like 08:30-09:15); period names alone do not give bell times.']);
    expect(read('Time,Mon,Lunch\n08:30-09:20,Maths,x')).toEqual({ entries: [], warnings: [], errors: ['Row 1: every column heading must be a weekday (optionally with a week) or "Day N".'] });
    expect(read('Time,Mon,Sat\n08:30-09:20,Maths,Club')).toMatchObject({ entries: [maths()], errors: ['Row 2: weekend lessons are not supported.'] });
  });

  it('keeps the cycle its headings name, however few columns are filled', () => {
    expect(buildCandidate(parseTimetableText('Time,Day 1,Day 2,Day 3\n08:30-09:20,Maths,,'))).toMatchObject({ cycle_kind: 'day_rotation', cycle_length: 3, min_cycle_length: 2 });
    expect(buildCandidate(parseTimetableText('Time,Mon,Week B Mon\n08:30-09:20,Maths,'))).toMatchObject({ cycle_kind: 'weekly', cycle_length: 2, min_cycle_length: 1 });
  });
});

describe('text that is not a timetable', () => {
  const failed = message => ({ shape: null, entries: [], errors: [message], warnings: [] });
  const row = 'Mon,08:30-09:20,Maths\n';

  it('is refused with one reason', () => {
    for (const text of ['', '  \n', null, undefined]) expect(parseTimetableText(text)).toEqual(failed('Paste a timetable or choose a file.'));
    expect(parseTimetableText('day,time,subject')).toEqual(failed('Include a heading row and at least one lesson.'));
    expect(parseTimetableText('day,"time')).toEqual(failed('Row 1: a quoted cell is never closed.'));
    const layout = failed('Could not recognise the layout. Use columns named day, start, end and subject, or a grid with days across the top and times down the side.');
    for (const text of ['a,b\n1,2', 'subject,time\nMaths,08:30-09:20', 'Mon,x\n08:30-09:20,Maths']) expect(parseTimetableText(text)).toEqual(layout);
  });

  it('has a limit on rows and size', () => {
    expect(parseTimetableText(`day,time,subject\n${row.repeat(4999)}`).entries).toHaveLength(4999);
    expect(parseTimetableText(`day,time,subject\n${row.repeat(5000)}`)).toEqual(failed('More than 5000 rows. Export only this timetable.'));
    // Two bytes each: the limit is on bytes, not characters.
    const head = 'day,time,subject\nMon,08:30-09:20,x';
    expect(parseTimetableText(`${head}${'é'.repeat((2_000_000 - head.length) / 2)}`).entries).toHaveLength(1);
    expect(parseTimetableText(`${head}${'é'.repeat((2_000_000 - head.length) / 2)}x`)).toEqual(failed('The file is larger than 2 MB. Export only this timetable.'));
  });
});

describe('spanningPeriods', () => {
  const p = (start_time, end_time) => ({ start_time, end_time });
  const span = (lesson, periods, others, usage) => spanningPeriods(lesson, periods, others, usage && (key => usage[key] ?? 0))?.map(x => `${x.start_time}-${x.end_time}`) ?? null;
  const [a, b, c] = [p('09:00', '09:50'), p('10:00', '10:50'), p('10:50', '11:40')];

  it('is the period with exactly the lesson’s times, or the ones it runs across', () => {
    expect(span(p('09:00', '10:50'), [c, b, a, p('09:00', '10:50')])).toEqual(['09:00-10:50']);
    expect(span(p('09:00', '10:50'), [c, b, a])).toEqual(['09:00-09:50', '10:00-10:50']);
    expect(span(p('09:00', '11:40'), [c, b, a])).toEqual(['09:00-09:50', '10:00-10:50', '10:50-11:40']);
  });

  it('is null when no chain starts and ends with the lesson', () => {
    expect(span(p('08:50', '10:50'), [a, b])).toBeNull();
    expect(span(p('09:00', '11:00'), [a, b])).toBeNull();
    expect(span(p('09:00', '10:50'), [])).toBeNull();
  });

  it('crosses a gap only when no other lesson that day is in it', () => {
    expect(span(p('09:00', '10:50'), [a, b], [p('09:50', '10:00')])).toBeNull();
    expect(span(p('09:00', '10:50'), [a, b], [p('10:50', '11:40'), p('08:00', '09:00')])).toEqual(['09:00-09:50', '10:00-10:50']);
    expect(span(p('09:00', '10:50'), [a, b], [p('10:30', '11:00')])).toBeNull();
  });

  it('covers the most time first, then uses the busiest periods', () => {
    const wide = p('09:50', '10:50');
    expect(span(p('09:00', '10:50'), [b, a, wide])).toEqual(['09:00-09:50', '09:50-10:50']);
    expect(span(p('09:00', '10:50'), [a, b, wide], [], { '10:00-10:50': 9 })).toEqual(['09:00-09:50', '09:50-10:50']);
    const [x, y] = [p('09:00', '09:30'), p('09:30', '09:50')], [v, w] = [p('09:00', '09:20'), p('09:20', '09:50')];
    for (const list of [[x, y, v, w], [v, w, x, y]]) {
      expect(span(p('09:00', '09:50'), list, [], { '09:00-09:30': 2 })).toEqual(['09:00-09:30', '09:30-09:50']);
      expect(span(p('09:00', '09:50'), list, [], { '09:20-09:50': 2 })).toEqual(['09:00-09:20', '09:20-09:50']);
    }
  });
});

describe('buildCandidate', () => {
  const at = (slot, start_time, end_time, subject = 'Maths', more = {}) => ({ slot, kind: 'weekly', start_time, end_time, subject, ...more });
  const build = (entries, more = {}) => buildCandidate({ shape: 'long', entries: entries.map((e, i) => ({ line: i + 2, ...e })), errors: [], warnings: [], ...more });
  const hhmm = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const everyTen = (count, slot = i => i % 5) => Array.from({ length: count }, (_, i) => at(slot(i), hhmm(480 + i * 10), hhmm(490 + i * 10)));

  it('has nothing to offer without a lesson', () => {
    expect(build([])).toEqual({ cycle_kind: null, cycle_length: 0, periods: [], lessons: [], errors: ['No lessons found.'], errorCount: 1, warnings: [], shape: 'long' });
  });

  it('lists twenty errors and counts them all', () => {
    const errors = Array.from({ length: 25 }, (_, i) => `e${i}`);
    expect(build([], { errors })).toMatchObject({ errors: errors.slice(0, 20), errorCount: 25 });
    expect(build(Array.from({ length: 25 }, () => at(0, '08:30', '09:20', '')))).toMatchObject({ errorCount: 25, errors: { length: 20 } });
  });

  it('holds text to what the editor takes', () => {
    const entry = (field, n) => at(0, '08:30', '09:20', 'Maths', { [field]: 'x'.repeat(n) });
    for (const [field, name, max] of [['subject', 'subject', 80], ['room', 'room', 80], ['teacher', 'teacher', 80], ['label', 'period name', 80], ['notes', 'notes', 500]]) {
      expect(build([entry(field, max)]).errors).toEqual([]);
      expect(build([entry(field, max + 1)]).errors).toEqual([`Row 2: ${name} is longer than ${max} characters.`]);
    }
    expect(build([at(0, '08:30', '09:20', '  ', { ref: 'Mon 08:30' })]).errors).toEqual(['Mon 08:30: a lesson has a room or teacher but no subject.']);
  });

  it('is one kind of cycle of a length the editor has', () => {
    expect(build([at(0, '08:30', '09:20'), at(1, '08:30', '09:20', 'Art', { kind: 'day_rotation' })]).errors).toEqual(['Use either weekdays or "Day N" labels, not both.']);
    expect(build([at(21, '08:30', '09:20')])).toMatchObject({ cycle_length: 4, errors: [] });
    expect(build([at(28, '08:30', '09:20')]).errors).toEqual(['Weekly patterns can repeat over at most 4 weeks.']);
    expect(build([at(0, '08:30', '09:20')], { declared: [{ slot: 9, kind: 'day_rotation' }, { slot: 7, kind: 'weekly' }] }).cycle_length).toBe(2);
  });

  it('refuses two different lessons in one cell, whichever part differs', () => {
    const same = { room: 'S1', teacher: 'Mr A', notes: 'n' };
    expect(build([at(0, '08:30', '09:20', 'Maths', same), at(0, '08:30', '09:20', 'Maths', same)])).toMatchObject({ errors: [], lessons: { length: 1 } });
    for (const other of [{ subject: 'Art' }, { room: 'S2' }, { teacher: 'Ms B' }, { notes: 'm' }]) {
      expect(build([at(0, '08:30', '09:20', 'Maths', same), at(0, '08:30', '09:20', 'Maths', { ...same, ...other })]).errors)
        .toEqual(['Rows 2 and 3 put different lessons in the same slot and period.']);
    }
    expect(build([at(0, '08:30', '09:20', 'Maths', { ref: 'A' }), at(0, '08:30', '09:20', 'Art', { ref: 'B' })]).errors).toEqual(['A and B put different lessons in the same slot and period.']);
  });

  it('names a period from its lessons when they agree', () => {
    const label = (...labels) => build(labels.map((l, i) => at(i, '08:30', '09:20', 'Maths', { label: l }))).periods[0].label;
    expect(label('Registration', 'Registration')).toBe('Registration');
    expect(label('12')).toBe('Period 12');
    expect(label('3rd')).toBe('3rd');
    expect(label('A', 'B')).toBe('Period 1');
    expect(label('', 'B')).toBe('B');
    // The name of a double lesson is not the name of either period it fills.
    const double = build([at(0, '09:00', '09:50'), at(0, '09:50', '10:40', 'Art'), at(1, '09:00', '10:40', 'PE', { label: 'Double' })]);
    expect(double.periods.map(p => p.label)).toEqual(['Period 1', 'Period 2']);
    expect(double.lessons.filter(l => l.slot === 1).map(l => [l.period_key, l.subject])).toEqual([['09:00-09:50', 'PE'], ['09:50-10:40', 'PE']]);
  });

  it('warns about times before seven and days left empty', () => {
    const everyDay = (start, end, days = 5) => build(Array.from({ length: days }, (_, i) => at(i, start, end)));
    expect(everyDay('07:00', '07:50').warnings).toEqual([]);
    expect(everyDay('06:59', '07:50').warnings).toEqual(['Lessons at 06:59-07:50 start before 07:00. If these are afternoon times, add pm and preview again.']);
    expect(everyDay('08:00', '08:50', 4).warnings).toEqual(['1 school day has no lessons in this import.']);
    expect(everyDay('08:00', '08:50', 3).warnings).toEqual(['2 school days have no lessons in this import.']);
    expect(build([at(0, '06:00', '06:50')], { shape: 'ics' }).warnings).toEqual([]);
    expect(build([at(0, '08:00', '08:50', 'x', { kind: 'day_rotation' }), at(2, '08:00', '08:50', 'x', { kind: 'day_rotation' })]).warnings).toEqual(['1 school day has no lessons in this import.']);
  });

  it('has room for 32 periods, and 16 lessons a day', () => {
    expect(build(everyTen(32)).errors).toEqual([]);
    expect(build(everyTen(33)).errors).toEqual(['33 different bell periods found; the limit is 32.']);
    expect(build(everyTen(16, () => 1)).errors).toEqual([]);
    // Row 18 holds the seventeenth lesson of that day; the last row of all is another day's.
    expect(build([...everyTen(17, () => 1), at(2, '08:00', '08:10')]).errors).toEqual(['Row 18: its day has 17 lessons; the limit is 16 a day.']);
  });
});

describe('replacing a timetable', () => {
  const period = (id, start_time, end_time) => ({ id, key: `${start_time}-${end_time}`, start_time, end_time });
  const current = () => ({
    timetable: { cycle_kind: 'weekly', cycle_length: 1 }, periods: [period('p1', '08:00', '08:50'), period('p3', '11:00', '11:50'), period('p2', '09:00', '09:50')],
    lessons: [{ slot: 1, period_id: 'p1', subject: 'Maths', room: 'S1', teacher: '', color: 'red', notes: 'bring book' }, { slot: 0, period_id: 'p2', subject: 'Art', color: 'blue' }, { slot: 0, period_id: 'p1', subject: 'Maths', color: 'green' }],
  });
  const candidate = () => ({
    cycle_kind: 'weekly', cycle_length: 2, periods: [period('a', '12:00', '12:50'), period('b', '08:00', '08:50'), period('c', '10:00', '10:50')],
    lessons: [{ slot: 1, period_key: '08:00-08:50', subject: 'Maths', room: 'S2' }, { slot: 0, period_key: '10:00-10:50', subject: 'PE' }, { slot: 0, period_key: '08:00-08:50', subject: 'Maths' }],
  });

  it('lists what changes in day and time order', () => {
    expect(diffCandidate(candidate(), current())).toEqual({
      cycleChanged: true, kindChanged: false, addedTimes: ['10:00-10:50', '12:00-12:50'], removedTimes: ['09:00-09:50', '11:00-11:50'], lessonCounts: { before: 3, after: 3 },
      lessons: [
        { slot: 0, time: '09:00-09:50', change: 'removed', before: 'Art', after: '' },
        { slot: 0, time: '10:00-10:50', change: 'added', before: '', after: 'PE' },
        { slot: 1, time: '08:00-08:50', change: 'changed', before: 'Maths · S1', after: 'Maths · S2' },
      ],
    });
    expect(diffCandidate({ ...candidate(), cycle_kind: 'day_rotation', cycle_length: 1 }, current())).toMatchObject({ cycleChanged: true, kindChanged: true, lessons: [] });
    expect(diffCandidate({ ...candidate(), cycle_length: 1 }, current()).cycleChanged).toBe(false);
  });

  it('keeps a subject’s first colour and an unchanged lesson’s notes', () => {
    const rows = cycle_kind => ({ cycle_kind, periods: [period('n1', '08:00', '08:50')], lessons: [
      { slot: 1, period_id: 'n1', subject: 'Maths', color: '', notes: '' }, { slot: 0, period_id: 'n1', subject: 'Art', color: 'pink', notes: '' }, { slot: 2, period_id: 'n1', subject: 'New', color: '', notes: 'own' }] });
    const kept = kind => carryOver(rows(kind), current()).lessons.map(l => [l.subject, l.color, l.notes]);
    expect(kept('weekly')).toEqual([['Maths', 'red', 'bring book'], ['Art', 'pink', ''], ['New', '', 'own']]);
    expect(kept('day_rotation')).toEqual([['Maths', 'red', ''], ['Art', 'pink', ''], ['New', '', 'own']]);
  });
});

describe('planImportBatches', () => {
  const draft = { id: 'tt', revision: 4 };
  const plan = (periods, lessons, exceptions, limits) => planImportBatches(draft, periods, lessons, exceptions, { prefix: 'x__', now: 'NOW', limits });
  const guard = revision => ({ sql: "UPDATE x__timetables SET revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? AND status = 'draft'", params: ['NOW', 'tt', revision], requireChanges: true });
  const period = i => ({ id: `p${i}`, timetable_id: 'tt', label: 'P', start_time: '08:00', end_time: '08:50', sort_order: i, created_by: 'mum' });
  const lesson = { id: 'l', timetable_id: 'tt', slot: 3, period_id: 'p0', subject: 'Maths', room: 'S1', teacher: 'Mr A', color: 'red', notes: 'n', created_by: 'mum' };
  const holiday = { id: 'e', timetable_id: 'tt', start_date: 's', end_date: 'e', kind: 'no_school', override_slot: null, label: 'Break', created_by: 'mum' };

  it('writes periods, then lessons, then exceptions, behind the draft’s revision', () => {
    expect(plan([period(0), period(1)], [lesson], [holiday])).toEqual({ revision: 5, batches: [[
      guard(4),
      { sql: 'INSERT INTO x__periods (id,timetable_id,label,start_time,end_time,sort_order,created_by) VALUES (?,?,?,?,?,?,?),(?,?,?,?,?,?,?)', params: ['p0', 'tt', 'P', '08:00', '08:50', 0, 'mum', 'p1', 'tt', 'P', '08:00', '08:50', 1, 'mum'] },
      { sql: 'INSERT INTO x__lessons (id,timetable_id,slot,period_id,subject,room,teacher,color,notes,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', params: ['l', 'tt', 3, 'p0', 'Maths', 'S1', 'Mr A', 'red', 'n', 'mum'] },
      { sql: 'INSERT INTO x__exceptions (id,timetable_id,start_date,end_date,kind,override_slot,label,created_by) VALUES (?,?,?,?,?,?,?,?)', params: ['e', 'tt', 's', 'e', 'no_school', null, 'Break', 'mum'] },
    ]] });
    expect(plan([], [], [])).toEqual({ revision: 4, batches: [] });
  });

  it('starts another batch at the next revision when one is full', () => {
    const size = s => new TextEncoder().encode(JSON.stringify(s)).length;
    const one = plan([period(0)], [], []).batches[0][1], limits = bytes => ({ statements: 25, params: 7, bytes });
    const two = size(guard(4)) + 2 * size(one);
    expect(plan([period(0), period(1)], [], [], limits(two)).batches.map(b => b.length)).toEqual([3]);
    const split = plan([period(0), period(1)], [], [], limits(two - 1));
    expect(split.revision).toBe(6);
    expect(split.batches.map(b => b[0])).toEqual([guard(4), guard(5)]);
    expect(split.batches.map(b => b[1].params[0])).toEqual(['p0', 'p1']);
    const least = size(guard(4)) + size(one);
    expect(plan([period(0)], [], [], limits(least)).batches).toHaveLength(1);
    expect(() => plan([period(0)], [], [], limits(least - 1))).toThrow('A single import statement is too large.');
  });
});
