import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, anchoredMonth, daysBetween, isDate, laterDate, localToday, monthsBetween, periodEnd, periodStart, stepPeriod } from '../src/js/domain/dates.js';

test('today is read in the local calendar and padded to a full date', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(localToday(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
  assert.equal(localToday(new Date(2024, 1, 29)), '2024-02-29');
});

test('only real calendar dates written as YYYY-MM-DD are dates', () => {
  assert.equal(isDate('2024-02-29'), true);
  assert.equal(isDate('0001-01-01'), true);
  assert.equal(isDate('9999-12-31'), true);
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2026-02-30'), false);
  assert.equal(isDate('2026-13-01'), false);
  assert.equal(isDate('2026-00-10'), false);
  assert.equal(isDate('0000-01-01'), false);
  assert.equal(isDate('2026-1-5'), false);
  assert.equal(isDate('2026-01-05T00:00:00Z'), false);
  assert.equal(isDate(' 2026-01-05'), false);
  assert.equal(isDate(''), false);
  assert.equal(isDate(20260105), false);
  assert.equal(isDate(null), false);
  assert.equal(isDate(undefined), false);
  assert.equal(isDate(new Date(2026, 0, 5)), false);
});

test('adding days crosses months, years and leap days without daylight-saving drift', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02');
  assert.equal(addDays('2026-01-01', 0), '2026-01-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2026-01-01', 365), '2027-01-01');
});

test('adding days stops at the last supported date instead of rolling into year 10000', () => {
  assert.equal(addDays('9999-12-30', 1), '9999-12-31');
  assert.equal(addDays('9999-12-30', 2), '9999-12-31');
  assert.equal(addDays('9999-12-31', 1), '9999-12-31');
  assert.equal(addDays('2026-01-01', 10_000_000), '9999-12-31');
});

test('days between dates are whole numbers and negative going backwards', () => {
  assert.equal(daysBetween('2026-01-01', '2026-01-01'), 0);
  assert.equal(daysBetween('2026-01-01', '2026-01-31'), 30);
  assert.equal(daysBetween('2026-01-31', '2026-01-01'), -30);
  assert.equal(daysBetween('2024-02-28', '2024-03-01'), 2);
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(daysBetween('2026-10-31', '2026-11-02'), 2);
});

test('months between dates ignore the day of the month and can be negative', () => {
  assert.equal(monthsBetween('2026-01-31', '2026-02-01'), 1);
  assert.equal(monthsBetween('2026-01-01', '2026-01-31'), 0);
  assert.equal(monthsBetween('2025-11-30', '2026-02-01'), 3);
  assert.equal(monthsBetween('2026-02-01', '2025-11-30'), -3);
  assert.equal(monthsBetween('2025-12-31', '2027-01-01'), 13);
});

test('a monthly slot keeps the anchor day and falls back to the last day of a shorter month', () => {
  assert.equal(anchoredMonth('2026-01-31', 0), '2026-01-31');
  assert.equal(anchoredMonth('2026-01-31', 1), '2026-02-28');
  assert.equal(anchoredMonth('2024-01-31', 1), '2024-02-29');
  assert.equal(anchoredMonth('2026-01-31', 2), '2026-03-31');
  assert.equal(anchoredMonth('2026-01-31', 3), '2026-04-30');
  assert.equal(anchoredMonth('2026-01-30', 1), '2026-02-28');
  assert.equal(anchoredMonth('2026-11-15', 2), '2027-01-15');
  assert.equal(anchoredMonth('2026-03-31', -1), '2026-02-28');
  assert.equal(anchoredMonth('2026-01-15', -2), '2025-11-15');
  assert.equal(anchoredMonth('2026-01-15', 24), '2028-01-15');
});

test('a monthly slot past the year 9999 does not exist', () => {
  assert.equal(anchoredMonth('9999-12-31', 0), '9999-12-31');
  assert.equal(anchoredMonth('9999-11-30', 1), '9999-12-30');
  assert.equal(anchoredMonth('9999-12-31', 1), null);
  assert.equal(anchoredMonth('9999-12-15', 12), null);
  assert.equal(anchoredMonth('2026-01-15', 12 * 8000), null);
});

test('the later of two dates is the greater one, and either when they match', () => {
  assert.equal(laterDate('2026-01-31', '2026-02-01'), '2026-02-01');
  assert.equal(laterDate('2026-02-01', '2026-01-31'), '2026-02-01');
  assert.equal(laterDate('2026-02-01', '2026-02-01'), '2026-02-01');
  assert.equal(laterDate('2025-12-31', '2026-01-01'), '2026-01-01');
});

test('periods start on the first of an aligned month and step across year boundaries', () => {
  assert.equal(periodStart('month', '2026-07-15'), '2026-07-01');
  assert.equal(periodStart('month', '2026-12-31'), '2026-12-01');
  assert.equal(periodStart('year', '2026-07-15'), '2026-01-01');
  assert.equal(periodStart('year', '2026-12-31'), '2026-01-01');
  assert.equal(stepPeriod('month', '2026-12-01', 1), '2027-01-01');
  assert.equal(stepPeriod('month', '2026-01-01', -1), '2025-12-01');
  assert.equal(stepPeriod('month', '2026-01-01', 0), '2026-01-01');
  assert.equal(stepPeriod('month', '2026-01-01', 14), '2027-03-01');
  assert.equal(stepPeriod('year', '2026-01-01', 1), '2027-01-01');
  assert.equal(stepPeriod('year', '2026-01-01', -3), '2023-01-01');
});

test('a period ends on its last day, including a leap day and the final supported day', () => {
  assert.equal(periodEnd('month', '2026-01-01'), '2026-01-31');
  assert.equal(periodEnd('month', '2026-02-01'), '2026-02-28');
  assert.equal(periodEnd('month', '2024-02-01'), '2024-02-29');
  assert.equal(periodEnd('month', '2026-12-01'), '2026-12-31');
  assert.equal(periodEnd('year', '2026-01-01'), '2026-12-31');
  assert.equal(periodEnd('month', '9999-12-01'), '9999-12-31');
  assert.equal(periodEnd('year', '9999-01-01'), '9999-12-31');
});

test('a two-week walk over each daylight-saving change in the US lands on the same calendar days', () => {
  assert.equal(addDays('2026-03-01', 14), '2026-03-15');
  assert.equal(addDays('2026-03-08', 7), '2026-03-15');
  assert.equal(addDays('2026-10-25', 14), '2026-11-08');
  assert.equal(addDays('2026-11-01', 7), '2026-11-08');
  assert.equal(addDays('2026-03-15', -14), '2026-03-01');
  assert.equal(daysBetween('2026-03-01', '2026-03-15'), 14);
  assert.equal(daysBetween('2026-10-25', '2026-11-08'), 14);
});

test('the day after the last day of February is March 1 in leap and ordinary years, including century years', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(addDays('2100-02-28', 1), '2100-03-01');
  assert.equal(addDays('2000-02-28', 1), '2000-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
});

test('a monthly anchor never drifts: 31 goes 28, 31, 30, 31 and comes back to 31 every time', () => {
  const walk = (anchor, count) => Array.from({ length: count }, (_, offset) => anchoredMonth(anchor, offset));

  assert.deepEqual(walk('2026-01-31', 13), [
    '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31',
    '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31'
  ]);

  assert.deepEqual(walk('2027-01-30', 4), ['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30']);
  assert.deepEqual(walk('2027-01-29', 4), ['2027-01-29', '2027-02-28', '2027-03-29', '2027-04-29']);
  assert.deepEqual(walk('2028-01-29', 3), ['2028-01-29', '2028-02-29', '2028-03-29']);
  assert.deepEqual(walk('2028-01-30', 3), ['2028-01-30', '2028-02-29', '2028-03-30']);
});

test('an anchor in a short month steps back to the long ones without drifting', () => {
  assert.equal(anchoredMonth('2026-02-28', 1), '2026-03-28');
  assert.equal(anchoredMonth('2026-04-30', 1), '2026-05-30');
  assert.equal(anchoredMonth('2026-04-30', -1), '2026-03-30');
  assert.equal(anchoredMonth('2026-04-30', -2), '2026-02-28');
  assert.equal(anchoredMonth('2026-12-31', 2), '2027-02-28');
  assert.equal(anchoredMonth('2026-12-31', 14), '2028-02-29');
  assert.equal(anchoredMonth('2026-12-31', -10), '2026-02-28');
});

test('dates that look right but do not exist are refused', () => {
  for (const text of ['2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31', '1900-02-29', '2100-02-29', '2026-01-32', '2026-12-00']) {
    assert.equal(isDate(text), false, text);
  }

  for (const text of ['2000-02-29', '2400-02-29', '2026-04-30', '2026-12-31']) {
    assert.equal(isDate(text), true, text);
  }
});

test('periods step backwards across year boundaries and by years', () => {
  assert.equal(stepPeriod('month', '2026-01-01', -13), '2024-12-01');
  assert.equal(stepPeriod('month', '2026-03-01', -3), '2025-12-01');
  assert.equal(stepPeriod('month', '2026-12-01', 2), '2027-02-01');
  assert.equal(stepPeriod('year', '2026-01-01', -1), '2025-01-01');
  assert.equal(stepPeriod('year', '2026-01-01', 2), '2028-01-01');
  assert.equal(periodStart('year', '2026-01-01'), '2026-01-01');
  assert.equal(periodStart('month', '2026-01-01'), '2026-01-01');
  assert.equal(periodEnd('month', stepPeriod('month', '2026-01-01', -1)), '2025-12-31');
  assert.equal(periodEnd('year', stepPeriod('year', periodStart('year', '2026-06-01'), -1)), '2025-12-31');
  assert.equal(periodEnd('month', '2028-02-01'), '2028-02-29');
  assert.equal(periodEnd('month', '2100-02-01'), '2100-02-28');
});

test('months between dates count calendar months across a year change whatever the day', () => {
  assert.equal(monthsBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(monthsBetween('2026-01-31', '2026-01-01'), 0);
  assert.equal(monthsBetween('2026-01-31', '2027-01-01'), 12);
});
