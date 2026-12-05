import { countedTag } from '../domain/charts.js';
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
 * The description, then the first tag, then the type.
 * @param {{description: string, kind: string, tags?: string[]}} entry
 * @returns {string}
 */
export function entryName(entry) {
  return entry.description || entry.tags?.[0] || (entry.kind === 'income' ? 'Income' : 'Expense');
}

/**
 * Tags as "#Groceries · #Patel", leaving out a tag that already reads as the name.
 * @param {{description: string, kind: string, tags?: string[]}} record
 * @returns {string}
 */
export function tagDetail(record) {
  const name = entryName(record).toLocaleLowerCase();

  return (record.tags ?? []).filter(tag => tag.toLocaleLowerCase() !== name).map(tag => `#${tag}`).join(' · ');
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
 * and still redraws date labels and overdue badges when the day turns.
 */
function row(prefix, record, today) {
  let byPrefix = rows.get(record);

  if (!byPrefix) rows.set(record, byPrefix = {});
  if (byPrefix[prefix]?.today !== today) byPrefix[prefix] = { key: `${prefix}:${record.id}`, record, today };

  return byPrefix[prefix];
}

const emptyStates = {
  activity: ['activity', 'No activity yet', 'Add an expense or income to start your ledger.'],
  income: ['activity', 'No activity yet', 'No income has been recorded.'],
  expense: ['activity', 'No activity yet', 'No expenses have been recorded.'],
  upcoming: ['upcoming', 'Nothing upcoming', 'Entries with future dates appear here.'],
  recurring: ['recurring', 'No recurring schedules', 'Choose a repeat option when you add an entry.']
};

/**
 * One chart row opened in the Ledger: the chart's tags and rest choice, and the row's tag key ('' for the Other or
 * Untagged row). Its period is the Ledger's own year or month filter.
 * @typedef {{chart: {tags: string[], rest: string}, key: string}} ChartFocus
 */

/**
 * Whether a posted entry is one of the expenses a chart row counted, using the chart's own rule so the
 * Ledger total matches the row.
 * @param {{kind: string, settledOn: string|null, tags?: string[]}} entry
 * @param {ChartFocus} focus
 * @returns {boolean}
 */
export function countsToward(entry, { chart, key }) {
  if (entry.kind !== 'expense') return false;

  const tag = countedTag(entry, chart);

  return tag === undefined ? key === '' : tagKey(tag) === key;
}

/**
 * The ledger list as keyed groups of keyed rows, the result count and the empty state to show.
 * Activity groups by month, Upcoming by Overdue and Scheduled, Recurring is one untitled group.
 * @param {import('../domain/records.js').Ledger} ledger
 * @param {{pending: any[], history: any[]}} view
 * @param {{today: string, filter: string, search: string, kind: string, tags: string[], period?: string, focus?: ChartFocus|null}} options
 *   `period` is "YYYY" or "YYYY-MM" to keep one year or month. `focus` keeps the Activity expenses one chart row counted.
 */
export function ledgerListing(ledger, view, { today, filter, search, kind, tags, period = '', focus = null }) {
  let groups;

  if (filter === 'upcoming') {
    const items = searchRecords(withTags(nextPerSchedule(view.pending.filter(entry => entry.date.startsWith(period)), today), tags), search);

    groups = [
      { key: 'h:overdue', type: 'pending', title: 'Overdue', rows: items.filter(entry => entry.date < today).map(entry => row('u', entry, today)) },
      { key: 'h:scheduled', type: 'pending', title: 'Scheduled', rows: items.filter(entry => entry.date >= today).map(entry => row('u', entry, today)) }
    ];
  } else if (filter === 'recurring') {
    const schedules = [...searchRecords(withTags(ledger.schedules, tags), search)].sort((a, b) =>
      Number(a.paused) - Number(b.paused) || entryName(a).localeCompare(entryName(b)));

    groups = [{ key: 'h:recurring', type: 'schedule', title: '', rows: schedules.map(schedule => row('s', schedule, today)) }];
  } else {
    const history = view.history.filter(entry => entry.settledOn.startsWith(period) && (kind === 'all' || entry.kind === kind) && (!focus || countsToward(entry, focus)));
    const entries = searchRecords(withTags(history, tags), search);

    groups = groupByMonth(entries).map(({ month, spent, received, entries: items }) => ({
      key: `m:${month}`, type: 'record', title: monthLabel.format(new Date(`${month}-01`)), month, spent, received,
      rows: items.map(entry => row('a', entry, today))
    }));
  }

  groups = groups.filter(group => group.rows.length);
  const count = groups.reduce((total, group) => total + group.rows.length, 0);
  const filtered = Boolean(search.trim() || tags.length || focus || (period && filter !== 'recurring'));

  const empty = count ? null : filtered
    ? ['search', 'No matching entries', tags.length || period ? 'Try a different search or filter.' : 'Try a different search.']
    : emptyStates[filter === 'activity' && kind !== 'all' ? kind : filter];

  return { count, groups, empty: empty && { key: empty.join('|'), symbol: empty[0], title: empty[1], text: empty[2] } };
}

/**
 * How many choices differ from Activity with everything, and a short summary of them. The type applies to Activity only.
 * The chosen tags count as one choice; past two, the summary names the first and how many more.
 * The year or month applies to Activity and Upcoming only. An opened chart row comes first.
 * @param {{filter: string, kind: string, tagLabels: string[], periodLabel?: string, focusLabel?: string}} options
 * @returns {{count: number, summary: string}}
 */
export function filterSummary({ filter, kind, tagLabels, periodLabel = '', focusLabel = '' }) {
  const parts = [
    filter === 'activity' ? focusLabel : '',
    filter === 'upcoming' ? 'Upcoming' : filter === 'recurring' ? 'Recurring' : '',
    filter === 'activity' && kind !== 'all' ? (kind === 'income' ? 'Income' : 'Expenses') : '',
    filter === 'recurring' ? '' : periodLabel,
    tagLabels.length ? tagsLabel(tagLabels) : ''
  ].filter(Boolean);

  return { count: parts.length, summary: parts.join(' · ') };
}
