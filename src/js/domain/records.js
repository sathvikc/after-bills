import { ALL_TAGS_CHART, upgradeCharts } from './charts.js';
import { isDate } from './dates.js';
import { currencies, isMoney } from './money.js';

/** Offered as tag suggestions before the ledger has tags of its own. */
export const starterTags = ['Groceries', 'Dining', 'Shopping', 'Housing', 'Utilities', 'Transport', 'Health', 'EMI', 'Subscriptions', 'Salary', 'Savings', 'Investments'];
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
/** @typedef {{kind: string, amount: number, description: string, tags: string[]}} EntryDetails */
/** @typedef {EntryDetails & {id: string, date: string, status: string, settledOn: string|null, seriesId: string|null, occurrenceOn: string|null, version: number}} Entry */
/** @typedef {EntryDetails & {anchor: string, frequency: string, endsOn: string|null, paycheck: boolean}} ScheduleDetails */
/** @typedef {ScheduleDetails & {from: string, until: string|null, version: number}} SchedulePeriod */
/** @typedef {ScheduleDetails & {id: string, paused: boolean, periods: SchedulePeriod[], version: number}} Schedule */
/** @typedef {{revision: number, settings: Settings, entries: Entry[], schedules: Schedule[], charts: {id: string, name: string, tags: string[]}[]}} Ledger */

/** @returns {Ledger} */
export function emptyLedger() {
  return {
    revision: 0,
    settings: { currency: 'USD', openingBalance: 0, theme: 'system' },
    entries: [],
    schedules: [],
    charts: [{ ...ALL_TAGS_CHART, tags: [] }]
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
 * @param {{truncate?: boolean, limit?: number}} [options] Charts pass a larger limit than an entry's.
 * @returns {string[]}
 */
export function normalizeTags(value = [], { truncate = false, limit = MAX_TAGS } = {}) {
  requireValid(Array.isArray(value) && value.every(tag => typeof tag === 'string'), 'Enter tags as text.');
  const tags = new Map();

  for (const raw of value) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();

    requireValid(tag.length <= MAX_TAG_LENGTH, `Use at most ${MAX_TAG_LENGTH} characters for a tag.`);

    if (tag && !tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }

  if (truncate) return [...tags.values()].slice(0, limit);

  requireValid(tags.size <= limit, `Use at most ${limit} tags.`);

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
 * Every tag in use, best next pick first, for the tag suggestions. With tags already chosen, the tags most often
 * recorded together with all of them come first, then those most often recorded with the last one chosen, then with any
 * of them. After that, and with nothing chosen, tags used most on records of the same type (expense or income), then
 * most used overall.
 * @param {Ledger} ledger
 * @param {{chosen?: string[], kind?: string}} [options]
 * @returns {string[]}
 */
export function rankTags(ledger, { chosen = [], kind = '' } = {}) {
  const picked = chosen.map(tagKey);
  const last = picked.at(-1);
  const stats = new Map();

  for (const record of [...ledger.entries, ...ledger.schedules]) {
    const keys = new Set((record.tags ?? []).map(tagKey));
    const withAll = picked.length > 0 && picked.every(key => keys.has(key));
    const withLast = keys.has(last);
    const withAny = picked.some(key => keys.has(key));

    for (const tag of record.tags ?? []) {
      const key = tagKey(tag);
      const stat = stats.get(key) ?? { tag, all: 0, last: 0, any: 0, kind: 0, total: 0 };

      stat.all += withAll ? 1 : 0;
      stat.last += withLast ? 1 : 0;
      stat.any += withAny ? 1 : 0;
      stat.kind += record.kind === kind ? 1 : 0;
      stat.total += 1;
      stats.set(key, stat);
    }
  }

  return [...stats.values()]
    .sort((a, b) => b.all - a.all || b.last - a.last || b.any - a.any || b.kind - a.kind || b.total - a.total || a.tag.localeCompare(b.tag))
    .map(({ tag }) => tag);
}

/** A description compared without regard to case or surrounding space. */
const descriptionKey = text => (text ?? '').trim().toLocaleLowerCase();

/**
 * Descriptions used before on records of this type, for the description dropdown. With nothing typed, the most used;
 * otherwise those containing the text, the ones starting with it first, then the most used. Each is spelled the way it
 * is used most, and one that already matches the text exactly is left out.
 * @param {Ledger} ledger
 * @param {string} text
 * @param {string} kind
 * @param {number} [limit]
 * @returns {string[]}
 */
export function descriptionSuggestions(ledger, text, kind, limit = 5) {
  const typed = descriptionKey(text);
  const found = new Map();

  for (const record of [...ledger.entries, ...ledger.schedules]) {
    const key = descriptionKey(record.description);

    if (!key || record.kind !== kind) continue;

    const item = found.get(key) ?? { key, count: 0, spellings: new Map() };

    item.count += 1;
    item.spellings.set(record.description.trim(), (item.spellings.get(record.description.trim()) ?? 0) + 1);
    found.set(key, item);
  }

  return [...found.values()]
    .filter(item => item.key !== typed && item.key.includes(typed))
    .sort((a, b) => Number(b.key.startsWith(typed)) - Number(a.key.startsWith(typed)) || b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit)
    .map(item => [...item.spellings].sort((a, b) => b[1] - a[1])[0][0]);
}

/**
 * The tags recorded before on records of this type with the same description, most used first, for highlighted
 * suggestions. Nothing for a description not used before.
 * @param {Ledger} ledger
 * @param {string} description
 * @param {string} kind
 * @returns {string[]}
 */
export function descriptionTags(ledger, description, kind) {
  const key = descriptionKey(description);

  if (!key) return [];

  const counts = new Map();

  for (const record of [...ledger.entries, ...ledger.schedules]) {
    if (record.kind !== kind || descriptionKey(record.description) !== key) continue;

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
 * Categories became tags: a record saved with one carries it as its first tag ("Installments (EMI)"
 * as "EMI"), keeping at most the tag limit. "Other" is dropped, since untagged entries are the other ones.
 * @param {{category?: string, tags?: string[]}} value
 * @returns {string[]}
 */
function tagsWithCategory({ category = '', tags = [] }) {
  if (typeof category !== 'string' || !category || category === 'Other') return normalizeTags(tags);

  return normalizeTags([category === 'Installments (EMI)' ? 'EMI' : category, ...tags], { truncate: true });
}

/**
 * Validate the fields shared by entries and schedules. A legacy category is folded into the tags.
 * @param {any} value
 * @returns {EntryDetails}
 */
export function entryDetails(value) {
  requireValid(value && kinds.includes(value.kind), 'Choose Expense or Income.');
  requireValid(isMoney(value.amount), 'Enter a valid positive amount.');
  requireValid(typeof value.description === 'string' && value.description.length <= 120, 'Use at most 120 characters for the description.');
  const { kind, amount } = value;

  return { kind, amount, description: value.description.trim(), tags: tagsWithCategory(value) };
}

/**
 * Move every stored category into tags, then spell each tag the way the ledger first spells it, so a
 * former "Groceries" category and an existing "groceries" tag become one. A ledger without categories
 * is returned unchanged.
 * @param {Ledger} ledger
 * @returns {Ledger}
 */
export function upgradeLedger(stored) {
  const charts = upgradeCharts(stored.charts);
  const ledger = charts === stored.charts ? stored : { ...stored, charts };
  const legacy = record => record && Object.hasOwn(record, 'category');

  if (!ledger.entries.some(legacy) && !ledger.schedules.some(schedule => legacy(schedule) || schedule.periods.some(legacy))) return ledger;

  const fold = ({ category, ...record }) => ({ ...record, tags: tagsWithCategory({ category, tags: record.tags }) });
  const folded = {
    ...ledger,
    entries: ledger.entries.map(fold),
    schedules: ledger.schedules.map(schedule => ({ ...fold(schedule), periods: schedule.periods.map(fold) }))
  };
  const known = ledgerTags(folded);
  const spell = record => ({ ...record, tags: matchTagSpelling(record.tags, known) });

  return {
    ...folded,
    entries: folded.entries.map(spell),
    schedules: folded.schedules.map(schedule => ({ ...spell(schedule), periods: schedule.periods.map(spell) }))
  };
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
  const { anchor, frequency, endsOn = null, paycheck = false, autopay = false } = value;

  requireValid(endsOn === null || (isDate(endsOn) && endsOn >= anchor), 'Choose an end date on or after the first date.');
  requireValid(paycheck === false || (paycheck === true && details.kind === 'income'), 'Only income can be a paycheck.');
  requireValid(typeof autopay === 'boolean', 'Invalid autopay setting.');

  // Autopay is stored only when on, so schedules saved without it read the same.
  return autopay ? { ...details, anchor, frequency, endsOn, paycheck, autopay } : { ...details, anchor, frequency, endsOn, paycheck };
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
