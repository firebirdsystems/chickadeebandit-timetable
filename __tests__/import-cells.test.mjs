// What one cell of a pasted timetable is split into, and how a long lesson is laid over shorter periods.
import { describe, expect, it } from 'vitest';
import { buildCandidate, IMPORT_LIMITS, parseTimetableText, spanningPeriods } from '../src/import.js';

const cell = text => {
  const { entries } = parseTimetableText(`Time,Mon\n08:30-09:20,"${text}"`);
  const { subject, room, teacher, notes } = entries[0];
  return { subject, ...(room && { room }), ...(teacher && { teacher }), ...(notes && { notes }) };
};

describe('a timetable cell', () => {
  it('knows a room written before the subject', () => {
    for (const room of ['Room 12', 'Rm. 12', 'rm  S12', 'Lab 3', 'Lab3', 'Hall 2b-1']) expect(cell(`${room}\nMaths`), room).toEqual({ subject: 'Maths', room });
    for (const subject of ['Hall 2 assembly', 'Gym', 'Room']) expect(cell(subject), subject).toEqual({ subject });
  });

  it('picks the part that is a room over one that only contains something like it', () => {
    for (const other of ['GROUP12', 'S12 set', 'Hall duty']) expect(cell(`Maths\n${other}\nB4`), other).toEqual({ subject: 'Maths', room: 'B4', notes: other });
  });

  it('takes a teacher only from the start of a part', () => {
    expect(cell('Maths\nB4\nMrs  Hu')).toEqual({ subject: 'Maths', room: 'B4', teacher: 'Mrs  Hu' });
    expect(cell('Maths\nB4\nCover for Mr Hu')).toEqual({ subject: 'Maths', room: 'B4', notes: 'Cover for Mr Hu' });
  });

  it('takes a room off the end of the subject, and only there', () => {
    for (const text of ['Maths (S1)', 'Maths(S1)', 'Maths   (S1)']) expect(cell(text), text).toEqual({ subject: 'Maths', room: 'S1' });
    expect(cell('Maths Rm12')).toEqual({ subject: 'Maths', room: 'Rm12' });
    for (const subject of ['Maths (Set 1) extra', 'Maths Room 12 upstairs']) expect(cell(subject), subject).toEqual({ subject });
  });
});

describe('spanningPeriods', () => {
  const p = (start_time, end_time) => ({ start_time, end_time });
  const lesson = p('09:00', '11:00');

  it('joins periods in time order, over a break', () => {
    const [a, b] = [p('09:00', '09:50'), p('10:10', '11:00')];
    expect(spanningPeriods(lesson, [b, a])).toEqual([a, b]);
    expect(spanningPeriods(lesson, [b, a, lesson])).toEqual([lesson]);
  });

  it('does not count another lesson that day as a break', () => {
    const periods = [p('09:00', '09:50'), p('10:10', '11:00')];
    expect(spanningPeriods(lesson, periods, [p('09:50', '10:10')])).toBeNull();
    expect(spanningPeriods(lesson, periods, [p('08:00', '09:00'), p('11:00', '11:50')])).toEqual(periods);
  });

  it('never reaches outside the lesson', () => {
    expect(spanningPeriods(lesson, [p('08:30', '10:00'), p('10:00', '11:00')])).toBeNull();
    expect(spanningPeriods(lesson, [p('09:00', '10:00'), p('10:00', '11:30')])).toBeNull();
  });
});

describe('what the preview says', () => {
  const entry = (line, start_time, end_time) => ({ slot: 0, kind: 'weekly', line, start_time, end_time, subject: `S${line}`, room: '', teacher: '', label: '', notes: '' });
  const build = entries => buildCandidate({ shape: 'long', entries, errors: [], warnings: [] });

  it('lists every time that looks like a missing pm', () => {
    expect(build([entry(2, '05:00', '05:50'), entry(3, '06:00', '06:50'), entry(4, '07:00', '07:50')]).warnings[0])
      .toBe('Lessons at 05:00-05:50, 06:00-06:50 start before 07:00. If these are afternoon times, add pm and preview again.');
  });

  it('points at the lowest row of a day with too many lessons', () => {
    const count = IMPORT_LIMITS.lessonsPerDay + 1;
    const at = i => `${String(7 + Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`;
    const rows = Array.from({ length: count }, (_, i) => entry(count + 1 - i, at(i), at(i + 1)));
    expect(build(rows).errors).toContain(`Row ${count + 1}: its day has ${count} lessons; the limit is ${IMPORT_LIMITS.lessonsPerDay} a day.`);
  });
});
