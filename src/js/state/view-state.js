import { daysBetween, periodStart, stepPeriod } from '../domain/dates.js';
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

/**
 * Split records, already in list order, into runs that share a key (a month, a day), each with exact spent and
 * received totals.
 * @template {{kind: string, amount: number|bigint}} T
 * @param {T[]} records
 * @param {(record: T) => string} keyOf
 * @returns {{key: string, spent: bigint, received: bigint, records: T[]}[]}
 */
export function groupRuns(records, keyOf) {
  const runs = [];

  for (const record of records) {
    const key = keyOf(record);
    let run = runs.at(-1);

    if (run?.key !== key) runs.push(run = { key, spent: 0n, received: 0n, records: [] });

    run.records.push(record);
    run[record.kind === 'income' ? 'received' : 'spent'] += BigInt(record.amount);
  }

  return runs;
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

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * A day header: "Today · Mon, Dec 8", "Tomorrow · Tue, Dec 9" or "Fri, Dec 5". The month header above it
 * carries the year.
 * @param {string} date
 * @param {string} today
 * @returns {string}
 */
export function dayLabel(date, today) {
  const named = ({ 0: 'Today', 1: 'Tomorrow', [-1]: 'Yesterday' })[daysBetween(today, date)];
  const day = dayFormat.format(new Date(date));

  return named ? `${named} · ${day}` : day;
}

/**
 * "1 day late", "3 days late".
 * @param {number} days
 * @returns {string}
 */
export function lateLabel(days) {
  return `${days} ${days === 1 ? 'day' : 'days'} late`;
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
 * @param {{description: string, kind: string, tags?: string[]}} transaction
 * @returns {string}
 */
export function transactionName(transaction) {
  return transaction.description || transaction.tags?.[0] || (transaction.kind === 'income' ? 'Income' : 'Expense');
}

/**
 * Tags as "#Groceries · #Amazon". A transaction with no description is named after its first tag, so that one is left out.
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

/** The filter value for a chart row opened from Charts. Like UNTAGGED, it cannot clash with a tag. */
export const CHART_ROW = '#chart-row';

/**
 * The tag filter's choices: All tags first, ticked when no tag is chosen, then the chart row opened from Charts (if
 * any), each tag in use and Untagged. A chosen tag that no record carries any more is dropped from `active`, so it
 * stops filtering.
 * @param {string[]} tags Tags in use, in the order to list them.
 * @param {string[]} chosen Chosen tag keys.
 * @param {{label: string}|null} [chartRow] The chart row opened from Charts, offered as a choice while it exists.
 * @returns {{options: {value: string, label: string, checked: boolean}[], active: {value: string, label: string}[]}}
 */
export function tagFilterOptions(tags, chosen, chartRow = null) {
  const choices = [
    ...(chartRow ? [{ value: CHART_ROW, label: chartRow.label }] : []),
    ...tags.map(tag => ({ value: tagKey(tag), label: `#${tag}` })), { value: UNTAGGED, label: 'Untagged' }
  ];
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
 * Unpaid transactions as a person reads them: every overdue and one-time transaction, but only the next date of
 * each schedule, so a weekly bill does not fill the list. Input is in date order.
 * @template {{date: string, seriesId: string|null}} T
 * @param {T[]} pending
 * @param {string} today
 * @returns {T[]}
 */
export function nextPerSchedule(pending, today) {
  const seen = new Set();

  return pending.filter(transaction => {
    if (transaction.date < today || !transaction.seriesId) return true;
    if (seen.has(transaction.seriesId)) return false;

    seen.add(transaction.seriesId);

    return true;
  });
}

const rows = new WeakMap();

/**
 * One stable row object per record and list, so a keyed list skips rows that did not change and still redraws
 * labels when the day turns. `type` is record, pending or schedule. `date` is shown in the row only where no day
 * header above it says it (the Home cards); `next` is a schedule's next unpaid date, `occurrence` that date's
 * transaction (so a Recurring row can mark it paid and open it), and `balance` the cash right after a recorded transaction.
 * @param {'record'|'pending'|'schedule'} type
 * @param {any} record
 * @param {string} today
 * @param {{date?: string, next?: string, occurrence?: any, balance?: bigint|null}} [details]
 */
export function listRow(type, record, today, { date = '', next = '', occurrence = null, balance = null } = {}) {
  const slot = `${type}${date ? ':dated' : ''}`;
  let bySlot = rows.get(record);
  const kept = bySlot?.[slot];

  if (!bySlot) rows.set(record, bySlot = {});
  if (kept?.today !== today || kept.date !== date || kept.next !== next || kept.occurrence !== occurrence || kept.balance !== balance) {
    bySlot[slot] = { key: `${type}:${record.id}`, type, record, today, date, next, occurrence, balance };
  }

  return bySlot[slot];
}

/**
 * Sections of days of rows, the one shape Activity and Upcoming share so both draw a month header and a day
 * header the same way. Records must already be in list order.
 */
function sectionsByDay(records, { prefix, dateOf, sectionOf, sectionTitle, dayTitle, rowOf }) {
  return groupRuns(records, record => sectionOf(dateOf(record))).map(section => ({
    key: `${prefix}:${section.key}`, title: sectionTitle(section.key), spent: section.spent, received: section.received,
    days: groupRuns(section.records, dateOf).map(day => ({
      key: `${prefix}:${section.key}:${day.key}`, title: dayTitle(day.key), spent: day.spent, received: day.received, rows: day.records.map(rowOf)
    }))
  }));
}

const monthTitle = month => monthLabel.format(new Date(`${month}-01`));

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
  activity: ['activity', 'No activity yet', 'Add an expense or income to get started.'],
  income: ['activity', 'No activity yet', 'No income has been recorded.'],
  expense: ['activity', 'No activity yet', 'No expenses have been recorded.'],
  upcoming: ['upcoming', 'Nothing upcoming', 'Transactions with future dates appear here.'],
  recurring: ['recurring', 'No recurring schedules', 'Choose a repeat option when you add a transaction.']
};

/**
 * The book list as keyed sections of keyed days of keyed rows, the result count and the empty state to show.
 * Activity and Upcoming group by month, then day (Upcoming puts Overdue first and lists every date due); Recurring
 * groups active bills and income together in the order they are next due, then stopped schedules by name, each in
 * one untitled day.
 * @param {import('../domain/records.js').Book} book
 * @param {{pending: any[], history: any[], balances?: Map<string, bigint>}} view
 * @param {{today: string, filter: string, search: string, kind: string, tags: string[], period?: string}} options
 *   `period` is "YYYY" or "YYYY-MM" to keep one year or month.
 */
export function transactionListing(book, view, { today, filter, search, kind, tags, period = '' }) {
  let groups;

  if (filter === 'upcoming') {
    // Without a chosen year or month, Upcoming covers what is overdue, this month and next month.
    const until = upcomingUntil(today);
    const inPeriod = view.pending.filter(transaction => period ? transaction.date.startsWith(period) : transaction.date < until);
    const items = searchRecords(withTags(inPeriod, tags), search);
    const dated = (records, options) => sectionsByDay(records, {
      prefix: 'u', dateOf: transaction => transaction.date, rowOf: transaction => listRow('pending', transaction, today), ...options
    });

    groups = [
      ...dated(items.filter(transaction => transaction.date < today), {
        sectionOf: () => 'overdue', sectionTitle: () => 'Overdue',
        dayTitle: date => `${dayLabel(date, today)} · ${lateLabel(daysBetween(date, today))}`
      }),
      ...dated(items.filter(transaction => transaction.date >= today), {
        sectionOf: date => date.slice(0, 7), sectionTitle: monthTitle, dayTitle: date => dayLabel(date, today)
      })
    ];
  } else if (filter === 'recurring') {
    const schedules = [...searchRecords(withTags(book.schedules, tags), search)].sort((a, b) => transactionName(a).localeCompare(transactionName(b)));
    // The next unpaid date of each schedule, overdue ones included.
    const next = new Map();

    for (const transaction of view.pending) {
      if (transaction.seriesId && !(next.get(transaction.seriesId)?.date <= transaction.date)) next.set(transaction.seriesId, transaction);
    }

    // Active schedules come in the order they are next due; one with no unpaid date left goes last. Stopped ones stay A to Z.
    const byNext = (a, b) => (next.get(a.id)?.date ?? '9999-12-31').localeCompare(next.get(b.id)?.date ?? '9999-12-31');
    const running = schedules.filter(schedule => !schedule.paused && !(schedule.endsOn && schedule.endsOn < today)).sort(byNext);
    const group = (key, title, items, perMonth) => ({
      key, title, perMonth, ...(perMonth ? totals(items, monthlyCost) : {}),
      days: [{ key: `${key}:all`, title: '', rows: items.map(schedule => listRow('schedule', schedule, today, { next: next.get(schedule.id)?.date ?? '', occurrence: next.get(schedule.id) ?? null })) }]
    });

    groups = [
      // Bills and income in one list, so the heading sets what goes out a month beside what comes in.
      group('h:active', 'Active', running, true),
      // Ended schedules sit here too, marked "Ended" on their row, until they are deleted.
      group('h:stopped', 'Paused', schedules.filter(schedule => !running.includes(schedule)), false)
    ];
  } else {
    const history = view.history.filter(transaction => transaction.settledOn.startsWith(period) && (kind === 'all' || transaction.kind === kind));

    groups = sectionsByDay(searchRecords(withTags(history, tags), search), {
      prefix: 'a', dateOf: transaction => transaction.settledOn, sectionOf: date => date.slice(0, 7), sectionTitle: monthTitle,
      dayTitle: date => dayLabel(date, today), rowOf: transaction => listRow('record', transaction, today, { balance: view.balances?.get(transaction.id) ?? null })
    });
  }

  groups = groups.filter(group => group.days.some(day => day.rows.length));
  const count = groups.reduce((total, group) => total + group.days.reduce((sum, day) => sum + day.rows.length, 0), 0);
  const filtered = Boolean(search.trim() || tags.length || (period && filter !== 'recurring'));

  const empty = count ? null : filtered
    ? ['search', 'No matching transactions', tags.length || period ? 'Try a different search or filter.' : 'Try a different search.']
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
