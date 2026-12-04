import { isDate } from './dates.js';
import { currencies, isMoney } from './money.js';

export const categories = ['Housing', 'Utilities', 'Groceries', 'Transport', 'Health', 'Dining', 'Shopping', 'Installments (EMI)', 'Subscriptions', 'Other'];
const themes = ['system', 'light', 'dark'];
const kinds = ['expense', 'income'];

export const frequencies = [['weekly', 'Weekly'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Monthly']];

/**
 * Record identifiers are short ASCII slugs or UUIDs.
 * @param {unknown} value
 * @returns {boolean}
 */
export const validId = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/i.test(value);

/**
 * Throw `message` as a user-facing error when the condition fails.
 * @param {unknown} condition
 * @param {string} message
 * @returns {asserts condition}
 */
export function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

/** @typedef {{currency: string, openingBalance: number, theme: string}} Settings */
/** @typedef {{kind: string, amount: number, description: string, category: string, tags: string[]}} EntryDetails */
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

/**
 * Validate settings and keep only the supported keys.
 * @param {any} value
 * @returns {Settings}
 */
export function settingsDetails(value) {
  requireValid(value && currencies.includes(value.currency), 'Choose a supported currency.');
  requireValid(isMoney(value.openingBalance, true), 'Enter a valid opening balance.');
  requireValid(themes.includes(value.theme), 'Choose a display theme.');
  const { currency, openingBalance, theme } = value;

  return { currency, openingBalance, theme };
}

export const MAX_TAGS = 10;

export const MAX_TAG_LENGTH = 24;

/**
 * The case-insensitive identity of a tag, so "Car" and "car" are one tag.
 * @param {string} tag
 * @returns {string}
 */
export const tagKey = tag => tag.toLocaleLowerCase();

/**
 * Trim each tag, drop a leading "#", collapse inner spaces and keep the first spelling of each tag.
 * Records stored before tags existed have none.
 * @param {unknown} value
 * @returns {string[]}
 */
export function normalizeTags(value = []) {
  requireValid(Array.isArray(value) && value.every(tag => typeof tag === 'string'), 'Enter tags as text.');
  const tags = new Map();

  for (const raw of value) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();

    requireValid(tag.length <= MAX_TAG_LENGTH, `Use at most ${MAX_TAG_LENGTH} characters for a tag.`);

    if (tag && !tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }

  requireValid(tags.size <= MAX_TAGS, `Use at most ${MAX_TAGS} tags.`);

  return [...tags.values()];
}

/**
 * Every tag in use, most used first, spelled as the ledger first spelled it.
 * @param {Ledger} ledger
 * @returns {string[]}
 */
export function ledgerTags(ledger) {
  const counts = new Map();

  for (const record of [...ledger.entries, ...ledger.schedules]) {
    for (const tag of record.tags ?? []) {
      const known = counts.get(tagKey(tag));

      counts.set(tagKey(tag), { tag: known?.tag ?? tag, count: (known?.count ?? 0) + 1 });
    }
  }

  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).map(({ tag }) => tag);
}

/**
 * Spell each tag the way the ledger already spells it, so a new "CAR" joins the existing "Car".
 * @param {string[]} tags
 * @param {string[]} known Tags already in use.
 * @returns {string[]}
 */
export function matchTagSpelling(tags, known) {
  const spelling = new Map(known.map(tag => [tagKey(tag), tag]));

  return normalizeTags(tags).map(tag => spelling.get(tagKey(tag)) ?? tag);
}

/**
 * Validate the fields shared by entries and schedules.
 * @param {any} value
 * @returns {EntryDetails}
 */
export function entryDetails(value) {
  requireValid(value && kinds.includes(value.kind), 'Choose Expense or Income.');
  requireValid(isMoney(value.amount), 'Enter a valid positive amount.');
  requireValid(typeof value.description === 'string' && value.description.length <= 120, 'Use at most 120 characters for the description.');
  requireValid(value.category === '' || (value.kind === 'expense' && categories.includes(value.category)), 'Choose a valid expense category.');
  const { kind, amount, category } = value;

  return { kind, amount, description: value.description.trim(), category, tags: normalizeTags(value.tags) };
}

/**
 * Validate a schedule or one of its periods, defaulting fields added in later versions.
 * @param {any} value
 * @returns {ScheduleDetails}
 */
export function scheduleDetails(value) {
  const details = entryDetails(value);

  requireValid(isDate(value.anchor), 'Enter a valid first date.');
  requireValid(frequencies.some(([frequency]) => frequency === value.frequency), 'Choose how often it repeats.');
  const { anchor, frequency, endsOn = null, paycheck = false } = value;

  requireValid(endsOn === null || (isDate(endsOn) && endsOn >= anchor), 'Choose an end date on or after the first date.');
  requireValid(paycheck === false || (paycheck === true && details.kind === 'income'), 'Only income can be a paycheck.');

  return { ...details, anchor, frequency, endsOn, paycheck };
}

/**
 * The stable identifier of a schedule occurrence.
 * @param {string} seriesId
 * @param {string} date
 * @returns {string}
 */
export function occurrenceId(seriesId, date) {
  return `r:${seriesId}:${date}`;
}
