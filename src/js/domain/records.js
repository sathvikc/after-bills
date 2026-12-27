import { ALL_TAGS_CHART, upgradeCharts } from './charts.js';
import { isDate } from './dates.js';
import { currencies, isMoney } from './money.js';

/** Offered as tag suggestions before the book has tags of its own. */
export const starterTags = ['Groceries', 'Dining', 'Shopping', 'Housing', 'Utilities', 'Transport', 'Health', 'EMI', 'Subscriptions', 'Salary', 'Savings', 'Investments'];
const themes = ['system', 'light', 'dark'];
const kinds = ['expense', 'income'];

const fixedFrequencies = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly' };

/** Repeats counted in a unit, with the most of that unit allowed between dates. */
export const repeatUnits = { days: 365, weeks: 52, months: 120 };

const unitNames = { days: ['day', 'days'], weeks: ['week', 'weeks'], months: ['month', 'months'] };

/**
 * How often a schedule repeats, in words: "Monthly", "Every 3 months", "Yearly" or "Every 15 days".
 * @param {{frequency: string, every?: number}} schedule
 * @returns {string}
 */
export function frequencyLabel({ frequency, every }) {
  if (fixedFrequencies[frequency]) return fixedFrequencies[frequency];
  if (frequency === 'months' && every % 12 === 0) return every === 12 ? 'Yearly' : `Every ${every / 12} years`;

  const [one, many] = unitNames[frequency] ?? [];

  if (!one) return '';

  return every === 1 ? `Every ${one}` : `Every ${every} ${many}`;
}

/** One way to store each repeat: every 1 or 2 weeks and every 1 month are the weekly, biweekly and monthly repeats. */
function canonicalRepeat(frequency, every) {
  if (frequency === 'weeks' && every <= 2) return { frequency: every === 1 ? 'weekly' : 'biweekly' };
  if (frequency === 'months' && every === 1) return { frequency: 'monthly' };

  return repeatUnits[frequency] ? { frequency, every } : { frequency };
}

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
/** @typedef {{kind: string, amount: number, description: string, tags: string[]}} TransactionDetails */
/** @typedef {TransactionDetails & {id: string, date: string, status: string, settledOn: string|null, seriesId: string|null, occurrenceOn: string|null, version: number}} Transaction */
/** @typedef {TransactionDetails & {anchor: string, frequency: string, every?: number, endsOn: string|null, paycheck: boolean, autopay?: boolean}} ScheduleDetails */
/** @typedef {ScheduleDetails & {from: string, until: string|null, version: number}} SchedulePeriod */
/** @typedef {ScheduleDetails & {id: string, paused: boolean, periods: SchedulePeriod[], version: number}} Schedule */
/** @typedef {{revision: number, settings: Settings, transactions: Transaction[], schedules: Schedule[], charts: {id: string, name: string, tags: string[]}[], changes?: import('./history.js').Change[]}} Book */

/** @returns {Book} */
export function emptyBook() {
  return {
    revision: 0,
    settings: { currency: 'USD', openingBalance: 0, theme: 'system' },
    transactions: [],
    schedules: [],
    charts: [{ ...ALL_TAGS_CHART, tags: [] }],
    changes: []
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
 * @param {{truncate?: boolean, limit?: number}} [options] Charts pass a larger limit than a transaction's.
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
 * Every tag in use, most used first, spelled as the book first spelled it.
 * @param {Book} book
 * @returns {string[]}
 */
export function bookTags(book) {
  const counts = new Map();

  for (const record of [...book.transactions, ...book.schedules]) {
    for (const tag of record.tags ?? []) {
      const known = counts.get(tagKey(tag));

      counts.set(tagKey(tag), { tag: known?.tag ?? tag, count: (known?.count ?? 0) + 1 });
    }
  }

  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).map(({ tag }) => tag);
}

/**
 * Spell each tag the way the book already spells it, so a new "CAR" joins the existing "Car".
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
 * as "EMI"), keeping at most the tag limit. "Other" is dropped, since untagged transactions are the other ones.
 * @param {{category?: string, tags?: string[]}} value
 * @returns {string[]}
 */
function tagsWithCategory({ category = '', tags = [] }) {
  if (typeof category !== 'string' || !category || category === 'Other') return normalizeTags(tags);

  return normalizeTags([category === 'Installments (EMI)' ? 'EMI' : category, ...tags], { truncate: true });
}

/** The most amounts one transaction can be made of. */
export const MAX_PARTS = 20;

/**
 * Validate the amounts a one-time transaction is made of: the first is positive and on the transaction's date, each
 * later one adds or takes away an amount on its own date, and they must add up to more than zero. Fewer than two
 * amounts is no breakdown, so the transaction keeps a plain amount.
 * @param {unknown} value
 * @returns {{amount: number, on: string}[]|null} The amounts, or null for a plain amount.
 */
export function amountParts(value) {
  if (value == null) return null;

  requireValid(Array.isArray(value) && value.length <= MAX_PARTS, `Use at most ${MAX_PARTS} amounts.`);

  if (value.length < 2) return null;

  const parts = value.map(part => {
    requireValid(part && isMoney(part.amount, true) && part.amount !== 0, 'Enter each amount, or remove it.');
    requireValid(isDate(part.on), 'Enter a valid date for each amount.');

    return { amount: part.amount, on: part.on };
  });

  requireValid(parts[0].amount > 0, 'The first amount must add, not take away.');
  requireValid(isMoney(partsTotal(parts)), 'The amounts must add up to more than zero.');

  return parts;
}

/**
 * What the amounts add up to.
 * @param {{amount: number}[]} parts
 * @returns {number}
 */
export function partsTotal(parts) {
  return parts.reduce((total, part) => total + part.amount, 0);
}

/**
 * Validate the fields shared by transactions and schedules. A legacy category is folded into the tags.
 * @param {any} value
 * @returns {TransactionDetails}
 */
export function transactionDetails(value) {
  requireValid(value && kinds.includes(value.kind), 'Choose Expense or Income.');
  requireValid(isMoney(value.amount), 'Enter a valid positive amount.');
  requireValid(typeof value.description === 'string' && value.description.length <= 120, 'Use at most 120 characters for the description.');
  const { kind, amount } = value;

  return { kind, amount, description: value.description.trim(), tags: tagsWithCategory(value) };
}

/**
 * Move every stored category into tags, then spell each tag the way the book first spells it, so a
 * former "Groceries" category and an existing "groceries" tag become one. A book without categories
 * is returned unchanged.
 * @param {Book} book
 * @returns {Book}
 */
export function upgradeBook(saved) {
  // Books stored before 0.54.0 hold their transactions as `entries`.
  const { entries, ...renamed } = saved;
  const stored = entries ? { ...renamed, transactions: entries } : saved;
  const charts = upgradeCharts(stored.charts);
  const book = charts === stored.charts ? stored : { ...stored, charts };
  const legacy = record => record && Object.hasOwn(record, 'category');

  if (!book.transactions.some(legacy) && !book.schedules.some(schedule => legacy(schedule) || schedule.periods.some(legacy))) return book;

  const fold = ({ category, ...record }) => ({ ...record, tags: tagsWithCategory({ category, tags: record.tags }) });
  const folded = {
    ...book,
    transactions: book.transactions.map(fold),
    schedules: book.schedules.map(schedule => ({ ...fold(schedule), periods: schedule.periods.map(fold) }))
  };
  const known = bookTags(folded);
  const spell = record => ({ ...record, tags: matchTagSpelling(record.tags, known) });

  return {
    ...folded,
    transactions: folded.transactions.map(spell),
    schedules: folded.schedules.map(schedule => ({ ...spell(schedule), periods: schedule.periods.map(spell) }))
  };
}

/**
 * Validate a schedule or one of its periods, defaulting fields added in later versions.
 * @param {any} value
 * @returns {ScheduleDetails}
 */
export function scheduleDetails(value) {
  const details = transactionDetails(value);

  requireValid(isDate(value.anchor), 'Enter a valid first date.');
  requireValid(fixedFrequencies[value.frequency] || repeatUnits[value.frequency], 'Choose how often it repeats.');
  const { anchor, endsOn = null, paycheck = false, autopay = false } = value;
  const most = repeatUnits[value.frequency];

  requireValid(!most || (Number.isInteger(value.every) && value.every >= 1 && value.every <= most),
    `Enter how often it repeats, from 1 to ${most} ${value.frequency}.`);
  const { frequency, every } = canonicalRepeat(value.frequency, value.every);

  requireValid(endsOn === null || (isDate(endsOn) && endsOn >= anchor), 'Choose an end date on or after the first date.');
  requireValid(paycheck === false || (paycheck === true && details.kind === 'income'), 'Only income can be a paycheck.');
  requireValid(typeof autopay === 'boolean', 'Invalid autopay setting.');

  // Autopay is stored only when on and the day count only for a custom repeat, so other schedules read the same.
  return { ...details, anchor, frequency, ...every && { every }, endsOn, paycheck, ...autopay && { autopay } };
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
