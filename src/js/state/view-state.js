import { daysBetween, localToday, periodStart, stepPeriod } from '../domain/dates.js';
import { isFiltering, matchesFilter, tagLabel } from '../domain/filters.js';
import { changedFields } from '../domain/history.js';
import { formatMoney } from '../domain/money.js';
import { frequencyLabel, tagKey } from '../domain/records.js';
import { findTransaction } from '../domain/recurrence.js';

export { UNTAGGED } from '../domain/filters.js';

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

/**
 * Whether Upcoming says it shows this month and next: only with no year or month chosen and something listed.
 * @param {{filter: string, period: string, count: number}} options
 * @returns {boolean}
 */
export function upcomingHint({ filter, period, count }) {
  return filter === 'upcoming' && !period && count > 0;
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

/** A change row's target is read afresh each time, and a schedule's unsaved date is a new object every time: compare it by identity and version. */
const sameTarget = (a, b) => a === b || (a && b && a.id === b.id && a.version === b.version && a.status === b.status);

/**
 * One stable row object per record and list, so a keyed list skips rows that did not change and still redraws
 * labels when the day turns. `type` is record, pending or schedule. `date` is shown in the row only where no day
 * header above it says it (the Home cards); `next` is a schedule's next unpaid date, `occurrence` that date's
 * transaction (so a Recurring row can mark it paid and open it), and `balance` the cash right after a recorded transaction.
 * A change row's `record` is the change and its `target` the transaction or schedule it opens, or null once that is gone.
 * @param {'record'|'pending'|'schedule'|'change'} type
 * @param {any} record
 * @param {string} today
 * @param {{date?: string, next?: string, occurrence?: any, balance?: bigint|null, target?: any}} [details]
 */
export function listRow(type, record, today, { date = '', next = '', occurrence = null, balance = null, target = null } = {}) {
  const slot = `${type}${date ? ':dated' : ''}`;
  let bySlot = rows.get(record);
  const kept = bySlot?.[slot];

  if (!bySlot) rows.set(record, bySlot = {});
  if (kept?.today !== today || kept.date !== date || kept.next !== next || kept.occurrence !== occurrence || kept.balance !== balance || !sameTarget(kept.target, target)) {
    bySlot[slot] = { key: `${type}:${record.id}`, type, record, today, date, next, occurrence, balance, target };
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
  recurring: ['recurring', 'No recurring schedules', 'Choose a repeat option when you add a transaction.'],
  changes: ['history', 'No changes yet', 'Adding, editing, paying and deleting transactions and schedules shows here.']
};

/**
 * The book list as keyed sections of keyed days of keyed rows, the result count and the empty state to show.
 * Activity and Upcoming group by month, then day (Upcoming puts Overdue first and lists every date due); Recurring
 * groups active bills and income together in the order they are next due, then stopped schedules by name, each in
 * one untitled day. Changes lists the book's history newest first by the day each change was made; its period, search
 * and tags apply to the change's record as it was saved.
 * @param {import('../domain/records.js').Book} book
 * @param {{pending: any[], history: any[], balances?: Map<string, bigint>}} view
 * @param {{today: string, filter: string, search: string, kind: string, tagFilter?: import('../domain/filters.js').TagFilter,
 *   period?: string}} options `period` is "YYYY" or "YYYY-MM" to keep one year or month; `tagFilter` keeps the
 *   records it matches.
 */
export function transactionListing(book, view, { today, filter, search, kind, tagFilter, period = '' }) {
  const byTag = isFiltering(tagFilter);
  const passes = matchesFilter(tagFilter);
  const tagged = records => byTag ? records.filter(passes) : records;
  let groups;

  if (filter === 'upcoming') {
    // Without a chosen year or month, Upcoming covers what is overdue, this month and next month.
    const until = upcomingUntil(today);
    const inPeriod = view.pending.filter(transaction => period ? transaction.date.startsWith(period) : transaction.date < until);
    const items = searchRecords(tagged(inPeriod), search);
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
    const schedules = [...searchRecords(tagged(book.schedules), search)].sort((a, b) => transactionName(a).localeCompare(transactionName(b)));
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
  } else if (filter === 'changes') {
    const changes = (book.changes ?? []).toReversed().filter(change => changeDate(change).startsWith(period));
    const shown = searchRecords(tagged(changes.map(changeRecord)), search);
    // A day of changes has no total to show: the same amount can be changed several times.
    const untotaled = group => ({ ...group, spent: 0n, received: 0n, days: group.days.map(day => ({ ...day, spent: 0n, received: 0n })) });

    groups = sectionsByDay(shown, {
      prefix: 'c', dateOf: record => changeDate(record.change), sectionOf: date => date.slice(0, 7), sectionTitle: monthTitle, dayTitle: date => dayLabel(date, today),
      rowOf: record => listRow('change', record.change, today, { target: changeTarget(book, record.change, today) })
    }).map(untotaled);
  } else {
    const history = view.history.filter(transaction => transaction.settledOn.startsWith(period) && (kind === 'all' || transaction.kind === kind));

    groups = sectionsByDay(searchRecords(tagged(history), search), {
      prefix: 'a', dateOf: transaction => transaction.settledOn, sectionOf: date => date.slice(0, 7), sectionTitle: monthTitle,
      dayTitle: date => dayLabel(date, today), rowOf: transaction => listRow('record', transaction, today, { balance: view.balances?.get(transaction.id) ?? null })
    });
  }

  groups = groups.filter(group => group.days.some(day => day.rows.length));
  const count = groups.reduce((total, group) => total + group.days.reduce((sum, day) => sum + day.rows.length, 0), 0);
  const filtered = Boolean(search.trim() || byTag || (period && filter !== 'recurring'));

  const empty = count ? null : filtered
    ? ['search', 'No matching transactions', byTag || period ? 'Try a different search or filter.' : 'Try a different search.']
    : emptyStates[filter === 'activity' && kind !== 'all' ? kind : filter];

  return { count, groups, empty: empty && { key: empty.join('|'), symbol: empty[0], title: empty[1], text: empty[2] } };
}

/**
 * How many choices differ from Activity with everything, and a short summary of them. The type applies to Activity only.
 * The chart row opened from Charts and each tag filter count as one choice each. The year or month applies to
 * Activity and Upcoming only.
 * @param {{filter: string, kind: string, filterLabels?: string[], chartLabel?: string, periodLabel?: string}} options
 * @returns {{count: number, summary: string}}
 */
export function filterSummary({ filter, kind, filterLabels = [], chartLabel = '', periodLabel = '' }) {
  const parts = [
    { upcoming: 'Upcoming', recurring: 'Recurring', changes: 'Changes' }[filter] ?? '',
    filter === 'activity' && kind !== 'all' ? (kind === 'income' ? 'Income' : 'Expenses') : '',
    filter === 'recurring' ? '' : periodLabel,
    chartLabel,
    ...filterLabels
  ].filter(Boolean);

  return { count: parts.length, summary: parts.join(' · ') };
}

/**
 * Rows for a list of tags shown as removable chips: a stable key, the tag and how it reads.
 * @param {string[]} tags
 * @returns {{key: string, tag: string, label: string}[]}
 */
export function tagRows(tags) {
  return tags.map(tag => ({ key: tagKey(tag), tag, label: tagLabel(tag) }));
}

/**
 * The tags an Add tag menu offers: the given ones not taken yet whose label contains the search, ignoring case.
 * @param {string[]} tags
 * @param {Set<string>} taken Tag keys already used.
 * @param {string} search
 * @returns {{key: string, tag: string, label: string}[]}
 */
export function tagChoices(tags, taken, search) {
  const query = search.trim().toLocaleLowerCase().replace(/^#/, '');

  return tagRows(tags.filter(tag => !taken.has(tagKey(tag)))).filter(row => !query || row.label.toLocaleLowerCase().replace(/^#/, '').includes(query));
}

/**
 * The local date a change was made, which the Changes list groups and filters by.
 * @param {{at: string}} change
 * @returns {string}
 */
export function changeDate(change) {
  return localToday(new Date(change.at));
}

/** A change as the record it was saved as, so search and the tag filter read it like any row; it carries the change. */
function changeRecord(change) {
  return { ...(change.after ?? change.before), id: change.id, change };
}

/**
 * What a change row opens: its transaction or schedule as it is now, or null once it was deleted or the date removed.
 * @param {import('../domain/records.js').Book} book
 * @param {import('../domain/history.js').Change} change
 * @param {string} today
 * @returns {any}
 */
export function changeTarget(book, change, today) {
  if (change.record === 'schedule') return book.schedules.find(item => item.id === change.recordId) ?? null;

  const transaction = findTransaction(book, change.recordId, today);

  return transaction && transaction.status !== 'skipped' ? transaction : null;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * The time of day a change was made, e.g. "9:41 AM".
 * @param {{at: string}} change
 * @returns {string}
 */
export function changeTime(change) {
  return timeFormat.format(new Date(change.at));
}

const actionTitles = {
  transaction: {
    added: () => 'Added', edited: () => 'Edited', paid: kind => kind === 'income' ? 'Marked received' : 'Marked paid',
    unpaid: kind => kind === 'income' ? 'Receipt undone' : 'Payment undone', skipped: () => 'Date removed', deleted: () => 'Deleted'
  },
  schedule: { added: () => 'Schedule added', edited: () => 'Schedule edited', deleted: () => 'Schedule deleted' }
};

const actionTones = { added: 'positive', paid: 'positive', deleted: 'negative', skipped: 'negative' };

/** The order fields read in, the same in every change, and what each is called. */
const transactionRows = [['amount', 'Amount'], ['status', 'Status'], ['date', 'Date'], ['description', 'Description'], ['tags', 'Tags']];
const scheduleRows = [
  ['amount', 'Amount'], ['repeat', 'Repeats'], ['anchor', 'First date'], ['endsOn', 'Repeats through'], ['autopay', 'Autopay'],
  ['paused', 'Status'], ['description', 'Description'], ['tags', 'Tags']
];

/** Each field of a saved record as text, keyed by row: the same words wherever a change shows it. */
function shownFields(record, kind, schedule, currency, today) {
  const date = value => value ? dateLabel(value, today) : 'None';
  const text = {
    amount: formatMoney(record.amount, currency),
    description: record.description || 'None',
    tags: record.tags?.length ? record.tags.map(tag => `#${tag}`).join(' ') : 'None'
  };

  if (schedule) {
    return {
      ...text, repeat: frequencyLabel(record), anchor: date(record.anchor), endsOn: date(record.endsOn),
      autopay: record.autopay ? 'On' : 'Off', paused: record.paused ? 'Paused' : 'Running'
    };
  }

  const paid = kind === 'income' ? 'Received' : 'Paid';
  const status = { posted: `${paid} ${date(record.settledOn)}`, pending: 'Unpaid', skipped: 'Removed' }[record.status] ?? '';

  return { ...text, status, date: date(record.date) };
}

/**
 * A change in words, the same shape for every kind of change: what happened, then a row for each field it touched
 * with the value before and after. An added or deleted record lists every field it has, with one value.
 * @param {import('../domain/history.js').Change} change
 * @param {string} currency
 * @param {string} today
 * @returns {{title: string, tone: string, fields: {label: string, before: string|null, after: string|null}[]}}
 */
export function describeChange(change, currency, today) {
  const record = change.after ?? change.before;
  const schedule = change.record === 'schedule';
  const title = actionTitles[change.record][change.action]?.(record.kind) ?? 'Changed';
  const before = change.before && shownFields(change.before, record.kind, schedule, currency, today);
  const after = change.after && shownFields(change.after, record.kind, schedule, currency, today);
  const rows = schedule ? scheduleRows : transactionRows;
  // A paid date says when in its status, so its own date only shows while it is unpaid.
  const hidden = key => !schedule && key === 'date' && record.status === 'posted' && (!change.before || !change.after);
  // An added or deleted record leaves out fields it never set.
  const unset = { description: 'None', tags: 'None', endsOn: 'None', autopay: 'Off', paused: 'Running' };
  const empty = key => (before ?? after)[key] === unset[key];

  if (!before || !after) {
    const one = before ?? after;

    return { title, tone: actionTones[change.action] ?? 'neutral', fields: rows.filter(([key]) => !hidden(key) && !empty(key)).map(([key, label]) => ({ label, before: null, after: one[key] })) };
  }

  const fields = rows.filter(([key]) => before[key] !== after[key]).map(([key, label]) => ({ label, before: before[key], after: after[key] }));

  return { title, tone: actionTones[change.action] ?? 'neutral', fields };
}

/** What a Changes row says of an added or deleted record: its amount and when; the sheet lists the rest. */
const summaryLabels = new Set(['Amount', 'Status', 'Date', 'Repeats']);

/**
 * A change's fields on one line, as a Changes row shows them: "Amount $5.00 → $6.50 · Tags #Dining → #Work". An added or
 * deleted record says only its amount and when.
 * @param {{fields: {label: string, before: string|null, after: string|null}[]}} described
 * @returns {string}
 */
export function fieldsLine({ fields }) {
  const oneSided = fields.every(field => field.before === null);

  return fields.filter(field => !oneSided || summaryLabels.has(field.label))
    .map(({ label, before, after }) => before === null ? `${label} ${after}` : `${label} ${before} → ${after}`).join(' · ');
}

const dayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const yearDayTime = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * When a change was made, as its history entry heads it: "Today, 9:34 AM", "Yesterday, 6:10 PM", "Thu, Dec 24, 9:33 AM",
 * with the year for an earlier year.
 * @param {{at: string}} change
 * @param {string} today
 * @returns {string}
 */
export function changeWhen(change, today) {
  const date = changeDate(change);
  const named = ({ 0: 'Today', [-1]: 'Yesterday' })[daysBetween(today, date)];

  if (named) return `${named}, ${changeTime(change)}`;

  return (date.slice(0, 4) === today.slice(0, 4) ? dayTime : yearDayTime).format(new Date(change.at));
}

/**
 * The history a record's sheet shows, newest first: each change, then, when the record was saved before history was
 * kept, its values as the oldest tracked change found them (for a date, its schedule's when that changed first), so the
 * list starts from how the record began.
 * @param {import('../domain/history.js').Change[]} changes The record's changes, newest first.
 * @param {string} currency
 * @param {string} today
 * @returns {{key: string, when: string, title: string, tone: string, fields: {label: string, before: string|null, after: string|null}[]}[]}
 */
export function historyEntries(changes, currency, today) {
  const entries = changes.map(change => ({ key: change.id, when: changeWhen(change, today), ...describeChange(change, currency, today) }));
  const first = changes.at(-1);

  if (first && first.action !== 'added' && first.before) {
    const start = describeChange({ ...first, action: 'added', after: first.before, before: null }, currency, today);

    entries.push({ key: 'start', when: 'Before history started', ...start, title: 'Saved as', tone: 'neutral' });
  }

  return entries;
}
