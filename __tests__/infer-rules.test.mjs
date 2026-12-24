// The rules behind what an import leaves out, fills in or says about a calendar. Each is tried on both sides of its
// line, because a lesson dropped or added quietly is a wrong timetable that looks right.
import { describe, expect, it } from 'vitest';
import { candidateForFit, checkObservedDays, inferTimetable, markerOf, suggestedHolidays } from '../src/infer.js';
import { addDays, weekday } from './dates.mjs';

// 7 September 2026 is a Monday.
const FIRST = '2026-09-07';
const BELLS = [['08:30', '09:20'], ['09:25', '10:15'], ['10:30', '11:20']];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const lesson = (date, bell, subject, more) => ({ all_day: false, date, end_date: date, start_time: (BELLS[bell] ?? bell)[0], end_time: (BELLS[bell] ?? bell)[1], subject, room: '', teacher: '', notes: '', ...more });
const allDay = (date, subject, end_date = date) => ({ all_day: true, date, end_date, start_time: '', end_time: '', subject, room: '', teacher: '', notes: '' });
const schoolDays = (weeks, closed = []) => Array.from({ length: weeks * 7 }, (_, i) => addDays(FIRST, i)).filter(d => weekday(d) < 5 && !closed.includes(d));
/** Two lessons every school day, the same each week: "Mon 1", "Mon 2" … */
const everyWeek = (weeks = 8, { closed, subject = (d, p) => `${DAYS[weekday(d)]} ${p + 1}` } = {}) => schoolDays(weeks, closed).flatMap(d => [0, 1].map(p => lesson(d, p, subject(d, p))).filter(o => o.subject));
const infer = observations => inferTimetable({ observations, warnings: [], errors: [] });
const build = observations => candidateForFit(infer(observations), observations);
const on = (c, slot) => c.lessons.filter(l => l.slot === slot).map(l => `${l.period_key.slice(0, 5)} ${l.subject}`);
const nth = (wd, week) => addDays(FIRST, week * 7 + wd);

describe('labels', () => {
  it('are read however a school writes them, and not inside other titles', () => {
    for (const t of ['Day 3', 'day3', ' DAY 3 ', 'Day 3!', 'Day 3...', 'School  day 3', 'Rotation Day 3', 'Timetable day  3', 'Cycle day 3:']) expect(markerOf(t), t).toEqual({ rotationDay: 2 });
    for (const t of ['Week B', 'week b', 'Week 2', 'WeekB', 'Cycle week 2', 'Timetable  Week  B.']) expect(markerOf(t), t).toEqual({ week: 1 });
    expect([markerOf('Day 1'), markerOf('Week A'), markerOf('Week 4')]).toEqual([{ rotationDay: 0 }, { week: 0 }, { week: 3 }]);
    for (const t of ['Day 3 trip', 'My day 3', 'Day. 3', 'Week Bee', 'Half week B', 'Week 5', 'Day 100', '', null]) expect(markerOf(t), String(t)).toBeNull();
  });

  it('of the more frequent kind are used when a calendar has both', () => {
    const lessons = everyWeek(6);
    const both = 'The calendar has both "Day N" and "Week" labels; only the more frequent kind was used.';
    const mostlyWeeks = infer([...lessons, ...[0, 1, 2, 3].map(w => allDay(nth(0, w), `Week ${'AB'[w % 2]}`)), allDay(nth(1, 0), 'Day 9')]);
    expect(mostlyWeeks.warnings).toEqual([both]);
    expect(mostlyWeeks.fits.map(f => [f.cycle_kind, f.cycle_length])).toEqual([['weekly', 2]]);
    const mostlyDays = infer([...lessons, ...schoolDays(6).map((d, i) => allDay(d, `Day ${i % 5 + 1}`)).slice(1), allDay(nth(0, 0), 'Week D')]);
    expect(mostlyDays.warnings).toEqual([both]);
    expect(mostlyDays.fits.map(f => [f.cycle_kind, f.cycle_length])).toEqual([['day_rotation', 5]]);
    expect(infer([...lessons, allDay(nth(0, 0), 'Week A')]).warnings).toEqual([]);
  });

  it('that disagree are counted, and a "Day N" label over several days is not one', () => {
    const lessons = everyWeek(6);
    const conflict = (...extra) => infer([...lessons, ...extra]).warnings;
    expect(conflict(allDay(FIRST, 'Day 1'), allDay(FIRST, 'Day 2'))).toEqual(['1 date has two different "Day"/"Week" labels; the first was used.']);
    expect(conflict(allDay(FIRST, 'Week A', nth(1, 0)), allDay(FIRST, 'Week B', nth(1, 0)))).toEqual(['2 dates have two different "Day"/"Week" labels; the first was used.']);
    expect(conflict(allDay(FIRST, 'Day 1'), allDay(FIRST, 'Day 1'))).toEqual([]);
    expect(infer([...lessons, allDay(FIRST, 'Day 9', nth(1, 0))]).data.markers.size).toBe(0);
    // A week's label may cover its weekend; a longer one is not a week.
    expect(infer([...lessons, allDay(FIRST, 'Week A', nth(6, 0))]).data.markers.size).toBe(5);
    expect(infer([...lessons, allDay(FIRST, 'Week A', nth(0, 1))]).data.markers.size).toBe(0);
  });
});

describe('what is said about events not used', () => {
  it('counts untitled and weekend events', () => {
    const lessons = everyWeek(6);
    const [sat, sun] = [nth(5, 0), nth(6, 0)];
    expect(infer([...lessons, lesson(FIRST, 2, ''), lesson(sat, 0, 'Match')]).warnings).toEqual(['1 event has no title and was not used.', '1 event falls on a weekend and was not used.']);
    expect(infer([...lessons, lesson(FIRST, 2, ''), lesson(nth(1, 0), 2, ''), lesson(sat, 0, 'Match'), lesson(sun, 0, 'Match'), allDay(sat, 'Fair'), lesson(sat, 0, '')]).warnings)
      .toEqual(['3 events have no title and were not used.', '2 events fall on a weekend and were not used.']);
    expect(infer([allDay(FIRST, 'Term starts')]).errors).toEqual(['No timed lessons found. A school timetable calendar has events with start and end times.']);
  });

  it('asks for at least four weeks, and names the span it had', () => {
    expect(infer(everyWeek(1)).errors).toEqual(['The calendar has lessons in only 1 week (2026-09-07 to 2026-09-11), not enough to see the timetable repeat. Export at least four weeks, ideally a whole term.']);
    let n = 0;
    const noise = weeks => infer(everyWeek(weeks, { subject: () => `Talk ${n++}` })).errors[0];
    expect(noise(3)).toMatch(/^The calendar has lessons in only 3 weeks/);
    expect(noise(4)).toBe('No repeating weekly or rotating cycle matches these lessons (2026-09-07 to 2026-10-02); the closest explains 0% of them. Lessons may change too often to import, or the calendar mixes in other events.');
  });

  it('gives a reason when there is no cycle to build', () => {
    const none = { shape: 'ics', cycle_kind: null, cycle_length: 0, periods: [], lessons: [], errorCount: 1, warnings: [] };
    expect(candidateForFit({ errors: [], fits: [], warnings: [] }, [])).toEqual({ ...none, errors: ['Choose a cycle.'] });
    expect(candidateForFit({ errors: ['No.'], fits: [{}], warnings: [] }, [])).toEqual({ ...none, errors: ['No.'] });
  });
});

describe('the lessons kept', () => {
  it('take the usual room and teacher, and list the others', () => {
    const lessons = everyWeek(6).map(o => (o.subject === 'Mon 1' ? { ...o, room: o.date < nth(0, 2) ? 'S9' : 'S1', teacher: o.date === FIRST ? '' : 'Mr A', notes: o.date === FIRST ? 'x' : 'y' } : o));
    const c = build(lessons);
    expect(c.lessons[0]).toMatchObject({ subject: 'Mon 1', room: 'S1', teacher: 'Mr A', notes: 'y' });
    expect(c.ics.variations).toEqual({ count: 1, lessons: 0, items: ['Mon 08:30–09:20: Mon 1 room varies (S1 ×4, S9 ×2).'] });
  });

  it('drop a school’s name only when every place ends with it', () => {
    const rooms = (...names) => { let i = 0; return build(everyWeek(4).map(o => ({ ...o, room: names[Math.floor(i++ / 2) % 5] ?? '' }))).lessons.map(l => l.room).slice(0, 4); };
    expect(rooms('204, Lincoln High School', 'Gym, Lincoln High School', '1, Lincoln High School', '2, Lincoln High School', '3, Lincoln High School')).toEqual(['204', '204', 'Gym', 'Gym']);
    expect(rooms('204, Lincoln High School', 'Gym', '1, Lincoln High School', '2, Lincoln High School', '3, Lincoln High School').slice(0, 1)).toEqual(['204, Lincoln High School']);
    expect(rooms('204, North Block', 'Gym, North Block', '1, North Block', '2, North Block', '3, North Block').slice(0, 1)).toEqual(['204, North Block']);
  });

  it('leave out an event on under a quarter of its days, unless it began partway', () => {
    const extra = weeks => build([...everyWeek(12), ...weeks.map(w => lesson(nth(0, w), 2, 'Club'))]);
    const kept = c => on(c, 0).includes('10:30 Club');
    // Two of twelve Mondays, with others after the first.
    const rare = extra([2, 7]);
    expect(kept(rare)).toBe(false);
    expect(rare.ics.unmatched.items).toEqual([`${nth(0, 2)} 10:30–11:20 Club`, `${nth(0, 7)} 10:30–11:20 Club`]);
    expect(kept(extra([1, 6, 11]))).toBe(true);
    expect(kept(extra([10, 11]))).toBe(true);
  });

  it('leave out a subject that stopped three weeks before the end', () => {
    const until = weeks => build([...everyWeek(12), ...Array.from({ length: weeks }, (_, w) => lesson(nth(2, w), 2, 'Latin'))]);
    const gone = until(8);
    expect(on(gone, 2)).toEqual(['08:30 Wed 1', '09:25 Wed 2']);
    expect(gone.ics.subjectChanges).toEqual({ count: 1, items: [`Wed 10:30–11:20: Latin is not in the calendar after ${nth(2, 7)} (4 later days without it), so it is left out.`] });
    expect(on(until(10), 2)).toContain('10:30 Latin');
    expect(until(10).ics.subjectChanges.count).toBe(0);
  });

  it('keep lessons that all stop together at the end, as in exams', () => {
    const c = build([...everyWeek(12), ...[0, 1, 2].flatMap(wd => Array.from({ length: 8 }, (_, w) => lesson(nth(wd, w), 2, `Extra ${wd}`)))]);
    expect([0, 1, 2].map(slot => on(c, slot).at(-1))).toEqual(['10:30 Extra 0', '10:30 Extra 1', '10:30 Extra 2']);
    expect(c.warnings).toContain(`3 lessons are missing from about ${nth(1, 7)} to the end of the calendar, as in exams or a trip, so they are kept. If the student has stopped them, clear them after importing.`);
    const two = build([...everyWeek(12), ...[0, 1].flatMap(wd => Array.from({ length: 8 }, (_, w) => lesson(nth(wd, w), 2, `Extra ${wd}`)))]);
    expect(two.ics.subjectChanges.count).toBe(2);
    expect(on(two, 0)).not.toContain('10:30 Extra 0');
  });

  it('use the newer subject after a clean change, and say when it changed', () => {
    const c = build(everyWeek(8, { subject: (d, p) => (weekday(d) === 3 && p === 0 ? (d < nth(0, 4) ? 'Art' : 'Music') : `${DAYS[weekday(d)]} ${p + 1}`) }));
    expect(on(c, 3)[0]).toBe('08:30 Music');
    expect(c.ics.subjectChanges.items).toEqual([`Thu 08:30–09:20: Art until ${nth(3, 3)}, then Music from ${nth(3, 4)}; Music is used.`]);
    expect(c.ics.variations.lessons).toBe(4);
  });

  it('name two subjects seen equally often', () => {
    const c = build(everyWeek(8, { subject: (d, p) => (weekday(d) === 3 && p === 0 ? ['Art', 'Music', 'Music', 'Art', 'Music', 'Art', 'Art', 'Music'][Math.floor((Date.parse(d) - Date.parse(FIRST)) / 604_800_000)] : `${DAYS[weekday(d)]} ${p + 1}`) }));
    expect(on(c, 3)[0]).toBe('08:30 Art');
    expect(c.ics.variations.items).toEqual(['Thu 08:30–09:20: Art and Music are seen equally often; Art is used.']);
  });

  it('leave out a day at other bell times, and count such days', () => {
    const early = d => [['08:30', '08:55'], ['09:00', '09:25']].map((b, i) => lesson(d, b, `${DAYS[weekday(d)]} ${i + 1}`));
    const shortDays = (...dates) => build([...everyWeek(8, { closed: dates }), ...dates.flatMap(early), ...dates.flatMap(early).map(o => ({ ...o, date: addDays(o.date, 7), end_date: addDays(o.date, 7) }))]);
    expect(shortDays(nth(4, 1)).warnings.filter(w => w.includes('other bell times'))).toEqual(["Lessons at other bell times on 2 days (such as an early dismissal) do not fit that day's usual bell times and are left out."]);
    expect(on(shortDays(nth(4, 1)), 4)).toEqual(['08:30 Fri 1', '09:25 Fri 2']);
  });
});

describe('lessons seen once', () => {
  // Week A/B told apart by one Monday lesson, with one date of a week B day.
  const fortnight = more => schoolDays(5).flatMap(d => {
    const week = Math.floor((Date.parse(d) - Date.parse(FIRST)) / 604_800_000) % 2;
    return [0, 1].map(p => lesson(d, p, `${week ? 'B' : 'A'} ${DAYS[weekday(d)]} ${p + 1}`));
  }).filter(o => !(o.date === nth(4, 3))).concat(more ?? []);

  it('fill a school day the calendar has only one date of, ticked', () => {
    const c = build(fortnight());
    expect(c.cycle_length).toBe(2);
    expect(on(c, 11)).toEqual(['08:30 B Fri 1', '09:25 B Fri 2']);
    expect(c.ics.seenOnce).toMatchObject([{ kind: 'day', ticked: true, text: `Week B · Fri: in the calendar only on ${nth(4, 1)}, so its 2 lessons are taken from that day.`, lessons: [{ slot: 11, period_key: '08:30-09:20', subject: 'B Fri 1' }, { slot: 11, period_key: '09:25-10:15', subject: 'B Fri 2' }] }]);
    expect(c.ics.unmatched.count).toBe(0);
  });

  it('on a day’s last date may have just started: listed, not ticked', () => {
    const lessons = [...everyWeek(6), ...[1, 2].flatMap(wd => [0, 1, 2, 3, 4, 5].map(w => lesson(nth(wd, w), 2, 'Games')))];
    const last = build([...lessons, lesson(nth(0, 5), 2, 'Chess')]);
    expect(last.ics.seenOnce).toMatchObject([{ kind: 'lesson', ticked: false, text: `Mon 10:30–11:20: Chess is in the calendar only on ${nth(0, 5)}, the last Mon. It may have just started; tick it to add it.`, lessons: [{ slot: 0, period_key: '10:30-11:20', subject: 'Chess' }] }]);
    expect(on(last, 0)).toEqual(['08:30 Mon 1', '09:25 Mon 2']);
    const earlier = build([...lessons, lesson(nth(0, 4), 2, 'Chess')]);
    expect(earlier.ics.seenOnce).toEqual([]);
    expect(earlier.ics.unmatched).toEqual({ count: 1, items: [`${nth(0, 4)} 10:30–11:20 Chess`] });
  });
});

describe('days without lessons', () => {
  it('are named, unless a weekly timetable simply has none that day', () => {
    const noFridays = build(everyWeek(8, { subject: (d, p) => (weekday(d) === 4 ? '' : `${DAYS[weekday(d)]} ${p + 1}`) }));
    expect(noFridays.warnings.filter(w => w.includes('no lessons'))).toEqual([]);
    const oneFriday = build([...everyWeek(8, { subject: (d, p) => (weekday(d) === 4 ? '' : `${DAYS[weekday(d)]} ${p + 1}`) }), lesson(nth(4, 3), 0, 'Trip')]);
    expect(oneFriday.warnings).toEqual([`This day has no lessons: Fri (in the calendar on ${nth(4, 3)}). A day seen only once or twice cannot show which events repeat, so its events are listed as left out. Add its lessons after importing, or import a longer calendar.`]);
  });

  it('inside the calendar are offered as days off, ticked when it names them', () => {
    const [wed, thu, fri] = [2, 3, 4].map(wd => nth(wd, 2));
    const lessons = [...everyWeek(8, { closed: [wed, thu, nth(1, 5)] }), allDay(wed, 'Week A'), allDay(thu, 'Inset days', fri)];
    const inference = infer(lessons);
    const rows = kind => suggestedHolidays(inference, lessons, { kind }).map(h => [h.start_date, h.end_date, h.days, h.label, h.ticked]);
    expect(rows('weekly')).toEqual([[wed, thu, 2, 'Inset days', true], [nth(1, 5), nth(1, 5), 1, 'No lessons', false]]);
    expect(rows('day_rotation').map(r => r[4])).toEqual([true, true]);
    expect(suggestedHolidays(inference, lessons, { counted: new Set([wed]) }).map(h => [h.start_date, h.end_date, h.counted, h.ticked])).toEqual([[wed, wed, true, false], [thu, thu, false, true], [nth(1, 5), nth(1, 5), false, true]]);
    expect(suggestedHolidays({ data: null }, lessons)).toEqual([]);
    const long = suggestedHolidays(inference, [allDay(wed, 'x'.repeat(90))], { kind: 'weekly' })[0].label;
    expect(long).toBe('x'.repeat(80));
  });

  it('never include a weekend or a day outside the calendar', () => {
    const lessons = everyWeek(4, { closed: [nth(4, 1), nth(0, 2)] });
    expect(suggestedHolidays(infer(lessons), lessons, { kind: 'weekly' }).map(h => [h.start_date, h.end_date, h.days])).toEqual([[nth(4, 1), nth(0, 2), 2]]);
  });

  it('that fall on one weekday most weeks are a pattern', () => {
    const missing = weeks => { const closed = weeks.map(w => nth(2, w)), lessons = everyWeek(10, { closed }); return suggestedHolidays(infer(lessons), lessons, { kind: 'weekly' }).length; };
    expect(missing([0, 1, 2, 3, 4, 5, 6, 7])).toBe(0);
    expect(missing([0, 1, 2, 3, 4, 5, 6])).toBe(7);
  });
});

describe('the suggested term', () => {
  it('runs from the first lesson to the last, over a year at most', () => {
    expect(build(everyWeek(6)).ics.term).toEqual({ start: FIRST, end: nth(4, 5) });
    const c = build(everyWeek(60));
    expect(c.ics.term).toEqual({ start: addDays(nth(4, 59), -365), end: nth(4, 59) });
    expect(c.ics.phase.date >= c.ics.term.start).toBe(true);
    expect(c.ics.coverage).toEqual({ first: FIRST, last: nth(4, 59), days: 300, lessons: 600 });
  });

  it('starts where most of the timetable changed', () => {
    const c = build(everyWeek(16, { subject: (d, p) => `${d < nth(0, 8) ? 'Old' : 'New'} ${DAYS[weekday(d)]} ${p + 1}` }));
    expect(on(c, 0)).toEqual(['08:30 New Mon 1', '09:25 New Mon 2']);
    expect(c.ics.term.start).toBe(nth(0, 8));
    expect(c.warnings).toEqual([`The timetable changed on ${nth(0, 8)}: lessons before then follow a different timetable, so only lessons from ${nth(0, 8)} are used.`]);
  });
});

// With few weeks on each side the closest cycle is a long one with few changes, so the weeks are split at a Monday.
describe('a timetable that changes completely within a few months', () => {
  const split = (before, after, { offset = 0, subject = (d, p, old) => `${old ? 'Old' : 'New'} ${DAYS[weekday(d)]} ${p + 1}` } = {}) => {
    const cut = nth(offset, before);
    return infer(everyWeek(before + after, { subject: (d, p) => subject(d, p, d < cut) }));
  };
  it('is read from the change on', () => {
    for (const [before, after] of [[6, 6], [5, 5], [4, 4], [6, 4], [4, 9]]) {
      const r = split(before, after), at = nth(0, before);
      expect([r.errors, r.changedFrom, r.fits[0]?.cycle_kind, r.fits[0]?.cycle_length], `${before} + ${after}`).toEqual([[], at, 'weekly', 1]);
      expect(r.warnings).toEqual([`The timetable changed on ${at}: lessons before then follow a different timetable, so only lessons from ${at} are used.`]);
    }
    const lessons = everyWeek(12, { subject: (d, p) => `${d < nth(0, 6) ? 'Old' : 'New'} ${DAYS[weekday(d)]} ${p + 1}` });
    expect(on(build(lessons), 0)).toEqual(['08:30 New Mon 1', '09:25 New Mon 2']);
  });
  it('is read when the same subjects are all moved to other days', () => {
    const r = split(6, 6, { subject: (d, p, old) => `${DAYS[(weekday(d) + (old ? 0 : 2)) % 5]} ${p + 1}` });
    expect([r.errors, r.changedFrom]).toEqual([[], nth(0, 6)]);
  });
  it('is refused with under four weeks after the change, or when no weeks agree', () => {
    expect(split(6, 3).errors[0]).toMatch(/^No repeating weekly or rotating cycle/);
    let n = 0;
    const jumbled = infer(everyWeek(12, { subject: () => `S${(n = (n * 48271 + 11) % 2147483647) % 23}` }));
    expect([jumbled.fits.length, jumbled.changedFrom]).toEqual([0, undefined]);
  });
});

describe('checkObservedDays', () => {
  const t = more => ({ id: 't', name: 'T', cycle_kind: 'weekly', cycle_length: 1, start_date: FIRST, end_date: nth(4, 0), anchor_date: FIRST, override_consumes_cycle_day: 0, ...more });
  const candidate = { periods: BELLS.map(b => ({ key: b.join('-'), start_time: b[0], end_time: b[1] })), lessons: [0, 1].map(p => ({ slot: 0, period_key: BELLS[p].join('-'), subject: 'Maths' })) };
  const shown = (...observed) => { const r = checkObservedDays(t(), [], [], { candidate, observed }); return [r.lessons, r.matching]; };

  it('names the dates shown on another day, inside the term only', () => {
    const at = (date, slot) => ({ date, slot });
    expect(checkObservedDays(t(), [], [at(addDays(FIRST, -1), 3), at(FIRST, 0), at(nth(1, 0), 4), at(nth(4, 0), 4), at(nth(0, 1), 3)])).toEqual({ checked: 3, mismatched: [nth(1, 0)] });
    expect(checkObservedDays(t(), [{ kind: 'no_school', start_date: FIRST, end_date: FIRST }], [at(FIRST, 0)])).toEqual({ checked: 1, mismatched: [FIRST] });
  });

  it('counts a lesson as shown only when its whole time has its subject', () => {
    expect(shown(lesson(FIRST, 0, ' MATHS '))).toEqual([1, 1]);
    expect(shown(lesson(FIRST, ['08:30', '10:15'], 'Maths'))).toEqual([1, 1]);
    expect(shown(lesson(FIRST, 0, 'Art'), lesson(FIRST, 2, 'Maths'), lesson(FIRST, ['08:30', '11:20'], 'Maths'), lesson(FIRST, ['08:30', '09:00'], 'Maths'), lesson(FIRST, ['08:00', '09:20'], 'Maths'))).toEqual([5, 0]);
    expect(shown(lesson(nth(1, 0), 0, 'Maths'), lesson(nth(0, 1), 0, 'Maths'), lesson(addDays(FIRST, -7), 0, 'Maths'))).toEqual([1, 0]);
  });
});
