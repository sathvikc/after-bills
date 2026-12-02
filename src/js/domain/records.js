import { isDate } from './dates.js';
import { currencies, isMoney } from './money.js';

export const categories = ['Housing', 'Utilities', 'Groceries', 'Transport', 'Health', 'Dining', 'Shopping', 'Installments (EMI)', 'Subscriptions', 'Other'];
export const themes = ['system', 'light', 'dark'];
export const kinds = ['expense', 'income'];
export const frequencies = [['weekly', 'Weekly'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Monthly']];
export const validId = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value);

export function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

/** @typedef {{currency: string, openingBalance: number, theme: string}} Settings */
/** @typedef {{kind: string, amount: number, description: string, category: string}} EntryDetails */
/** @typedef {EntryDetails & {id: string, date: string, status: string, settledOn: string|null, seriesId: string|null, occurrenceOn: string|null, version: number}} Entry */
/** @typedef {EntryDetails & {anchor: string, frequency: string, endsOn: string|null, paycheck: boolean}} ScheduleDetails */
/** @typedef {ScheduleDetails & {from: string, until: string|null, version: number}} SchedulePeriod */
/** @typedef {ScheduleDetails & {id: string, paused: boolean, periods: SchedulePeriod[], version: number}} Schedule */
/** @typedef {{revision: number, settings: Settings, entries: Entry[], schedules: Schedule[]}} Ledger */

/** @returns {Ledger} */
export function emptyLedger() {
  return {
    revision: 0,
    settings: { currency: 'USD', openingBalance: 0, theme: 'system' },
    entries: [],
    schedules: []
  };
}

export function settingsDetails(value) {
  requireValid(value && currencies.includes(value.currency), 'Choose a supported currency.');
  requireValid(isMoney(value.openingBalance, true), 'Enter a valid opening balance.');
  requireValid(themes.includes(value.theme), 'Choose a display theme.');
  const { currency, openingBalance, theme } = value;

  return { currency, openingBalance, theme };
}

export function entryDetails(value) {
  requireValid(value && kinds.includes(value.kind), 'Choose Expense or Income.');
  requireValid(isMoney(value.amount), 'Enter a valid positive amount.');
  requireValid(typeof value.description === 'string' && value.description.length <= 120, 'Use at most 120 characters for the description.');
  requireValid(value.category === '' || (value.kind === 'expense' && categories.includes(value.category)), 'Choose a valid expense category.');
  const { kind, amount, category } = value;
  return { kind, amount, description: value.description.trim(), category };
}

export function scheduleDetails(value) {
  const details = entryDetails(value);
  requireValid(isDate(value.anchor), 'Enter a valid first date.');
  requireValid(frequencies.some(([frequency]) => frequency === value.frequency), 'Choose how often it repeats.');
  const { anchor, frequency, endsOn = null, paycheck = false } = value;
  requireValid(endsOn === null || (isDate(endsOn) && endsOn >= anchor), 'Choose an end date on or after the first date.');
  requireValid(paycheck === false || (paycheck === true && details.kind === 'income'), 'Only income can be a paycheck.');

  return { ...details, anchor, frequency, endsOn, paycheck };
}

export function occurrenceId(seriesId, date) {
  return `r:${seriesId}:${date}`;
}
