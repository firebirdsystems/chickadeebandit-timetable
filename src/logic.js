// An error whose message this app wrote for the reader. The page shows only
// these as they are; any other failure (the hub's error text included) reads
// as one fixed line.
export function userError(message) { return Object.assign(new Error(message), { forUser: true }); }
export function failText(e, line = 'Couldn’t save — try again.') { return e?.forUser ? e.message : line; }
export const MAX_TERM_DAYS = 366;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86_400_000;

export function dayNumber(value) {
  if (!DATE_RE.test(value ?? '')) throw userError('Use a YYYY-MM-DD date.');
  const [year, month, day] = value.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day);
  if (new Date(ms).toISOString().slice(0, 10) !== value) throw userError('Invalid calendar date.');
  return Math.round(ms / DAY_MS);
}
export function dateFromDay(number) { return new Date(number * DAY_MS).toISOString().slice(0, 10); }
export function daysBetween(a, b) { return dayNumber(b) - dayNumber(a); }
export function addDays(date, count) { return dateFromDay(dayNumber(date) + count); }
export function weekday(date) { return (dayNumber(date) + 3) % 7; } // Mon=0
export function mondayOf(date) { return addDays(date, -weekday(date)); }
export function mod(value, length) { return ((value % length) + length) % length; }
export function validTime(value) { return TIME_RE.test(value ?? ''); }

// Rotation phases count only days that advance the cycle, so pass the exceptions the timetable will have.
export function anchorFromPhase(date, kind, length, phase, exceptions = [], consumes = 0) {
  if (!Number.isInteger(phase) || phase < 0 || phase >= length) throw userError('Choose a valid cycle phase.');
  if (weekday(date) > 4) throw userError('Choose a school day.');
  if (kind === 'weekly') return addDays(mondayOf(date), -7 * phase);
  if (kind !== 'day_rotation') throw userError('Unknown cycle type.');
  const e = exceptionAt(date, exceptions);
  if (e) throw userError(`${date} is ${e.kind === 'no_school' ? 'a day off' : 'an overridden day'}. Choose an ordinary school day.`);
  // The chosen school date is phase N; count backwards N cycle-advancing days to Day 1.
  const t = { override_consumes_cycle_day: consumes };
  let anchor = date;
  for (let i = 0; i < phase; i++) {
    do { anchor = addDays(anchor, -1); } while (!advances(anchor, t, exceptions));
  }
  return anchor;
}

/** Exceptions that fit a term: holidays clipped to it, day overrides inside it; the rest are dropped. */
export function clipExceptions(exceptions, start, end) {
  return exceptions
    .map(e => (e.kind === 'no_school' ? { ...e, start_date: e.start_date < start ? start : e.start_date, end_date: e.end_date > end ? end : e.end_date } : e))
    .filter(e => e.start_date <= e.end_date && e.start_date >= start && e.end_date <= end);
}

export function validateTimetable(t, exceptions = []) {
  if (!['weekly', 'day_rotation'].includes(t.cycle_kind)) throw userError('Choose a cycle type.');
  const min = t.cycle_kind === 'weekly' ? 1 : 2;
  const max = t.cycle_kind === 'weekly' ? 4 : 10;
  if (!Number.isInteger(Number(t.cycle_length)) || t.cycle_length < min || t.cycle_length > max) throw userError('Invalid cycle length.');
  const length = daysBetween(t.start_date, t.end_date) + 1;
  if (length < 1 || length > MAX_TERM_DAYS) throw userError('A term must span 1–366 days.');
  dayNumber(t.anchor_date);
  if (t.cycle_kind === 'weekly' && weekday(t.anchor_date) !== 0) throw userError('Week anchor must be Monday.');
  if (t.cycle_kind === 'day_rotation' && weekday(t.anchor_date) > 4) throw userError('Day 1 anchor must be a school day.');
  if (!String(t.name ?? '').trim()) throw userError('Give the timetable a name.');
  for (const e of exceptions) {
    if (!['no_school', 'day_override'].includes(e.kind)) throw userError('Unknown exception type.');
    if (daysBetween(t.start_date, e.start_date) < 0 || daysBetween(e.end_date, t.end_date) < 0 || daysBetween(e.start_date, e.end_date) < 0) throw userError('Exception dates must be inside the term.');
    if (e.kind === 'day_override') {
      if (e.start_date !== e.end_date || weekday(e.start_date) > 4) throw userError('Override a single school day.');
      const maxSlot = t.cycle_kind === 'weekly' ? t.cycle_length * 7 : t.cycle_length;
      if (!Number.isInteger(e.override_slot) || e.override_slot < 0 || e.override_slot >= maxSlot || (t.cycle_kind === 'weekly' && e.override_slot % 7 > 4)) throw userError('Invalid override slot.');
    }
  }
  for (let i = 0; i < exceptions.length; i++) for (let j = i + 1; j < exceptions.length; j++) {
    const a = exceptions[i], b = exceptions[j];
    if (a.start_date <= b.end_date && b.start_date <= a.end_date && (a.kind === 'day_override' || b.kind === 'day_override')) throw userError('Exceptions conflict on a school date.');
  }
  return length;
}

function exceptionAt(date, exceptions) { return exceptions.find(e => e.start_date <= date && date <= e.end_date); }
function advances(date, t, exceptions) {
  if (weekday(date) > 4) return false;
  const e = exceptionAt(date, exceptions);
  if (e?.kind === 'no_school') return false;
  if (e?.kind === 'day_override' && !t.override_consumes_cycle_day) return false;
  return true;
}
export function rotationIndex(date, t, exceptions) {
  const start = dayNumber(t.anchor_date), target = dayNumber(date);
  let count = 0;
  if (target >= start) for (let n = start; n < target; n++) count += advances(dateFromDay(n), t, exceptions) ? 1 : 0;
  else for (let n = target; n < start; n++) count -= advances(dateFromDay(n), t, exceptions) ? 1 : 0;
  return mod(count, t.cycle_length);
}
export function slotForDate(date, t, exceptions = []) {
  if (weekday(date) > 4) return null;
  const e = exceptionAt(date, exceptions);
  if (e?.kind === 'no_school') return null;
  if (e?.kind === 'day_override') return e.override_slot;
  if (t.cycle_kind === 'day_rotation') return rotationIndex(date, t, exceptions);
  const weeks = Math.floor(daysBetween(t.anchor_date, date) / 7);
  return mod(weeks, t.cycle_length) * 7 + weekday(date);
}
export function projectSchoolDays(t, exceptions = []) {
  const length = validateTimetable(t, exceptions);
  const rows = [];
  for (let i = 0; i < length; i++) {
    const day_date = addDays(t.start_date, i), slot = slotForDate(day_date, t, exceptions);
    if (slot !== null) rows.push({ id: `${t.id}:${day_date}`, timetable_id: t.id, day_date, slot, label: exceptionAt(day_date, exceptions)?.label ?? '', materializer_version: 1 });
  }
  return rows;
}
export function validatePeriods(periods) {
  const ids = new Set(), orders = new Set();
  for (const p of periods) {
    if (ids.has(p.id) || orders.has(Number(p.sort_order))) throw userError('Periods need unique ids and order.');
    if (!validTime(p.start_time) || !validTime(p.end_time) || p.start_time >= p.end_time) throw userError('Enter a valid start and end time.');
    ids.add(p.id); orders.add(Number(p.sort_order));
  }
}
// Bell periods may overlap: some days run their own bell times (a late-start Wednesday). Two lessons on the same
// day may not. Checked for the lesson or period being saved (and for a whole import), never on load, so an older
// timetable that breaks the rule stays editable.
export function overlappingPeriod(period, others) {
  return others.find(o => o.id !== period.id && period.start_time < o.end_time && o.start_time < period.end_time) ?? null;
}
/** The lesson on the same day whose period overlaps `period` (other than `lesson` itself), or null. */
export function clashingLesson(lesson, period, lessons, periods) {
  const byId = new Map(periods.map(p => [p.id, p]));
  return lessons.find(o => o.slot === lesson.slot && byId.has(o.period_id) && overlappingPeriod(period, [byId.get(o.period_id)])) ?? null;
}
export function validateDayLessons(lessons, periods) {
  const byId = new Map(periods.map(p => [p.id, p]));
  for (const l of lessons) if (byId.has(l.period_id) && clashingLesson(l, byId.get(l.period_id), lessons, periods)) throw userError('Two lessons on the same day overlap.');
}
export function validateLessons(lessons, periods, t) {
  validatePeriods(periods);
  const ids = new Set(periods.map(p => p.id)), cells = new Set();
  const maxSlot = t.cycle_kind === 'weekly' ? t.cycle_length * 7 : t.cycle_length;
  for (const l of lessons) {
    if (!ids.has(l.period_id) || l.timetable_id !== t.id) throw userError('Lesson period belongs to another timetable.');
    if (!Number.isInteger(l.slot) || l.slot < 0 || l.slot >= maxSlot || (t.cycle_kind === 'weekly' && l.slot % 7 > 4)) throw userError('Lesson uses an invalid cycle slot.');
    const cell = `${l.slot}:${l.period_id}`;
    if (cells.has(cell) || !String(l.subject ?? '').trim()) throw userError('A period may have only one lesson per day.');
    cells.add(cell);
  }
}
export function columnSlots(t) {
  if (t.cycle_kind === 'day_rotation') return Array.from({length:t.cycle_length},(_,i)=>({slot:i,label:`Day ${i+1}`}));
  return Array.from({length:t.cycle_length},(_,week)=>Array.from({length:5},(_,day)=>({slot:week*7+day,label:`${t.cycle_length===1?'':`Week ${String.fromCharCode(65+week)} · `}${['Mon','Tue','Wed','Thu','Fri'][day]}`}))).flat();
}
/**
 * Whether to offer the Share button for a timetable. Adults only, as the hub mints only for adults, and only for an
 * ACTIVE timetable: the public page and calendar feed resolve only while `status` is active (manifest
 * shareable.timetable.visible_where), but the hub's mint does not check that, so a link made on a draft or an archived
 * timetable would be dead from the start.
 */
export function canShareTimetable(t, { enabled, adult }) { return !!enabled && !!adult && t?.status === 'active'; }
/**
 * The per-app search convention: the text a lesson is found by. Room and teacher count as well as the subject —
 * "which days is Mr Smith" and "when are we in Rm 12" are the questions a two-week or ten-day grid hides.
 * These columns are encrypted at rest; search runs over the decrypted rows the app already holds.
 */
export function searchableFields(lesson) {
  return [lesson.subject, lesson.room, lesson.teacher, lesson.notes];
}
/**
 * The ids of the lessons matching `query`, or null when there is no query (nothing is dimmed).
 * `match` is hub-sdk's searchMatch, passed in so this module stays importable without the hub.
 */
export function matchingLessonIds(lessons, query, match) {
  if (!String(query ?? '').trim()) return null;
  return new Set(lessons.filter(l => match(query, searchableFields(l))).map(l => l.id));
}

// ─── What the page saves ──────────────────────────────────────────────────
// The page passes in who is saving (`actor`), the time and an id maker, so all of this runs without a browser.
const TABLE_PREFIX = 'app_timetable__';

/** The calendar date `at` falls on in `timezone`. */
export function dateInZone(at, timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map(x => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Multi-row INSERTs, none with more than 100 bound values. */
export function insertRows(table, columns, rows, chunkSize = 20) {
  const size = Math.min(chunkSize, Math.floor(100 / columns.length)), statements = [];
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    statements.push({
      sql: `INSERT INTO ${TABLE_PREFIX}${table} (${columns.join(',')}) VALUES ${chunk.map(() => `(${columns.map(() => '?').join(',')})`).join(',')}`,
      params: chunk.flatMap(row => columns.map(c => (row[c] === undefined ? '' : row[c]))),
    });
  }
  return statements;
}

/** Rewrites the dated school days other apps and the calendar feed read. */
export function schoolDayStatements(t, exceptions, actor) {
  const rows = projectSchoolDays(t, exceptions).map(r => ({ ...r, created_by: actor }));
  return [
    { sql: `DELETE FROM ${TABLE_PREFIX}school_days WHERE timetable_id = ?`, params: [t.id] },
    ...insertRows('school_days', ['id', 'timetable_id', 'day_date', 'slot', 'created_by'], rows, 20),
  ];
}

/** Archives `previous` (if any) and makes `t` the active timetable, each at the revision it was read at. */
export function replaceActiveStatements(t, previous, exceptions, { now, actor }) {
  const setStatus = (status, row) => ({
    sql: `UPDATE ${TABLE_PREFIX}timetables SET status = '${status}', revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`,
    params: [now, row.id, row.revision], requireChanges: true,
  });
  return [...(previous ? [setStatus('archived', previous)] : []), setStatus('active', t), ...schoolDayStatements(t, exceptions, actor)];
}

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number), n = h * 60 + m + minutes;
  if (n >= 1440) throw userError('Bell schedule must fit within one day.');
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/** The evenly spaced bell periods a new timetable starts with, from the setup form's values. */
export function planStarterPeriods(v, { timetable_id, actor, newId }) {
  const count = Number(v.period_count), duration = Number(v.period_minutes), gap = Number(v.break_minutes);
  const within = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (!within(count, 0, 12) || !within(duration, 10, 120) || !within(gap, 0, 60)) throw userError('Use 0–12 bell periods, 10–120 lesson minutes and 0–60 break minutes.');
  const rows = Array.from({ length: count }, (_, i) => {
    const start_time = addMinutes(v.first_start, i * (duration + gap));
    return { id: newId(), timetable_id, label: `Period ${i + 1}`, start_time, end_time: addMinutes(start_time, duration), sort_order: i, created_by: actor };
  });
  validatePeriods(rows);
  return rows;
}

/** Week A's lessons, copied to the same days of Week B. */
export function weekBFromWeekA(lessons, { actor, newId }) {
  return lessons.filter(l => l.slot >= 0 && l.slot <= 4).map(l => ({ ...l, id: newId(), slot: l.slot + 7, created_by: actor }));
}

/** Term exceptions as typed, one per line: `no_school | start | end | label` or `day_override | date | slot | label`. */
export function parseExceptions(text, { timetable_id, actor, newId }) {
  return String(text ?? '').trim().split('\n').filter(Boolean).map(line => {
    const [kind, first, second, label = ''] = line.split('|').map(x => x.trim());
    const row = { id: newId(), timetable_id, kind, start_date: first, label, created_by: actor };
    if (kind === 'no_school') return { ...row, end_date: second, override_slot: null };
    if (kind === 'day_override' && !/^\d+$/.test(second ?? '')) throw userError('A day_override line needs the number of the cycle day to run, after the date.');
    if (kind === 'day_override') return { ...row, end_date: first, override_slot: Number(second) };
    throw userError('Exception lines start with no_school or day_override.');
  });
}

// ─── The lesson grid ──────────────────────────────────────────────────────
/** Grid rows in time order: days with their own bell times add overlapping periods. */
export function orderedPeriods(periods) {
  return [...periods].sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time) || Number(a.sort_order) - Number(b.sort_order));
}
/** The earliest lesson that already fills this day during an overlapping period, so this cell cannot take one. */
export function fillingLesson(slot, period, lessons, periods) {
  const byId = new Map(periods.map(p => [p.id, p])), startOf = l => byId.get(l.period_id).start_time;
  return lessons.filter(o => o.slot === slot && byId.has(o.period_id) && overlappingPeriod(period, [byId.get(o.period_id)]))
    .sort((a, b) => startOf(a).localeCompare(startOf(b)))[0] ?? null;
}
/** Where "Save and next" goes: down the day, then on to the next one, past cells another period's lesson fills. */
export function nextFreeCell(cell, slots, rows, lessons, periods) {
  let p = rows.findIndex(x => x.id === cell.periodId), c = slots.findIndex(x => x.slot === cell.slot);
  for (let n = 0; n < rows.length * slots.length; n++) {
    p++;
    if (p >= rows.length) { p = 0; c = (c + 1) % slots.length; }
    if (!fillingLesson(slots[c].slot, rows[p], lessons, periods)) break;
  }
  return { slot: slots[c].slot, periodId: rows[p].id };
}
