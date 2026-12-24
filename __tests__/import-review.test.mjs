// The import review form: which lessons, days off and dates the saved draft gets.
import { beforeEach, describe, expect, it } from 'vitest';
import { chosenCandidate, comparisonIsReady, draftFromReview, followedDate, keptOutsideNote } from '../src/import.js';

// 14 September 2026 is a Monday.
const off = (start_date, end_date = start_date, more = {}) => ({ id: `${start_date}`, timetable_id: 'old', kind: 'no_school', start_date, end_date, override_slot: null, label: 'Break', created_by: 'dad', ...more });
let n;
const newId = () => `id${++n}`;
beforeEach(() => { n = 0; });

describe('chosenCandidate', () => {
  const l = (slot, period_key) => ({ slot, period_key });
  const review = () => ({ candidate: { name: 'c', lessons: [l(0, '08:00'), l(2, '09:00'), l(2, '08:00')], ics: { seenOnce: [
    { ticked: true, lessons: [l(2, '09:00'), l(2, '08:00')] }, { ticked: false, lessons: [l(1, '10:00'), l(0, '09:00')] }] } } });

  it('drops an unticked day and adds a ticked one, in day and time order', () => {
    const lessons = v => chosenCandidate(review(), v).lessons;
    expect(lessons({ 'once:0': 'on', 'once:1': 'on' })).toEqual([l(0, '08:00'), l(0, '09:00'), l(1, '10:00'), l(2, '08:00'), l(2, '09:00')]);
    expect(lessons({ 'once:0': 'on' })).toEqual([l(0, '08:00'), l(2, '08:00'), l(2, '09:00')]);
    expect(lessons({})).toEqual([l(0, '08:00')]);
    expect(chosenCandidate(review(), {}).name).toBe('c');
  });

  it('is the candidate itself when nothing was seen only once', () => {
    for (const ics of [undefined, {}, { seenOnce: [] }]) { const r = { candidate: { lessons: [l(1, 'b'), l(0, 'a')], ics } }; expect(chosenCandidate(r, {})).toBe(r.candidate); }
  });
});

describe('comparisonIsReady', () => {
  it('holds only while the timetable compared is still the student’s active one, unchanged', () => {
    const ready = { student: 'kid', state: 'ready', timetable: { id: 't', revision: 2 } };
    const is = (compare, active) => comparisonIsReady({ student: 'kid', compare }, active);
    expect(is(ready, { id: 't', revision: 2 })).toBe(true);
    for (const active of [undefined, { id: 't', revision: 3 }, { id: 'u', revision: 2 }]) expect(is(ready, active)).toBe(false);
    expect(is({ student: 'kid', state: 'none' }, undefined)).toBe(true);
    expect(is({ student: 'kid', state: 'none' }, { id: 't' })).toBe(false);
    expect(is({ ...ready, state: 'loading' }, { id: 't', revision: 2 })).toBe(false);
    expect(is({ ...ready, student: 'other' }, { id: 't', revision: 2 })).toBe(false);
    expect(is({ student: 'other', state: 'none' }, undefined)).toBe(false);
    expect(is(undefined, undefined)).toBe(false);
  });
});

describe('keptOutsideNote', () => {
  it('counts the kept days off a new term leaves out', () => {
    const base = { exceptions: [off('2026-09-01'), off('2026-09-16'), off('2026-12-25')] };
    expect(keptOutsideNote(base, '2026-09-14', '2026-10-09')).toBe(' (2 outside the new term are left out)');
    expect(keptOutsideNote(base, '2026-09-14', '2026-12-31')).toBe(' (1 outside the new term is left out)');
    expect(keptOutsideNote(base, '2026-09-01', '2026-12-31')).toBe('');
    expect(keptOutsideNote(base, '2026-09-16', '2026-09-16')).toBe(' (2 outside the new term are left out)');
    for (const [start, end] of [['', '2026-10-09'], ['2026-09-14', ''], ['2026-10-09', '2026-09-14']]) expect(keptOutsideNote(base, start, end)).toBe('');
  });
});

describe('followedDate', () => {
  let r;
  beforeEach(() => {
    r = { student: 'kid', values: {}, candidate: { cycle_kind: 'weekly', ics: { term: { start: '2026-09-14', end: '2026-09-25' }, phase: { date: '2026-09-14', phase: 1 },
      assignments: [{ date: '2026-09-14', slot: 0 }, { date: '2026-09-15', slot: 1 }, { date: '2026-09-22', slot: 8 }, { date: '2026-09-25', slot: 11 }] } } };
  });

  it('stays while the first school day is unchanged, and moves with the term', () => {
    expect(followedDate(r, {})).toBeNull();
    expect(followedDate(r, { start_date: '2026-09-15' })).toEqual({ phase_date: '2026-09-15', phase: '1' });
    expect(followedDate(r, { start_date: '2026-09-16' })).toEqual({ phase_date: '2026-09-22', phase: '2' });
    expect(followedDate(r, { start_date: '2026-09-25', end_date: '2026-09-25' })).toEqual({ phase_date: '2026-09-25', phase: '2' });
    expect(followedDate(r, { start_date: '2026-09-26', end_date: '2026-10-09' })).toBeNull();
    for (const v of [{ start_date: '' }, { end_date: '' }]) expect(followedDate(r, v)).toBeNull();
    r.values = { start_date: '2026-09-15', end_date: '2026-09-25', phase_date: '2026-09-15', phase: '2' };
    expect(followedDate(r, {})).toEqual({ phase_date: '2026-09-15', phase: '1' });
  });

  it('is the day number in a rotation, and the last day when labels repeat', () => {
    r.candidate.cycle_kind = 'day_rotation';
    r.candidate.ics.phase.latest = true;
    expect(followedDate(r, {})).toEqual({ phase_date: '2026-09-25', phase: '12' });
    r.candidate.ics.labelMismatches = ['2026-09-25'];
    expect(followedDate(r, {})).toEqual({ phase_date: '2026-09-22', phase: '9' });
  });

  it('passes over days a kept holiday covers, unless they are not being kept', () => {
    r.compare = { state: 'ready', student: 'kid', exceptions: [off('2026-09-10', '2026-09-14'), off('2026-09-22')] };
    expect(followedDate(r, {})).toEqual({ phase_date: '2026-09-15', phase: '1' });
    expect(followedDate({ ...r, values: { keep_exceptions: 'off' } }, {})).toBeNull();
    expect(followedDate({ ...r, compare: { ...r.compare, student: 'other' } }, {})).toBeNull();
    expect(followedDate({ ...r, compare: { ...r.compare, state: 'loading' } }, {})).toBeNull();
  });

  it('leaves a date the member set alone, and does nothing without a calendar or a term', () => {
    expect(followedDate({ ...r, phaseEdited: true }, { start_date: '2026-09-15' })).toBeNull();
    expect(followedDate({ values: {}, candidate: {} }, { start_date: '2026-09-15' })).toBeNull();
    r.candidate.ics.term = undefined;
    expect(followedDate(r, {})).toBeNull();
    r.candidate.ics.phase = undefined;
    expect(followedDate(r, { start_date: '2026-09-14', end_date: '2026-09-25' })).toEqual({ phase_date: '2026-09-14', phase: '1' });
  });
});

describe('draftFromReview', () => {
  let r;
  beforeEach(() => { r = { student: 'kid', source_kind: 'ics', digest: 'abc', candidate: { cycle_kind: 'weekly', cycle_length: 2, ics: { holidays: [] } } }; });
  const form = v => ({ name: ' Autumn ', start_date: '2026-09-14', end_date: '2026-10-09', phase_date: '2026-09-16', phase: '2', ...v });
  const draft = v => draftFromReview(r, form(v), { member_id: 'kid', candidate: r.candidate, actor: 'mum', now: () => 'NOW', newId });
  const kept = more => { r.compare = { state: 'ready', student: 'kid', timetable: { id: 'old' }, exceptions: [], ...more }; };

  it('is a private draft of the student’s, on the week the member named', () => {
    expect(draft()).toEqual({ current: null, kept: [], closed: [], exceptions: [], t: {
      id: 'id1', member_id: 'kid', name: 'Autumn', cycle_kind: 'weekly', cycle_length: 2, anchor_date: '2026-09-07', start_date: '2026-09-14', end_date: '2026-10-09',
      override_consumes_cycle_day: 0, status: 'draft', revision: 0, export_mode: 'off', created_by: 'mum', created_at: 'NOW', updated_at: 'NOW', source_kind: 'ics', source_digest: 'abc' } });
    expect(draft({ consumes: 'on' }).t.override_consumes_cycle_day).toBe(1);
    expect(draft({ name: undefined }).t.name).toBe('');
    delete r.candidate.ics;
    expect(draft().closed).toEqual([]);
  });

  it('needs three whole dates, the known one inside the term', () => {
    for (const k of ['start_date', 'end_date', 'phase_date']) {
      for (const empty of ['', undefined]) expect(() => draft({ [k]: empty })).toThrow('Fill in the term dates and a known school date.');
      for (const year of ['0202-09-14', '1999-12-31', '2100-01-01']) expect(() => draft({ [k]: year })).toThrow('Use dates between 2000 and 2099.');
    }
    expect(draft({ start_date: '2000-01-01', end_date: '2000-02-01', phase_date: '2000-01-03', phase: '1' }).t.anchor_date).toBe('2000-01-03');
    expect(draft({ start_date: '2099-12-01', end_date: '2099-12-31', phase_date: '2099-12-31', phase: '1' }).t.anchor_date).toBe('2099-12-28');
    for (const phase_date of ['2026-09-11', '2026-10-12']) expect(() => draft({ phase_date })).toThrow('Choose a known school date inside the term.');
    for (const phase_date of ['2026-09-14', '2026-10-09']) expect(draft({ phase_date }).t.start_date).toBe('2026-09-14');
    expect(() => draft({ end_date: '2026-09-14', phase_date: '2026-09-15' })).toThrow('Choose a known school date inside the term.');
  });

  it('refuses a term far too long before working anything out from it', () => {
    expect(draft({ end_date: '2027-10-19' }).t.end_date).toBe('2027-10-19');
    expect(() => draft({ end_date: '2027-10-20' })).toThrow('A term must span 1–366 days.');
  });

  it('keeps the replaced timetable’s days off as its own rows, when ticked', () => {
    kept({ exceptions: [off('2026-09-01', '2026-09-15'), off('2026-12-25')] });
    const own = { ...off('2026-09-14', '2026-09-15'), id: 'id2', timetable_id: 'id1', created_by: 'mum' };
    expect(draft({ keep_exceptions: 'on' })).toMatchObject({ kept: [own], closed: [], exceptions: [own], current: { timetable: { id: 'old' } } });
    expect(draft()).toMatchObject({ kept: [], exceptions: [], current: { timetable: { id: 'old' } } });
    for (const more of [{ student: 'other' }, { state: 'loading' }]) { kept({ exceptions: [off('2026-09-15')], ...more }); expect(draft({ keep_exceptions: 'on' })).toMatchObject({ kept: [], current: null }); }
  });

  it('adds the ticked days off inside the term, around the days already kept', () => {
    r.candidate.ics.holidays = [
      { label: 'Half term', start_date: '2026-09-21', end_date: '2026-09-25' }, { label: 'Not ticked', start_date: '2026-09-28', end_date: '2026-09-28' },
      { label: 'Early', start_date: '2026-09-01', end_date: '2026-09-15' }, { label: 'Late', start_date: '2026-10-08', end_date: '2026-10-20' },
      { label: 'Fridays', dates: ['2026-09-11', '2026-09-14', '2026-10-09', '2026-10-16'] }];
    kept({ exceptions: [off('2026-09-23')] });
    const { closed, exceptions } = draft({ keep_exceptions: 'on', 'holiday:0': 'on', 'holiday:2': 'on', 'holiday:3': 'on', 'holiday:4': 'on' });
    expect(closed.map(e => [e.start_date, e.end_date, e.label])).toEqual([
      ['2026-09-21', '2026-09-22', 'Half term'], ['2026-09-24', '2026-09-25', 'Half term'], ['2026-09-14', '2026-09-15', 'Early'], ['2026-10-08', '2026-10-09', 'Late'],
      ['2026-09-14', '2026-09-14', 'Fridays'], ['2026-10-09', '2026-10-09', 'Fridays']]);
    for (const e of closed) expect(e).toMatchObject({ kind: 'no_school', override_slot: null, timetable_id: 'id1', created_by: 'mum' });
    expect(new Set(exceptions.map(e => e.id)).size).toBe(7);
  });

  it('counts a rotation’s day number past the days off', () => {
    r.candidate = { cycle_kind: 'day_rotation', cycle_length: 6, ics: { holidays: [{ label: 'Inset', start_date: '2026-09-15', end_date: '2026-09-15' }] } };
    expect(draft({ phase_date: '2026-09-17', phase: '3' }).t.anchor_date).toBe('2026-09-15');
    expect(draft({ phase_date: '2026-09-17', phase: '3', 'holiday:0': 'on' }).t.anchor_date).toBe('2026-09-14');
    expect(() => draft({ phase_date: '2026-09-15', 'holiday:0': 'on' })).toThrow('2026-09-15 is a day off. Choose an ordinary school day.');
  });
});
