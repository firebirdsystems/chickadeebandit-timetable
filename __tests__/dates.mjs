// Date arithmetic for building fixtures. Not the app's own: a fixture made while a test file loads would otherwise
// depend on the code under test, and a mutation run could not tell which test covers that code (stryker.conf.json).
const DAY_MS = 86_400_000;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const weekday = date => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0
export const mondayOf = date => addDays(date, -weekday(date));
