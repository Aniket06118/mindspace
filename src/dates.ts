// India has no daylight saving, so Asia/Kolkata is always UTC+5:30.
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export const istDate = (ms = Date.now()) => new Date(ms + IST_MS).toISOString().slice(0, 10);
/** Minutes after midnight IST. */
export const istMinute = (ms = Date.now()) => Math.floor(((ms + IST_MS) % DAY_MS) / 60_000);
/** The moment of a minute of an IST day. */
export const istTime = (date: string, minute: number) => Date.parse(date) - IST_MS + minute * 60_000;
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(date) + n * DAY_MS).toISOString().slice(0, 10);
/** 1 = Monday ... 7 = Sunday */
export const weekday = (date: string) => new Date(date).getUTCDay() || 7;
export const mondayOf = (date: string) => addDays(date, 1 - weekday(date));

export function isDate(s: unknown): s is string {
  return typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s) &&
    !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
