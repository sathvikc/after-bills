import { addDays, anchoredMonth, daysBetween, monthsBetween } from './dates.js';

const intervals = { weekly: 7, biweekly: 14, 'every-30-days': 30 };
const lastDate = '9999-12-31';

export const paydayCadences = [
  ['once', 'One time'],
  ['weekly', 'Every week'],
  ['biweekly', 'Every 2 weeks'],
  ['monthly', 'Once a month'],
  ['every-30-days', 'Every 30 days']
];

/** Return the first scheduled payday on or after today, in local calendar dates. */
export function nextPayday(anchor, cadence, today) {
  if (!anchor || anchor >= today) return anchor;
  if (cadence === 'once') return null;
  if (cadence === 'monthly') {
    const offset = monthsBetween(anchor, today);
    const candidate = anchoredMonth(anchor, offset);
    return candidate < today ? anchoredMonth(anchor, offset + 1) : candidate;
  }
  const interval = intervals[cadence];
  if (!interval) return null;
  const offset = Math.ceil(daysBetween(anchor, today) / interval) * interval;
  return offset <= daysBetween(anchor, lastDate) ? addDays(anchor, offset) : null;
}
