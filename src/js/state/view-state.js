import { periodStart, stepPeriod } from '../domain/dates.js';
import { tagKey } from '../domain/records.js';

/**
 * Records whose text fields contain the query, ignoring case.
 * @template {{description?: string, kind?: string, settledOn?: string|null, date?: string, anchor?: string, tags?: string[]}} T
 * @param {T[]} records
 * @param {string} query
 * @returns {T[]}
 */
export function searchRecords(records, query) {
  const search = query.trim().toLocaleLowerCase();

  return search ? records.filter(record => [
    record.description, record.kind, record.settledOn, record.date, record.anchor, ...(record.tags ?? [])
  ].some(value => value?.toLocaleLowerCase().includes(search))) : records;
}

/** Group recorded entries, already sorted newest first, by the month they were settled. */
export function groupByMonth(entries) {
  const groups = [];

  for (const entry of entries) {
    const month = entry.settledOn.slice(0, 7);
    let group = groups.at(-1);

    if (group?.month !== month) {
      group = { month, spent: 0n, received: 0n, entries: [] };
      groups.push(group);
    }

    group.entries.push(entry);

    if (entry.kind === 'income') group.received += BigInt(entry.amount);
    else group.spent += BigInt(entry.amount);
  }

  return groups;
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * A short date, with the year only when it differs from this year.
 * @param {string} date
 * @param {string} today
 * @returns {string}
 */
export function dateLabel(date, today) {
  return (date.slice(0, 4) === today.slice(0, 4) ? shortDate : longDate).format(new Date(date));
}

/**
 * A date with its year, e.g. "Dec 6, 2026".
 * @param {string} date
 * @returns {string}
 */
export function fullDateLabel(date) {
  return longDate.format(new Date(date));
}

const momentFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

/**
 * A moment with its year and 12-hour time, e.g. "Dec 6, 2026, 8:23 PM".
 * @param {Date|string|number} at
 * @returns {string}
 */
export function momentLabel(at) {
  return momentFormat.format(new Date(at));
}

/**
 * The description, then the first tag, then the type.
 * @param {{description: string, kind: string, tags?: string[]}} entry
 * @returns {string}
 */
export function entryName(entry) {
  return entry.description || entry.tags?.[0] || (entry.kind === 'income' ? 'Income' : 'Expense');
}

/**
 * Tags as "#Groceries · #Amazon". An entry with no description is named after its first tag, so that one is left out.
 * @param {{description: string, kind: string, tags?: string[]}} record
 * @returns {string}
 */
export function tagDetail(record) {
  return (record.tags ?? []).slice(record.description ? 0 : 1).map(tag => `#${tag}`).join(' · ');
}

/**
 * Short text for chosen tags: "All tags", up to two names, or the first and how many more.
 * @param {string[]} labels
 * @returns {string}
 */
export function tagsLabel(labels) {
  if (!labels.length) return 'All tags';

  return labels.length > 2 ? `${labels[0]} +${labels.length - 1}` : labels.join(' · ');
}

/**
 * Years with recorded or scheduled money, newest first, always including this year.
 * @param {{settledOn?: string|null, date: string}[]} records
 * @param {string} today
 * @returns {string[]}
 */
export function recordYears(records, today) {
  const years = new Set([today.slice(0, 4)]);

  for (const record of records) years.add((record.settledOn ?? record.date).slice(0, 4));

  return [...years].sort().reverse();
}

/** The filter value for records without tags. Tags never start with "#", so it cannot clash with one. */
export const UNTAGGED = '#untagged';

/**
 * The tag filter's choices: All tags first, ticked when no tag is chosen, then each tag in use and Untagged. A chosen
 * tag that no record carries any more is dropped from `active`, so it stops filtering.
 * @param {string[]} tags Tags in use, in the order to list them.
 * @param {string[]} chosen Chosen tag keys.
 * @returns {{options: {value: string, label: string, checked: boolean}[], active: {value: string, label: string}[]}}
 */
export function tagFilterOptions(tags, chosen) {
  const choices = [...tags.map(tag => ({ value: tagKey(tag), label: `#${tag}` })), { value: UNTAGGED, label: 'Untagged' }];
  const active = choices.filter(choice => chosen.includes(choice.value));

  return {
    options: [{ value: '', label: 'All tags', checked: !active.length }, ...choices.map(choice => ({ ...choice, checked: active.includes(choice) }))],
    active
  };
}

/**
 * Whether Upcoming says it shows this month and next: only with no year or month chosen and something listed.
 * @param {{filter: string, period: string, count: number}} options
 * @returns {boolean}
 */
export function upcomingHint({ filter, period, count }) {
  return filter === 'upcoming' && !period && count > 0;
}

/**
 * Records carrying any of the tags, matched by their case-insensitive keys; UNTAGGED among them also keeps
 * records without tags. No tags keeps every record.
 * @template {{tags?: string[]}} T
 * @param {T[]} records
 * @param {string[]} tags
 * @returns {T[]}
 */
export function withTags(records, tags) {
  if (!tags.length) return records;

  const keys = new Set(tags);

  return records.filter(record => record.tags?.length
    ? record.tags.some(item => keys.has(item.toLocaleLowerCase()))
    : keys.has(UNTAGGED));
}

/**
 * Unpaid entries as a person reads them: every overdue and one-time entry, but only the next date of
 * each schedule, so a weekly bill does not fill the list. Input is in date order.
 * @template {{date: string, seriesId: string|null}} T
 * @param {T[]} pending
 * @param {string} today
 * @returns {T[]}
 */
export function nextPerSchedule(pending, today) {
  const seen = new Set();

  return pending.filter(entry => {
    if (entry.date < today || !entry.seriesId) return true;
    if (seen.has(entry.seriesId)) return false;

    seen.add(entry.seriesId);

    return true;
  });
}

const rows = new WeakMap();

/**
 * One stable row object per record, list and day, so a keyed list skips rows that did not change
 * and still redraws date labels and late days when the day turns.
 */
function row(prefix, record, today, next = '') {
  let byPrefix = rows.get(record);

  if (!byPrefix) rows.set(record, byPrefix = {});
  if (byPrefix[prefix]?.today !== today || byPrefix[prefix].next !== next) byPrefix[prefix] = { key: `${prefix}:${record.id}`, record, today, next };

  return byPrefix[prefix];
}

const perYear = { weekly: 52n, biweekly: 26n, monthly: 12n };

/**
 * What a schedule costs a month on average: repeats that are not monthly are spread over the year.
 * @param {{amount: bigint|number, frequency: string, every?: number}} schedule
 * @returns {bigint}
 */
export function monthlyCost({ amount, frequency, every }) {
  if (frequency === 'days') return BigInt(amount) * 365n / (12n * BigInt(every));
  if (frequency === 'weeks') return BigInt(amount) * 52n / (12n * BigInt(every));
  if (frequency === 'months') return BigInt(amount) / BigInt(every);

  return BigInt(amount) * perYear[frequency] / 12n;
}

/** Spent and received totals of a group's records, optionally through a per-record amount. */
function totals(records, amount = record => BigInt(record.amount)) {
  return records.reduce((sum, record) => {
    sum[record.kind === 'income' ? 'received' : 'spent'] += amount(record);

    return sum;
  }, { spent: 0n, received: 0n });
}

/**
 * The first day Upcoming leaves out when no year or month is chosen: the first of the month after next.
 * @param {string} today
 * @returns {string}
 */
export function upcomingUntil(today) {
  return stepPeriod('month', periodStart('month', today), 2);
}

const emptyStates = {
  activity: ['activity', 'No activity yet', 'Add an expense or income to start your ledger.'],
  income: ['activity', 'No activity yet', 'No income has been recorded.'],
  expense: ['activity', 'No activity yet', 'No expenses have been recorded.'],
  upcoming: ['upcoming', 'Nothing upcoming', 'Entries with future dates appear here.'],
  recurring: ['recurring', 'No recurring schedules', 'Choose a repeat option when you add an entry.']
};

/**
 * The ledger list as keyed groups of keyed rows, the result count and the empty state to show.
 * Activity groups by month, Upcoming by Overdue and then each month with every date due in it, Recurring by
 * active bills and income together in the order they are next due, then stopped schedules by name.
 * @param {import('../domain/records.js').Ledger} ledger
 * @param {{pending: any[], history: any[]}} view
 * @param {{today: string, filter: string, search: string, kind: string, tags: string[], period?: string}} options
 *   `period` is "YYYY" or "YYYY-MM" to keep one year or month.
 */
export function ledgerListing(ledger, view, { today, filter, search, kind, tags, period = '' }) {
  let groups;

  if (filter === 'upcoming') {
    // Without a chosen year or month, Upcoming covers what is overdue, this month and next month.
    const until = upcomingUntil(today);
    const inPeriod = view.pending.filter(entry => period ? entry.date.startsWith(period) : entry.date < until);
    const items = searchRecords(withTags(inPeriod, tags), search);
    const group = (key, title, entries) => ({ key, type: 'pending', title, ...totals(entries), rows: entries.map(entry => row('u', entry, today)) });
    const months = new Map();

    for (const entry of items) {
      if (entry.date < today) continue;

      const month = entry.date.slice(0, 7);

      if (!months.has(month)) months.set(month, []);

      months.get(month).push(entry);
    }

    groups = [
      group('u:overdue', 'Overdue', items.filter(entry => entry.date < today)),
      ...[...months].map(([month, entries]) => group(`u:${month}`, monthLabel.format(new Date(`${month}-01`)), entries))
    ];
  } else if (filter === 'recurring') {
    const schedules = [...searchRecords(withTags(ledger.schedules, tags), search)].sort((a, b) => entryName(a).localeCompare(entryName(b)));
    // The next unpaid date of each schedule, overdue ones included.
    const next = new Map();

    for (const entry of view.pending) {
      if (entry.seriesId && !(next.get(entry.seriesId) <= entry.date)) next.set(entry.seriesId, entry.date);
    }

    // Active schedules come in the order they are next due; one with no unpaid date left goes last. Stopped ones stay A to Z.
    const byNext = (a, b) => (next.get(a.id) ?? '9999-12-31').localeCompare(next.get(b.id) ?? '9999-12-31');
    const running = schedules.filter(schedule => !schedule.paused && !(schedule.endsOn && schedule.endsOn < today)).sort(byNext);
    const group = (key, title, items, perMonth) => ({
      key, type: 'schedule', title, perMonth, ...(perMonth ? totals(items, monthlyCost) : {}),
      rows: items.map(schedule => row('s', schedule, today, next.get(schedule.id) ?? ''))
    });

    groups = [
      // Bills and income in one list, so the heading sets what goes out a month beside what comes in.
      group('h:active', 'Active', running, true),
      // Ended schedules sit here too, marked "Ended" on their row, until they are deleted.
      group('h:stopped', 'Paused', schedules.filter(schedule => !running.includes(schedule)), false)
    ];
  } else {
    const history = view.history.filter(entry => entry.settledOn.startsWith(period) && (kind === 'all' || entry.kind === kind));
    const entries = searchRecords(withTags(history, tags), search);

    groups = groupByMonth(entries).map(({ month, spent, received, entries: items }) => ({
      key: `m:${month}`, type: 'record', title: monthLabel.format(new Date(`${month}-01`)), month, spent, received,
      rows: items.map(entry => row('a', entry, today))
    }));
  }

  groups = groups.filter(group => group.rows.length);
  const count = groups.reduce((total, group) => total + group.rows.length, 0);
  const filtered = Boolean(search.trim() || tags.length || (period && filter !== 'recurring'));

  const empty = count ? null : filtered
    ? ['search', 'No matching entries', tags.length || period ? 'Try a different search or filter.' : 'Try a different search.']
    : emptyStates[filter === 'activity' && kind !== 'all' ? kind : filter];

  return { count, groups, empty: empty && { key: empty.join('|'), symbol: empty[0], title: empty[1], text: empty[2] } };
}

/**
 * How many choices differ from Activity with everything, and a short summary of them. The type applies to Activity only.
 * The chosen tags count as one choice; past two, the summary names the first and how many more.
 * The year or month applies to Activity and Upcoming only.
 * @param {{filter: string, kind: string, tagLabels: string[], periodLabel?: string}} options
 * @returns {{count: number, summary: string}}
 */
export function filterSummary({ filter, kind, tagLabels, periodLabel = '' }) {
  const parts = [
    filter === 'upcoming' ? 'Upcoming' : filter === 'recurring' ? 'Recurring' : '',
    filter === 'activity' && kind !== 'all' ? (kind === 'income' ? 'Income' : 'Expenses') : '',
    filter === 'recurring' ? '' : periodLabel,
    tagLabels.length ? tagsLabel(tagLabels) : ''
  ].filter(Boolean);

  return { count: parts.length, summary: parts.join(' · ') };
}
