import assert from 'node:assert/strict';
import test from 'node:test';

import { dayLabel, filterSummary, groupRuns, transactionListing, nextPerSchedule, recordYears, tagsLabel, dateLabel, upcomingUntil, tagFilterOptions, upcomingHint, monthlyCost, withTags, CHART_ROW, UNTAGGED } from '../src/js/state/view-state.js';
import { transactionName, searchRecords, tagDetail } from '../src/js/state/view-state.js';
import { frequencyLabel } from '../src/js/domain/records.js';

const transaction = (id, kind, amount, settledOn) => ({ id, kind, amount, settledOn });

const byMonth = transactions => groupRuns(transactions, item => item.settledOn.slice(0, 7));
const rowsOf = group => group.days.flatMap(day => day.rows);

test('activity groups by settlement month, newest first, with exact totals per month', () => {
  const groups = byMonth([
    transaction('a', 'expense', 999_999_999_999, '2026-12-03'),
    transaction('b', 'expense', 999_999_999_999, '2026-12-01'),
    transaction('c', 'income', 500, '2026-12-01'),
    transaction('d', 'expense', 200, '2026-11-30'),
    transaction('e', 'income', 50, '2025-11-02')
  ]);

  assert.deepEqual(groups.map(({ key, spent, received, records }) => [key, spent, received, records.map(item => item.id)]), [
    ['2026-12', 1_999_999_999_998n, 500n, ['a', 'b', 'c']],
    ['2026-11', 200n, 0n, ['d']],
    ['2025-11', 0n, 50n, ['e']]
  ]);

  assert.deepEqual(byMonth([]), []);
});

test('upcoming keeps every overdue and one-time transaction but only the next date of each schedule', () => {
  const pending = [
    { id: 'late', date: '2026-12-01', seriesId: 'gym' },
    { id: 'gym-1', date: '2026-12-08', seriesId: 'gym' },
    { id: 'card', date: '2026-12-09', seriesId: null },
    { id: 'gym-2', date: '2026-12-15', seriesId: 'gym' },
    { id: 'rent-1', date: '2027-01-01', seriesId: 'rent' },
    { id: 'rent-2', date: '2027-02-01', seriesId: 'rent' }
  ];

  assert.deepEqual(nextPerSchedule(pending, '2026-12-03').map(transaction => transaction.id), ['late', 'gym-1', 'card', 'rent-1']);
  assert.deepEqual(nextPerSchedule([], '2026-12-03'), []);
});

test('the filter summary names a non-default view, a type on Activity only, and the tags as one choice', () => {
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [] }), { count: 0, summary: '' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', tagLabels: ['#Car'] }), { count: 2, summary: 'Expenses · #Car' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: ['#Car', 'Untagged'] }), { count: 1, summary: '#Car · Untagged' });
  assert.deepEqual(filterSummary({ filter: 'recurring', kind: 'all', tagLabels: ['#Car', '#EMI', '#Rent'] }), { count: 2, summary: 'Recurring · #Car +2' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'income', tagLabels: [] }), { count: 1, summary: 'Upcoming' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [], periodLabel: 'December 2026' }), { count: 1, summary: 'December 2026' });
});

test('every book view keeps records with any chosen tag', () => {
  const fuel = { id: 'fuel', kind: 'expense', amount: 4820, description: 'Fuel', tags: ['Car'], settledOn: '2026-11-21' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: ['Housing'], settledOn: '2026-12-01' };
  const cash = { id: 'cash', kind: 'expense', amount: 500, description: 'Cash', tags: [], settledOn: '2026-12-02' };
  const emi = { id: 'emi', kind: 'expense', amount: 38900, description: 'Car EMI', tags: ['EMI'], date: '2026-12-10', anchor: '2026-12-10', paused: false };
  const book = { schedules: [emi] };
  const view = { history: [cash, rent, fuel], pending: [emi] };
  const options = { today: '2026-12-03', search: '', kind: 'all' };
  const ids = listing => listing.groups.flatMap(group => rowsOf(group).map(row => row.record.id));

  assert.deepEqual(ids(transactionListing(book, view, { ...options, filter: 'activity', tags: ['car', '#untagged'] })), ['cash', 'fuel']);
  assert.deepEqual(ids(transactionListing(book, view, { ...options, filter: 'upcoming', tags: ['emi'] })), ['emi']);
  assert.deepEqual(ids(transactionListing(book, view, { ...options, filter: 'recurring', tags: ['car'] })), []);
  assert.equal(transactionListing(book, view, { ...options, filter: 'recurring', tags: ['car'] }).empty.text, 'Try a different search or filter.');
});

test('a year or month keeps Activity and Upcoming to that period and names it in the summary', () => {
  const fuel = { id: 'fuel', kind: 'expense', amount: 4820, description: 'Fuel', tags: ['Car'], settledOn: '2026-11-21', date: '2026-11-21' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: ['Housing'], settledOn: '2026-12-01', date: '2026-12-01' };
  const emi = { id: 'emi-1', kind: 'expense', amount: 38900, description: 'Car EMI', tags: ['EMI'], date: '2026-12-10', seriesId: 'emi' };
  const later = { ...emi, id: 'emi-2', date: '2027-01-10' };
  const view = { history: [rent, fuel], pending: [emi, later] };
  const options = { today: '2026-12-04', search: '', kind: 'all', tags: [] };
  const ids = listing => listing.groups.flatMap(group => rowsOf(group).map(row => row.record.id));

  assert.deepEqual(ids(transactionListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2026-11' })), ['fuel']);
  assert.deepEqual(ids(transactionListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2026' })), ['rent', 'fuel']);
  assert.deepEqual(ids(transactionListing({ schedules: [] }, view, { ...options, filter: 'upcoming', period: '2027-01' })), ['emi-2']);
  assert.equal(transactionListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2025' }).empty.text, 'Try a different search or filter.');
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [], periodLabel: 'November 2026' }), { count: 1, summary: 'November 2026' });
  assert.deepEqual(filterSummary({ filter: 'recurring', kind: 'all', tagLabels: [], periodLabel: '2026' }), { count: 1, summary: 'Recurring' });
  assert.deepEqual(recordYears([...view.history, ...view.pending], '2026-12-04'), ['2027', '2026']);
  assert.equal(tagsLabel([]), 'All tags');
});


test('Upcoming lists overdue, then each month with every date due in it, and Recurring lists active bills and income together with monthly totals, then stopped schedules', () => {
  const pending = (id, kind, amount, date, seriesId = null) => ({ id, kind, amount, date, seriesId, description: id, tags: [] });
  const view = { history: [], pending: [pending('late', 'expense', 500, '2026-12-01'), pending('emi', 'expense', 38900, '2026-12-10', 's-emi'), pending('pay', 'income', 412500, '2026-12-15', 's-pay'), pending('emi-2', 'expense', 38900, '2027-01-10', 's-emi')] };
  const options = { today: '2026-12-04', search: '', kind: 'all', tags: [] };
  const titles = listing => listing.groups.map(group => [group.title, group.spent, group.received, rowsOf(group).map(row => row.record.id)]);

  const upcoming = transactionListing({ schedules: [] }, view, { ...options, filter: 'upcoming' });

  assert.deepEqual(titles(upcoming), [
    ['Overdue', 500n, 0n, ['late']],
    ['December 2026', 38900n, 412500n, ['emi', 'pay']],
    ['January 2027', 38900n, 0n, ['emi-2']]
  ]);
  // Each day gets its own heading and totals; an overdue day says how late it is.
  assert.deepEqual(upcoming.groups.flatMap(group => group.days.map(day => [day.title, day.spent, day.received])), [
    [`${dayLabel('2026-12-01', options.today)} · 3 days late`, 500n, 0n],
    [dayLabel('2026-12-10', options.today), 38900n, 0n],
    [dayLabel('2026-12-15', options.today), 0n, 412500n],
    [dayLabel('2027-01-10', options.today), 38900n, 0n]
  ]);

  const schedule = (id, kind, amount, frequency, extra = {}) => ({ id, kind, amount, frequency, description: id, tags: [], paused: false, endsOn: null, ...extra });
  const book = { schedules: [schedule('s-emi', 'expense', 38900, 'monthly'), schedule('s-gym', 'expense', 1000, 'weekly'), schedule('s-pay', 'income', 412500, 'biweekly'), schedule('s-old', 'expense', 999, 'monthly', { endsOn: '2026-11-01' }), schedule('s-tv', 'expense', 1549, 'monthly', { paused: true })] };
  const recurring = transactionListing(book, view, { ...options, filter: 'recurring' });

  // Weekly 10.00 is 43.33 a month; every 2 weeks 4,125.00 is 8,937.50.
  assert.deepEqual(recurring.groups.map(group => [group.title, group.spent, group.received, rowsOf(group).map(row => [row.record.id, row.next])]), [
    ['Active', 38900n + 4333n, 893750n, [['s-emi', '2026-12-10'], ['s-pay', '2026-12-15'], ['s-gym', '']]],
    ['Paused', undefined, undefined, [['s-old', ''], ['s-tv', '']]]
  ]);
  // Each row carries its next unpaid date's transaction, so the row can mark that date paid and open it.
  assert.deepEqual(rowsOf(recurring.groups[0]).map(row => row.occurrence?.id ?? null), ['emi', 'pay', null]);
  assert.equal(monthlyCost({ amount: 1000, frequency: 'weekly' }), 4333n);
});

test('a date shows its year only when it is not in the current year', () => {
  assert.doesNotMatch(dateLabel('2026-03-05', '2026-12-04'), /2026/);
  assert.match(dateLabel('2025-12-31', '2026-01-01'), /2025/);
  assert.match(dateLabel('2027-01-01', '2026-12-31'), /2027/);
  assert.match(dateLabel('2026-03-05', '2026-12-04'), /5/);
});

test('tag details skip the first tag when it already names a description-less transaction', () => {
  assert.equal(tagDetail({ description: 'Fuel', kind: 'expense', tags: ['Car', 'Transport'] }), '#Car · #Transport');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: ['Car', 'Transport'] }), '#Transport');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: ['Car'] }), '');
  assert.equal(tagDetail({ description: 'Fuel', kind: 'expense' }), '');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: [] }), '');
  assert.equal(transactionName({ description: '', kind: 'income' }), 'Income');
  assert.equal(transactionName({ description: '', kind: 'expense', tags: [] }), 'Expense');
  assert.equal(transactionName({ description: '', kind: 'expense', tags: ['Car'] }), 'Car');
});

test('Activity keeps only the chosen type, and each empty result says what to change', () => {
  const pay = { id: 'pay', kind: 'income', amount: 412500, description: 'Pay', tags: [], settledOn: '2026-12-01' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: [], settledOn: '2026-12-02' };
  const view = { history: [rent, pay], pending: [] };
  const book = { schedules: [] };
  const options = { today: '2026-12-04', filter: 'activity', search: '', kind: 'all', tags: [] };
  const ids = listing => listing.groups.flatMap(group => rowsOf(group).map(row => row.record.id));

  assert.deepEqual(ids(transactionListing(book, view, options)), ['rent', 'pay']);
  assert.deepEqual(ids(transactionListing(book, view, { ...options, kind: 'income' })), ['pay']);
  assert.deepEqual(ids(transactionListing(book, view, { ...options, kind: 'expense' })), ['rent']);

  const none = { history: [], pending: [] };

  assert.equal(transactionListing(book, none, options).empty.text, 'Add an expense or income to get started.');
  assert.equal(transactionListing(book, none, { ...options, kind: 'income' }).empty.text, 'No income has been recorded.');
  assert.equal(transactionListing(book, none, { ...options, kind: 'expense' }).empty.text, 'No expenses have been recorded.');
  assert.equal(transactionListing(book, none, { ...options, filter: 'upcoming' }).empty.title, 'Nothing upcoming');
  assert.equal(transactionListing(book, none, { ...options, filter: 'recurring' }).empty.title, 'No recurring schedules');
  assert.equal(transactionListing(book, none, options).count, 0);
  assert.equal(transactionListing(book, none, options).empty.key, 'activity|No activity yet|Add an expense or income to get started.');

  // A search with no match asks for a different search; with a type but no search it is still the type's empty state.
  assert.equal(transactionListing(book, view, { ...options, search: 'zzz' }).empty.text, 'Try a different search.');
  assert.equal(transactionListing(book, view, { ...options, search: '   ' }).count, 2);
  assert.equal(transactionListing(book, view, { ...options, kind: 'income', search: 'rent' }).empty.title, 'No matching transactions');
  assert.equal(transactionListing(book, view, { ...options, tags: ['Car'] }).empty.text, 'Try a different search or filter.');
  assert.equal(transactionListing(book, view, { ...options, period: '2025' }).empty.text, 'Try a different search or filter.');
  assert.equal(transactionListing(book, view, { ...options, period: '2026-12', kind: 'income' }).count, 1);
});

test('the filter summary names the type on Activity only', () => {
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'income', tagLabels: [] }), { count: 1, summary: 'Income' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', tagLabels: [] }), { count: 1, summary: 'Expenses' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [] }), { count: 0, summary: '' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'income', tagLabels: [] }), { count: 1, summary: 'Upcoming' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'all', tagLabels: ['Car'], periodLabel: '2026' }), { count: 3, summary: 'Upcoming · 2026 · Car' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'income', tagLabels: ['Car'], periodLabel: 'May 2026' }), { count: 3, summary: 'Income · May 2026 · Car' });
});

const pendingTransaction = (id, kind, amount, date, extra = {}) => ({ id, kind, amount, date, seriesId: null, description: id, tags: [], ...extra });
const listedIds = listing => listing.groups.flatMap(group => rowsOf(group).map(row => row.record.id));
const listOptions = { today: '2026-12-04', search: '', kind: 'all', tags: [] };

test('a weekly, every-2-weeks and monthly schedule cost a month by the year divided by twelve, rounded down to the cent', () => {
  assert.equal(monthlyCost({ amount: 1000, frequency: 'weekly' }), 4333n);
  assert.equal(monthlyCost({ amount: 1000, frequency: 'biweekly' }), 2166n);
  assert.equal(monthlyCost({ amount: 1000, frequency: 'monthly' }), 1000n);
  assert.equal(monthlyCost({ amount: 1001, frequency: 'weekly' }), 4337n);
  assert.equal(monthlyCost({ amount: 1, frequency: 'weekly' }), 4n);
  assert.equal(monthlyCost({ amount: 1, frequency: 'biweekly' }), 2n);
  assert.equal(monthlyCost({ amount: 1, frequency: 'monthly' }), 1n);
  assert.equal(monthlyCost({ amount: 999_999_999_999, frequency: 'weekly' }), 4_333_333_333_329n);
  assert.equal(monthlyCost({ amount: 999_999_999_999n * 1000n, frequency: 'weekly' }), 999_999_999_999_000n * 52n / 12n);
});

test('Upcoming narrowed by a tag, Untagged, a search and a month shows exactly what matches all of them', () => {
  const pending = [
    pendingTransaction('rent', 'expense', 100, '2026-12-10', { tags: ['Housing'] }),
    pendingTransaction('cash', 'expense', 100, '2026-12-11'),
    pendingTransaction('fuel', 'expense', 100, '2026-12-12', { tags: ['Car'], description: 'Fuel top up' }),
    pendingTransaction('jan', 'expense', 100, '2027-01-12', { tags: ['Car'], description: 'Fuel' })
  ];

  const view = { history: [], pending };
  const run = changes => listedIds(transactionListing({ schedules: [] }, view, { ...listOptions, filter: 'upcoming', ...changes }));

  assert.deepEqual(run({ tags: ['car', UNTAGGED] }), ['cash', 'fuel', 'jan']);
  assert.deepEqual(run({ tags: ['car', UNTAGGED], period: '2026-12' }), ['cash', 'fuel']);
  assert.deepEqual(run({ tags: ['car', UNTAGGED], period: '2026-12', search: 'FUEL' }), ['fuel']);
  assert.deepEqual(run({ tags: [UNTAGGED], search: 'fuel' }), []);
  assert.deepEqual(run({ period: '2027' }), ['jan']);
  assert.deepEqual(run({ search: 'housing' }), ['rent']);
});

test('Upcoming puts overdue first, then this month and next in date order, with no split at payday', () => {
  const pending = [
    pendingTransaction('old', 'expense', 100, '2026-11-20'),
    pendingTransaction('today', 'expense', 200, '2026-12-04'),
    pendingTransaction('payday-bill', 'expense', 300, '2026-12-15'),
    pendingTransaction('next', 'expense', 400, '2027-01-31'),
    pendingTransaction('far', 'expense', 500, '2027-02-01')
  ];

  const groups = transactionListing({ schedules: [] }, { history: [], pending }, { ...listOptions, filter: 'upcoming' }).groups;

  assert.deepEqual(groups.map(group => [group.key, rowsOf(group).map(row => row.record.id)]), [
    ['u:overdue', ['old']], ['u:2026-12', ['today', 'payday-bill']], ['u:2027-01', ['next']]
  ]);
  assert.equal(upcomingUntil('2026-12-04'), '2027-02-01');
  assert.equal(upcomingUntil('2026-11-30'), '2027-01-01');
});

test('Upcoming shows every date of a weekly schedule in the window, and a chosen month reaches past it without overdue dates', () => {
  const week = (id, date) => pendingTransaction(id, 'expense', 1000, date, { seriesId: 'gym' });
  const pending = [week('w0', '2026-11-27'), week('w1', '2026-12-04'), week('w2', '2026-12-11'), week('w3', '2027-01-29'), week('w4', '2027-02-05')];
  const run = changes => listedIds(transactionListing({ schedules: [] }, { history: [], pending }, { ...listOptions, filter: 'upcoming', ...changes }));

  assert.deepEqual(run({}), ['w0', 'w1', 'w2', 'w3']);
  assert.deepEqual(run({ period: '2027-02' }), ['w4']);
  assert.deepEqual(run({ period: '2027' }), ['w3', 'w4']);
});

test('Recurring keeps a schedule running on the day it ends and moves it to Paused, marked ended, the day after', () => {
  const schedule = (id, endsOn) => ({ id, kind: 'expense', amount: 100, frequency: 'monthly', description: id, tags: [], paused: false, endsOn });
  const book = { schedules: [schedule('ends-today', '2026-12-04'), schedule('ended-yesterday', '2026-12-03'), schedule('open', null)] };
  const groups = transactionListing(book, { history: [], pending: [] }, { ...listOptions, filter: 'recurring' }).groups;

  assert.deepEqual(groups.map(group => [group.key, rowsOf(group).map(row => row.record.id)]), [['h:active', ['ends-today', 'open']], ['h:stopped', ['ended-yesterday']]]);
});

test('Recurring lists running schedules by next date, overdue first and those with none left last, and stopped ones by name', () => {
  const schedule = (id, description, extra = {}) => ({ id, kind: 'expense', amount: 100, frequency: 'monthly', description, tags: [], paused: false, endsOn: null, ...extra });
  const book = { schedules: [schedule('z', 'Water'), schedule('a', 'gym'), schedule('m', 'Electric'), schedule('t', 'TV', { paused: true }), schedule('b', 'Bank', { paused: true })] };
  const pending = [
    pendingTransaction('r:z:1', 'expense', 100, '2026-11-01', { seriesId: 'z' }), pendingTransaction('r:z:2', 'expense', 100, '2026-12-01', { seriesId: 'z' }),
    pendingTransaction('r:m:1', 'expense', 100, '2026-12-20', { seriesId: 'm' })
  ];
  const groups = transactionListing(book, { history: [], pending }, { ...listOptions, filter: 'recurring' }).groups;

  assert.deepEqual(groups.map(group => rowsOf(group).map(row => [row.record.description, row.next])), [
    [['Water', '2026-11-01'], ['Electric', '2026-12-20'], ['gym', '']],
    [['Bank', ''], ['TV', '']]
  ]);
});

test('the next date of each schedule is the first one from today on, and today counts', () => {
  const pending = [
    pendingTransaction('a1', 'expense', 1, '2026-12-01', { seriesId: 'a' }),
    pendingTransaction('a2', 'expense', 1, '2026-12-04', { seriesId: 'a' }),
    pendingTransaction('a3', 'expense', 1, '2026-12-11', { seriesId: 'a' }),
    pendingTransaction('b1', 'expense', 1, '2026-12-08', { seriesId: 'b' }),
    pendingTransaction('one', 'expense', 1, '2026-12-09')
  ];

  assert.deepEqual(nextPerSchedule(pending, '2026-12-04').map(item => item.id), ['a1', 'a2', 'b1', 'one']);
});

test('a day heading names today, tomorrow and yesterday, and otherwise gives the weekday', () => {
  const today = '2026-12-08';

  assert.match(dayLabel(today, today), /^Today · /);
  assert.match(dayLabel('2026-12-09', today), /^Tomorrow · /);
  assert.match(dayLabel('2026-12-07', today), /^Yesterday · /);
  assert.equal(dayLabel('2026-12-15', today), new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date('2026-12-15')));
});

test('the same month in two years stays two groups, and a year boundary starts a new one', () => {
  const groups = byMonth([
    transaction('a', 'expense', 1, '2027-01-01'), transaction('b', 'expense', 2, '2026-12-31'),
    transaction('c', 'income', 3, '2026-01-15'), transaction('d', 'expense', 4, '2025-12-31'), transaction('e', 'expense', 5, '2025-01-01')
  ]);

  assert.deepEqual(groups.map(group => group.key), ['2027-01', '2026-12', '2026-01', '2025-12', '2025-01']);
  assert.deepEqual(groups.map(group => [group.spent, group.received]), [[1n, 0n], [2n, 0n], [0n, 3n], [4n, 0n], [5n, 0n]]);
});

test('record years use the day a payment was made, not the day it was due, and always include this year', () => {
  const paidLate = { settledOn: '2027-01-02', date: '2026-12-31' };
  const dueNextYear = { settledOn: null, date: '2028-03-01' };

  assert.deepEqual(recordYears([paidLate, dueNextYear], '2026-12-31'), ['2028', '2027', '2026']);
  assert.deepEqual(recordYears([], '2026-12-31'), ['2026']);
  assert.deepEqual(recordYears([{ settledOn: '2026-05-05', date: '2026-05-05' }, { settledOn: '2026-06-06', date: '2026-06-06' }], '2026-12-31'), ['2026']);
});

test('a filter summary names the first tag and how many more once three or more are chosen', () => {
  assert.equal(tagsLabel(['Car']), 'Car');
  assert.equal(tagsLabel(['Car', 'EMI']), 'Car · EMI');
  assert.equal(tagsLabel(['Car', 'EMI', 'Fuel']), 'Car +2');
  assert.equal(tagsLabel(['Car', 'EMI', 'Fuel', 'Tyres']), 'Car +3');
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', tagLabels: ['Car', 'EMI', 'Fuel'], periodLabel: '2026' }), { count: 3, summary: 'Expenses · 2026 · Car +2' });
});

test('searching Activity finds a payment by its settlement date, its type word or part of its description', () => {
  const history = [
    { id: 'a', kind: 'expense', amount: 1, description: 'Bus pass', tags: [], settledOn: '2026-12-03' },
    { id: 'b', kind: 'income', amount: 2, description: 'Refund', tags: [], settledOn: '2026-11-03' }
  ];

  const run = search => listedIds(transactionListing({ schedules: [] }, { history, pending: [] }, { ...listOptions, filter: 'activity', search }));

  assert.deepEqual(run('2026-12'), ['a']);
  assert.deepEqual(run('INCOME'), ['b']);
  assert.deepEqual(run('us pa'), ['a']);
  assert.deepEqual(run('2026-1'), ['a', 'b']);
});

test('tag filters match case-insensitively on records and never on a tag with a hash', () => {
  const records = [{ tags: ['Car'] }, { tags: ['CAR', 'Fuel'] }, { tags: [] }];

  assert.equal(withTags(records, ['car']).length, 2);
  assert.equal(withTags(records, ['#car']).length, 0);
  assert.equal(withTags(records, ['Car']).length, 0, 'filter keys are the lower-cased tags');
});

test('a moment shows its year and 12-hour time', async () => {
  const { momentLabel } = await import('../src/js/state/view-state.js');
  const label = momentLabel(new Date(2026, 11, 6, 20, 23));

  assert.match(label, /2026/);
  assert.match(label, /8:23\s?PM/i);
});

test('the tag filter lists All tags first, ticked only when no tag is chosen, and drops a chosen tag no record carries', () => {
  const none = tagFilterOptions(['Car', 'EMI'], []);

  assert.deepEqual(none.options.map(option => [option.value, option.label, option.checked]), [
    ['', 'All tags', true], ['car', '#Car', false], ['emi', '#EMI', false], [UNTAGGED, 'Untagged', false]
  ]);
  assert.deepEqual(none.active, []);

  const some = tagFilterOptions(['Car', 'EMI'], ['emi', UNTAGGED, 'gone']);

  assert.deepEqual(some.options.filter(option => option.checked).map(option => option.label), ['#EMI', 'Untagged']);
  assert.deepEqual(some.active.map(option => option.value), ['emi', UNTAGGED]);

  // Only a tag that is gone was chosen: nothing filters, so All tags is ticked again.
  assert.equal(tagFilterOptions(['Car'], ['gone']).options[0].checked, true);
  assert.deepEqual(tagFilterOptions([], []).options.map(option => option.label), ['All tags', 'Untagged']);
});

test('Upcoming says it shows this month and next only with no year or month chosen and something listed', () => {
  assert.equal(upcomingHint({ filter: 'upcoming', period: '', count: 3 }), true);
  assert.equal(upcomingHint({ filter: 'upcoming', period: '2027-01', count: 3 }), false);
  assert.equal(upcomingHint({ filter: 'upcoming', period: '2027', count: 3 }), false);
  assert.equal(upcomingHint({ filter: 'upcoming', period: '', count: 0 }), false);
  assert.equal(upcomingHint({ filter: 'activity', period: '', count: 3 }), false);
  assert.equal(upcomingHint({ filter: 'recurring', period: '', count: 3 }), false);
});

test('Recurring totals cover active bills and income together, with weekly and every-2-weeks amounts per month, and leave paused ones out', () => {
  const schedule = (id, kind, amount, frequency, extra = {}) => ({ id, kind, amount, frequency, description: id, tags: [], paused: false, endsOn: null, ...extra });
  const book = { schedules: [schedule('gym', 'expense', 1000, 'weekly'), schedule('pay', 'income', 200000, 'biweekly'), schedule('tv', 'expense', 1549, 'monthly', { paused: true })] };
  const pending = [pendingTransaction('p1', 'income', 200000, '2026-12-11', { seriesId: 'pay' }), pendingTransaction('g1', 'expense', 1000, '2026-12-09', { seriesId: 'gym' })];
  const groups = transactionListing(book, { history: [], pending }, { ...listOptions, filter: 'recurring' }).groups;

  assert.deepEqual(groups.map(group => [group.title, group.spent, group.received, group.perMonth, rowsOf(group).map(row => row.record.id)]), [
    ['Active', 4333n, 433333n, true, ['gym', 'pay']],
    ['Paused', undefined, undefined, false, ['tv']]
  ]);
});

test('a custom repeat costs a month its yearly total over twelve, and reads as every N days', () => {
  assert.equal(monthlyCost({ amount: 1200, frequency: 'days', every: 15 }), 2433n);
  assert.equal(monthlyCost({ amount: 1000, frequency: 'days', every: 1 }), 30416n);
  assert.equal(frequencyLabel({ frequency: 'days', every: 15 }), 'Every 15 days');
  assert.equal(frequencyLabel({ frequency: 'days', every: 1 }), 'Every day');
  assert.equal(frequencyLabel({ frequency: 'biweekly' }), 'Every 2 weeks');
});

test('month and week repeats read in words and cost a month their share', () => {
  assert.equal(frequencyLabel({ frequency: 'months', every: 3 }), 'Every 3 months');
  assert.equal(frequencyLabel({ frequency: 'months', every: 12 }), 'Yearly');
  assert.equal(frequencyLabel({ frequency: 'months', every: 24 }), 'Every 2 years');
  assert.equal(frequencyLabel({ frequency: 'weeks', every: 4 }), 'Every 4 weeks');
  assert.equal(monthlyCost({ amount: 9900, frequency: 'months', every: 3 }), 3300n);
  assert.equal(monthlyCost({ amount: 1200, frequency: 'weeks', every: 4 }), 1300n);
});

test('Activity splits each month into days, and every row carries the balance after it', () => {
  const posted = (id, amount, settledOn) => ({ id, kind: 'expense', amount, settledOn, description: id, tags: [] });
  const history = [posted('c', 30, '2026-12-08'), posted('b', 20, '2026-12-08'), posted('a', 10, '2026-11-30')];
  const balances = new Map([['c', 40n], ['b', 70n], ['a', 90n]]);
  const listing = transactionListing({ schedules: [] }, { history, pending: [], balances }, { today: '2026-12-08', filter: 'activity', search: '', kind: 'all', tags: [] });

  assert.deepEqual(listing.groups.map(group => [group.key, group.days.map(day => [day.key, day.spent, day.rows.map(row => [row.record.id, row.balance, row.date])])]), [
    ['a:2026-12', [['a:2026-12:2026-12-08', 50n, [['c', 40n, ''], ['b', 70n, '']]]]],
    ['a:2026-11', [['a:2026-11:2026-11-30', 10n, [['a', 90n, '']]]]]
  ]);
  assert.equal(listing.count, 3);
});

test('a chart row opened from Charts is offered first in the tag filter, and filters only while ticked', () => {
  const row = { label: 'Other in All tags' };
  const opened = tagFilterOptions(['Car'], [CHART_ROW], row);

  assert.deepEqual(opened.options.map(option => [option.value, option.checked]), [['', false], [CHART_ROW, true], ['car', false], [UNTAGGED, false]]);
  assert.deepEqual(opened.active.map(option => option.label), ['Other in All tags']);
  assert.equal(tagFilterOptions(['Car'], [], row).options[0].checked, true);
  // Without a row to offer, the value is dropped like a tag no record carries any more.
  assert.deepEqual(tagFilterOptions(['Car'], [CHART_ROW]).active, []);
});
