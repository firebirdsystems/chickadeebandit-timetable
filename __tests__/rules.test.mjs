// What a timetable may hold, and the rows a save writes. A rule that stops being checked stores a timetable the grid,
// the calendar feed and other apps then read wrongly, so each one is tried on both sides of its limit.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  anchorFromPhase, clipExceptions, columnSlots, dateInZone, dayNumber, fillingLesson, insertRows, nextFreeCell, orderedPeriods, parseExceptions,
  planStarterPeriods, projectSchoolDays, replaceActiveStatements, rotationIndex, schoolDayStatements, slotForDate, validateLessons, validatePeriods,
  validateTimetable, validTime, weekBFromWeekA,
} from '../src/logic.js';

// 14 September 2026 is a Monday.
const weekly = extra => ({ id: 'tt', name: 'School', cycle_kind: 'weekly', cycle_length: 2, anchor_date: '2026-09-14', start_date: '2026-09-14', end_date: '2026-10-09', override_consumes_cycle_day: 0, revision: 3, ...extra });
const rotation = extra => weekly({ cycle_kind: 'day_rotation', cycle_length: 6, ...extra });
const off = (start_date, end_date = start_date) => ({ kind: 'no_school', start_date, end_date, label: 'Break' });
const swap = (date, override_slot = 0) => ({ kind: 'day_override', start_date: date, end_date: date, override_slot, label: 'Swap' });
let n;
const newId = () => `id${++n}`;
beforeEach(() => { n = 0; });

describe('validateTimetable', () => {
  const refuses = (t, message, exceptions) => expect(() => validateTimetable(t, exceptions)).toThrow(message);

  it('takes 1 to 4 weeks or 2 to 10 days', () => {
    for (const cycle_length of [1, 4, '2']) expect(validateTimetable(weekly({ cycle_length }))).toBe(26);
    for (const cycle_length of [2, 10]) expect(validateTimetable(rotation({ cycle_length }))).toBe(26);
    for (const cycle_length of [0, 5, 1.5, 'two']) refuses(weekly({ cycle_length }), 'Invalid cycle length.');
    for (const cycle_length of [1, 11, 2.5]) refuses(rotation({ cycle_length }), 'Invalid cycle length.');
    refuses(weekly({ cycle_kind: 'monthly' }), 'Choose a cycle type.');
  });

  it('spans 1 to 366 days', () => {
    expect(validateTimetable(weekly({ end_date: '2026-09-14' }))).toBe(1);
    expect(validateTimetable(weekly({ end_date: '2027-09-14' }))).toBe(366);
    refuses(weekly({ end_date: '2027-09-15' }), 'A term must span 1–366 days.');
    refuses(weekly({ end_date: '2026-09-13' }), 'A term must span 1–366 days.');
  });

  it('starts a weekly cycle on a Monday and a day rotation on any school day', () => {
    refuses(weekly({ anchor_date: '2026-09-15' }), 'Week anchor must be Monday.');
    expect(validateTimetable(rotation({ anchor_date: '2026-09-18' }))).toBe(26);
    refuses(rotation({ anchor_date: '2026-09-19' }), 'Day 1 anchor must be a school day.');
    refuses(rotation({ anchor_date: '' }), 'Use a YYYY-MM-DD date.');
    refuses(weekly({ anchor_date: '2026-02-30' }), 'Invalid calendar date.');
  });

  it('has a name', () => {
    for (const name of ['', '   ', null, undefined]) refuses(weekly({ name }), 'Give the timetable a name.');
  });

  it('keeps every exception inside the term, the first and last day included', () => {
    expect(validateTimetable(weekly(), [off('2026-09-14', '2026-10-09')])).toBe(26);
    for (const e of [off('2026-09-13', '2026-09-14'), off('2026-10-09', '2026-10-10'), off('2026-09-16', '2026-09-15')]) refuses(weekly(), 'Exception dates must be inside the term.', [e]);
    refuses(weekly(), 'Unknown exception type.', [{ ...off('2026-09-16'), kind: 'half_day' }]);
  });

  it('overrides one school day with a day the cycle has', () => {
    for (const slot of [0, 4, 7, 11]) expect(validateTimetable(weekly(), [swap('2026-09-16', slot)])).toBe(26);
    for (const slot of [-1, 5, 6, 12, 14, 1.5, NaN, '3']) refuses(weekly(), 'Invalid override slot.', [swap('2026-09-16', slot)]);
    for (const slot of [0, 5]) expect(validateTimetable(rotation(), [swap('2026-09-16', slot)])).toBe(26);
    for (const slot of [-1, 6]) refuses(rotation(), 'Invalid override slot.', [swap('2026-09-16', slot)]);
    refuses(weekly(), 'Override a single school day.', [{ ...swap('2026-09-16'), end_date: '2026-09-17' }]);
    refuses(weekly(), 'Override a single school day.', [swap('2026-09-19')]);
    expect(validateTimetable(weekly(), [swap('2026-09-18')])).toBe(26);
  });

  it('refuses an override on a day another exception covers; holidays may overlap', () => {
    const clash = 'Exceptions conflict on a school date.';
    refuses(weekly(), clash, [off('2026-09-15', '2026-09-16'), swap('2026-09-16')]);
    refuses(weekly(), clash, [swap('2026-09-16'), off('2026-09-16', '2026-09-17')]);
    refuses(weekly(), clash, [off('2026-09-21'), swap('2026-09-16', 1), swap('2026-09-16', 2)]);
    expect(validateTimetable(weekly(), [off('2026-09-14', '2026-09-15'), swap('2026-09-16'), off('2026-09-17', '2026-09-18')])).toBe(26);
    expect(validateTimetable(weekly(), [off('2026-09-14', '2026-09-16'), off('2026-09-15', '2026-09-18')])).toBe(26);
  });
});

describe('cycle arithmetic', () => {
  it('accepts only a real phase on a school day', () => {
    for (const phase of [-1, 2, 0.5, NaN]) expect(() => anchorFromPhase('2026-09-16', 'weekly', 2, phase)).toThrow('Choose a valid cycle phase.');
    expect(() => anchorFromPhase('2026-09-19', 'weekly', 2, 0)).toThrow('Choose a school day.');
    expect(() => anchorFromPhase('2026-09-16', 'monthly', 2, 0)).toThrow('Unknown cycle type.');
    expect(anchorFromPhase('2026-09-18', 'weekly', 2, 0)).toBe('2026-09-14');
    // Friday is Day 5, so Day 1 was the Monday; a Day 6 on the Monday after reaches back over the weekend.
    expect(anchorFromPhase('2026-09-18', 'day_rotation', 6, 4)).toBe('2026-09-14');
    expect(anchorFromPhase('2026-09-21', 'day_rotation', 6, 5)).toBe('2026-09-14');
  });

  it('counts a rotation backwards from its Day 1 as well', () => {
    expect(rotationIndex('2026-09-11', rotation(), [])).toBe(5);
    expect(rotationIndex('2026-09-10', rotation(), [])).toBe(4);
    expect(slotForDate('2026-09-07', weekly())).toBe(7);
  });

  it('clips holidays to a term and keeps only the overrides inside it', () => {
    const [start, end] = ['2026-09-14', '2026-10-09'];
    expect(clipExceptions([off('2026-09-01', '2026-09-15'), off('2026-10-08', '2026-10-20'), off('2026-09-01', '2026-10-20'), off('2026-09-14'), off('2026-10-09')], start, end))
      .toEqual([off(start, '2026-09-15'), off('2026-10-08', end), off(start, end), off(start), off(end)]);
    expect(clipExceptions([off('2026-09-01', '2026-09-13'), off('2026-10-10', '2026-10-12'), swap('2026-09-11'), swap('2026-10-12')], start, end)).toEqual([]);
    expect(clipExceptions([swap(start), swap(end)], start, end)).toEqual([swap(start), swap(end)]);
  });

  it('reads only a whole date and a whole time', () => {
    for (const text of ['x2026-09-14', '2026-09-14T00:00', '2026-9-14', null]) expect(() => dayNumber(text)).toThrow('Use a YYYY-MM-DD date.');
    expect(['00:00', '09:30', '19:59', '23:59'].map(validTime)).toEqual([true, true, true, true]);
    expect(['24:00', '9:30', '09:60', '09:30:00', ' 09:30', '', null].map(validTime)).toEqual(Array(7).fill(false));
  });

  it('labels the columns by week only when there is more than one', () => {
    expect(columnSlots(weekly({ cycle_length: 1 })).map(c => c.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    expect(columnSlots(weekly())[5]).toEqual({ slot: 7, label: 'Week B · Mon' });
    expect(columnSlots(rotation({ cycle_length: 2 }))).toEqual([{ slot: 0, label: 'Day 1' }, { slot: 1, label: 'Day 2' }]);
  });
});

describe('validatePeriods and validateLessons', () => {
  const period = (id, start_time, end_time, sort_order) => ({ id, start_time, end_time, sort_order });
  let p1, p2, lesson;
  beforeEach(() => {
    p1 = period('p1', '08:00', '08:50', 0); p2 = period('p2', '09:00', '09:50', 1);
    lesson = { id: 'l', timetable_id: 'tt', slot: 0, period_id: 'p1', subject: 'Maths' };
  });

  it('gives each period its own id and place', () => {
    expect(() => validatePeriods([p1, p2])).not.toThrow();
    expect(() => validatePeriods([p1, { ...p2, id: 'p1' }])).toThrow('Periods need unique ids and order.');
    expect(() => validatePeriods([p1, { ...p2, sort_order: '0' }])).toThrow('Periods need unique ids and order.');
  });

  it('ends each period after it starts', () => {
    for (const [start, end] of [['8:00', '08:50'], ['08:00', '25:00'], ['08:00', '08:00'], ['09:00', '08:00'], ['', '08:50'], ['08:00', '']]) {
      expect(() => validatePeriods([period('p', start, end, 0)])).toThrow('Enter a valid start and end time.');
    }
  });

  it('puts a lesson only on a day the cycle has', () => {
    const refuses = (slot, t) => expect(() => validateLessons([{ ...lesson, slot }], [p1], t)).toThrow('Lesson uses an invalid cycle slot.');
    for (const slot of [-1, 5, 12, 14, 0.5, '1']) refuses(slot, weekly());
    for (const slot of [-1, 6]) refuses(slot, rotation());
    for (const slot of [4, 11]) expect(() => validateLessons([{ ...lesson, slot }], [p1], weekly())).not.toThrow();
    expect(() => validateLessons([{ ...lesson, slot: 5 }], [p1], rotation())).not.toThrow();
  });

  it('ties a lesson to its own timetable, with a subject, one to a cell', () => {
    expect(() => validateLessons([{ ...lesson, timetable_id: 'other' }], [p1], weekly())).toThrow('Lesson period belongs to another timetable.');
    for (const subject of ['', '  ', null]) expect(() => validateLessons([{ ...lesson, subject }], [p1], weekly())).toThrow('A period may have only one lesson per day.');
    expect(() => validateLessons([lesson, { ...lesson, slot: 1 }, { ...lesson, period_id: 'p2' }], [p1, p2], weekly())).not.toThrow();
    expect(() => validateLessons([], [{ ...p1, end_time: '07:00' }], weekly())).toThrow('Enter a valid start and end time.');
  });
});

describe('the rows a save writes', () => {
  it('dates a save by the household’s calendar', () => {
    const at = new Date('2026-07-04T02:30:00Z');
    expect(dateInZone(at, 'America/Los_Angeles')).toBe('2026-07-03');
    expect(dateInZone(at, 'UTC')).toBe('2026-07-04');
    expect(dateInZone(at, 'Asia/Tokyo')).toBe('2026-07-04');
  });

  it('splits rows into inserts of at most 100 values, losing none', () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({ a: i, b: null, c: undefined, d: 0, e: `r${i}` }));
    const statements = insertRows('periods', ['a', 'b', 'c', 'd', 'e'], rows);
    expect(statements.map(s => s.params.length)).toEqual([100, 100, 25]);
    expect(statements.flatMap(s => s.params)).toEqual(rows.flatMap(r => [r.a, null, '', 0, r.e]));
    expect(insertRows('periods', ['a', 'e'], rows.slice(0, 3), 2)).toEqual([
      { sql: 'INSERT INTO app_timetable__periods (a,e) VALUES (?,?),(?,?)', params: [0, 'r0', 1, 'r1'] },
      { sql: 'INSERT INTO app_timetable__periods (a,e) VALUES (?,?)', params: [2, 'r2'] },
    ]);
    // Seven columns: fourteen rows are 98 values.
    expect(insertRows('x', [...'abcdefg'], rows).map(s => s.params.length)).toEqual([98, 98, 98, 21]);
    expect(insertRows('x', ['a'], [])).toEqual([]);
  });

  const days = [
    { sql: 'DELETE FROM app_timetable__school_days WHERE timetable_id = ?', params: ['tt'] },
    { sql: 'INSERT INTO app_timetable__school_days (id,timetable_id,day_date,slot,created_by) VALUES (?,?,?,?,?),(?,?,?,?,?)',
      params: ['tt:2026-09-14', 'tt', '2026-09-14', 0, 'mum', 'tt:2026-09-16', 'tt', '2026-09-16', 2, 'mum'] },
  ];

  it('rewrites the school days, without the days off', () => {
    expect(schoolDayStatements(weekly({ end_date: '2026-09-16' }), [off('2026-09-15')], 'mum')).toEqual(days);
  });

  it('labels a projected day with its exception, and no other day', () => {
    expect(projectSchoolDays(weekly({ end_date: '2026-09-15' }), [swap('2026-09-15', 7)])).toEqual([
      { id: 'tt:2026-09-14', timetable_id: 'tt', day_date: '2026-09-14', slot: 0, label: '', materializer_version: 1 },
      { id: 'tt:2026-09-15', timetable_id: 'tt', day_date: '2026-09-15', slot: 7, label: 'Swap', materializer_version: 1 },
    ]);
  });

  it('archives the old timetable and activates the new one, each only as it was read', () => {
    const t = weekly({ end_date: '2026-09-16' }), by = { now: 'NOW', actor: 'mum' };
    const set = (status, id, revision) => ({
      sql: `UPDATE app_timetable__timetables SET status = '${status}', revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`,
      params: ['NOW', id, revision], requireChanges: true });
    expect(replaceActiveStatements(t, { id: 'old', revision: 9 }, [off('2026-09-15')], by)).toEqual([set('archived', 'old', 9), set('active', 'tt', 3), ...days]);
    expect(replaceActiveStatements(t, null, [off('2026-09-15')], by)).toEqual([set('active', 'tt', 3), ...days]);
  });
});

describe('planStarterPeriods', () => {
  const plan = v => planStarterPeriods({ first_start: '08:30', period_count: '3', period_minutes: '50', break_minutes: '10', ...v }, { timetable_id: 'tt', actor: 'mum', newId });

  it('spaces the periods by a lesson and a break', () => {
    expect(plan()).toEqual([['08:30', '09:20'], ['09:30', '10:20'], ['10:30', '11:20']]
      .map(([start_time, end_time], i) => ({ id: `id${i + 1}`, timetable_id: 'tt', label: `Period ${i + 1}`, start_time, end_time, sort_order: i, created_by: 'mum' })));
    expect(plan({ period_count: '0' })).toEqual([]);
  });

  it('takes 0–12 periods of 10–120 minutes with 0–60 between', () => {
    expect(plan({ period_count: '12', period_minutes: '10', break_minutes: '0' }).at(-1)).toMatchObject({ start_time: '10:20', end_time: '10:30' });
    expect(plan({ period_minutes: '120', break_minutes: '60' }).at(-1)).toMatchObject({ start_time: '14:30', end_time: '16:30' });
    for (const v of [{ period_count: '13' }, { period_count: '-1' }, { period_count: '1.5' }, { period_minutes: '9' }, { period_minutes: '121' }, { break_minutes: '-1' }, { break_minutes: '61' }, { period_minutes: 'x' }]) {
      expect(() => plan(v)).toThrow('Use 0–12 bell periods');
    }
  });

  it('stays inside one day', () => {
    expect(plan({ first_start: '22:00', period_count: '1', period_minutes: '119' })[0].end_time).toBe('23:59');
    expect(() => plan({ first_start: '22:00', period_count: '1', period_minutes: '120' })).toThrow('Bell schedule must fit within one day.');
  });
});

describe('weekBFromWeekA', () => {
  it('copies Monday to Friday of Week A a week on, and nothing else', () => {
    const lesson = (id, slot) => ({ id, slot, subject: id, period_id: 'p', created_by: 'dad' });
    expect(weekBFromWeekA([lesson('mon', 0), lesson('fri', 4), lesson('sat', 5), lesson('b-mon', 7), lesson('bad', -1)], { actor: 'mum', newId })).toEqual([
      { id: 'id1', slot: 7, subject: 'mon', period_id: 'p', created_by: 'mum' }, { id: 'id2', slot: 11, subject: 'fri', period_id: 'p', created_by: 'mum' },
    ]);
  });
});

describe('parseExceptions', () => {
  const parse = text => parseExceptions(text, { timetable_id: 'tt', actor: 'mum', newId });
  it('refuses a day_override line whose slot is blank or not a number', () => {
    for (const line of ['day_override | 2026-09-16 | | Sports day', 'day_override | 2026-09-16', 'day_override | 2026-09-16 | two', 'day_override | 2026-09-16 | -1', 'day_override | 2026-09-16 | 1.5']) {
      expect(() => parse(line), line).toThrow('A day_override line needs the number of the cycle day to run, after the date.');
    }
    expect(parse('day_override | 2026-09-16 | 0')[0].override_slot).toBe(0);
  });

  it('reads one exception a line', () => {
    expect(parse('  no_school | 2026-09-21 | 2026-09-25 | Half term\n\nday_override|2026-09-16|7|Sports day\nno_school | 2026-10-01 | 2026-10-01\n')).toEqual([
      { id: 'id1', timetable_id: 'tt', kind: 'no_school', start_date: '2026-09-21', end_date: '2026-09-25', override_slot: null, label: 'Half term', created_by: 'mum' },
      { id: 'id2', timetable_id: 'tt', kind: 'day_override', start_date: '2026-09-16', end_date: '2026-09-16', override_slot: 7, label: 'Sports day', created_by: 'mum' },
      { id: 'id3', timetable_id: 'tt', kind: 'no_school', start_date: '2026-10-01', end_date: '2026-10-01', override_slot: null, label: '', created_by: 'mum' },
    ]);
    for (const empty of ['', '  \n ', null, undefined]) expect(parse(empty)).toEqual([]);
  });

  it('refuses a line that is neither', () => {
    expect(() => parse('holiday | 2026-09-21 | 2026-09-25')).toThrow('Exception lines start with no_school or day_override.');
  });
});

describe('the lesson grid', () => {
  const period = (id, start_time, end_time, sort_order = 0) => ({ id, start_time, end_time, sort_order });
  const at = (slot, period_id) => ({ id: `${slot}${period_id}`, slot, period_id });
  const slots = [{ slot: 0 }, { slot: 1 }];
  let rows;
  // Late start: its first period runs across the ordinary first two.
  beforeEach(() => { rows = [period('p1', '08:00', '09:00'), period('late', '08:30', '09:30'), period('p2', '09:00', '10:00')]; });

  it('orders rows by start, then end, then the order they were given', () => {
    const list = [period('e', '09:00', '09:30'), period('d', '08:00', '09:00', '10'), period('c', '08:00', '09:00', '9'), period('b', '08:00', '08:45'), period('a', '07:00', '12:00')];
    expect(orderedPeriods(list).map(p => p.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(list[0].id).toBe('e');
  });

  it('finds the earliest lesson of that day overlapping a period, not one in it', () => {
    const lessons = [at(0, 'p2'), at(0, 'p1'), at(1, 'late'), at(0, 'gone')];
    expect(fillingLesson(0, rows[1], lessons, rows)).toEqual(at(0, 'p1'));
    expect(fillingLesson(0, rows[0], lessons, rows)).toBeNull();
    expect(fillingLesson(1, rows[2], lessons, rows)).toEqual(at(1, 'late'));
  });

  it('goes down the day, past cells another lesson fills, and on to the next day', () => {
    const next = (slot, periodId, lessons) => nextFreeCell({ slot, periodId }, slots, rows, lessons, rows);
    expect(next(0, 'p1', [])).toEqual({ slot: 0, periodId: 'late' });
    expect(next(0, 'p1', [at(0, 'p1')])).toEqual({ slot: 0, periodId: 'p2' });
    expect(next(0, 'p2', [])).toEqual({ slot: 1, periodId: 'p1' });
    expect(next(1, 'p2', [])).toEqual({ slot: 0, periodId: 'p1' });
    expect(next(0, 'p2', [at(1, 'late')])).toEqual({ slot: 1, periodId: 'late' });
  });
});
