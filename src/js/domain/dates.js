const DAY = 86_400_000;
const MAX_DATE = '9999-12-31';

/**
 * Today's date in the device's local calendar.
 * @param {Date} [now]
 * @returns {string} YYYY-MM-DD
 */
export function localToday(now = new Date()) {
  return isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function isoDate(year, month, day) {
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

/** UTC is used only to do arithmetic on calendar dates without daylight-saving jumps. */
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;

  const date = new Date(value);

  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

/**
 * Shift a calendar date by whole days, clamped to the last supported date.
 * @param {string} date YYYY-MM-DD
 * @param {number} days
 * @returns {string}
 */
export function addDays(date, days) {
  const stamp = Date.parse(date) + days * DAY;

  return stamp > Date.parse(MAX_DATE) ? MAX_DATE : new Date(stamp).toISOString().slice(0, 10);
}

/**
 * Whole days from one calendar date to another; negative when `to` is earlier.
 * @param {string} from
 * @param {string} to
 * @returns {number}
 */
export function daysBetween(from, to) {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

/**
 * Calendar months between two dates, ignoring the day of the month.
 * @param {string} from
 * @param {string} to
 * @returns {number}
 */
export function monthsBetween(from, to) {
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);

  return (toYear - fromYear) * 12 + toMonth - fromMonth;
}

/**
 * The anchor's day of the month `offset` months later, or that month's last day when it is shorter.
 * @param {string} anchor
 * @param {number} offset
 * @returns {string|null} null past the year 9999
 */
export function anchoredMonth(anchor, offset) {
  const [, month, day] = anchor.split('-').map(Number);
  const date = new Date(anchor);

  date.setUTCMonth(month - 1 + offset, 1);

  if (date.getUTCFullYear() > 9999) return null;

  const last = new Date(date);

  last.setUTCMonth(date.getUTCMonth() + 1, 0);

  return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, Math.min(day, last.getUTCDate()));
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {string} The later of two calendar dates.
 */
export function laterDate(a, b) {
  return a > b ? a : b;
}
