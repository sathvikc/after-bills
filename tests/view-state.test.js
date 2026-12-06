import assert from 'node:assert/strict';
import test from 'node:test';

import { filterSummary, groupByMonth, ledgerListing, nextPerSchedule, recordYears, tagsLabel, dateLabel, monthlyCost } from '../src/js/state/view-state.js';
import { entryName, searchRecords, tagDetail } from '../src/js/state/view-state.js';

const entry = (id, kind, amount, settledOn) => ({ id, kind, amount, settledOn });

test('activity groups by settlement month, newest first, with exact totals per month', () => {
  const groups = groupByMonth([
    entry('a', 'expense', 999_999_999_999, '2026-12-03'),
    entry('b', 'expense', 999_999_999_999, '2026-12-01'),
    entry('c', 'income', 500, '2026-12-01'),
    entry('d', 'expense', 200, '2026-11-30'),
    entry('e', 'income', 50, '2025-11-02')
  ]);

  assert.deepEqual(groups.map(({ month, spent, received, entries }) => [month, spent, received, entries.map(item => item.id)]), [
    ['2026-12', 1_999_999_999_998n, 500n, ['a', 'b', 'c']],
    ['2026-11', 200n, 0n, ['d']],
    ['2025-11', 0n, 50n, ['e']]
  ]);

  assert.deepEqual(groupByMonth([]), []);
});

test('upcoming keeps every overdue and one-time entry but only the next date of each schedule', () => {
  const pending = [
    { id: 'late', date: '2026-12-01', seriesId: 'gym' },
    { id: 'gym-1', date: '2026-12-08', seriesId: 'gym' },
    { id: 'card', date: '2026-12-09', seriesId: null },
    { id: 'gym-2', date: '2026-12-15', seriesId: 'gym' },
    { id: 'rent-1', date: '2027-01-01', seriesId: 'rent' },
    { id: 'rent-2', date: '2027-02-01', seriesId: 'rent' }
  ];

  assert.deepEqual(nextPerSchedule(pending, '2026-12-03').map(entry => entry.id), ['late', 'gym-1', 'card', 'rent-1']);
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

test('every ledger view keeps records with any chosen tag', () => {
  const fuel = { id: 'fuel', kind: 'expense', amount: 4820, description: 'Fuel', tags: ['Car'], settledOn: '2026-11-21' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: ['Housing'], settledOn: '2026-12-01' };
  const cash = { id: 'cash', kind: 'expense', amount: 500, description: 'Cash', tags: [], settledOn: '2026-12-02' };
  const emi = { id: 'emi', kind: 'expense', amount: 38900, description: 'Car EMI', tags: ['EMI'], date: '2026-12-10', anchor: '2026-12-10', paused: false };
  const ledger = { schedules: [emi] };
  const view = { history: [cash, rent, fuel], pending: [emi] };
  const options = { today: '2026-12-03', search: '', kind: 'all' };
  const ids = listing => listing.groups.flatMap(group => group.rows.map(row => row.record.id));

  assert.deepEqual(ids(ledgerListing(ledger, view, { ...options, filter: 'activity', tags: ['car', '#untagged'] })), ['cash', 'fuel']);
  assert.deepEqual(ids(ledgerListing(ledger, view, { ...options, filter: 'upcoming', tags: ['emi'] })), ['emi']);
  assert.deepEqual(ids(ledgerListing(ledger, view, { ...options, filter: 'recurring', tags: ['car'] })), []);
  assert.equal(ledgerListing(ledger, view, { ...options, filter: 'recurring', tags: ['car'] }).empty.text, 'Try a different search or filter.');
});

test('a year or month keeps Activity and Upcoming to that period and names it in the summary', () => {
  const fuel = { id: 'fuel', kind: 'expense', amount: 4820, description: 'Fuel', tags: ['Car'], settledOn: '2026-11-21', date: '2026-11-21' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: ['Housing'], settledOn: '2026-12-01', date: '2026-12-01' };
  const emi = { id: 'emi-1', kind: 'expense', amount: 38900, description: 'Car EMI', tags: ['EMI'], date: '2026-12-10', seriesId: 'emi' };
  const later = { ...emi, id: 'emi-2', date: '2027-01-10' };
  const view = { history: [rent, fuel], pending: [emi, later] };
  const options = { today: '2026-12-04', search: '', kind: 'all', tags: [] };
  const ids = listing => listing.groups.flatMap(group => group.rows.map(row => row.record.id));

  assert.deepEqual(ids(ledgerListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2026-11' })), ['fuel']);
  assert.deepEqual(ids(ledgerListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2026' })), ['rent', 'fuel']);
  assert.deepEqual(ids(ledgerListing({ schedules: [] }, view, { ...options, filter: 'upcoming', period: '2027-01' })), ['emi-2']);
  assert.equal(ledgerListing({ schedules: [] }, view, { ...options, filter: 'activity', period: '2025' }).empty.text, 'Try a different search or filter.');
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [], periodLabel: 'November 2026' }), { count: 1, summary: 'November 2026' });
  assert.deepEqual(filterSummary({ filter: 'recurring', kind: 'all', tagLabels: [], periodLabel: '2026' }), { count: 1, summary: 'Recurring' });
  assert.deepEqual(recordYears([...view.history, ...view.pending], '2026-12-04'), ['2027', '2026']);
  assert.equal(tagsLabel([]), 'All tags');
});


test('Upcoming splits at payday and Recurring groups bills, income and stopped schedules with monthly totals', () => {
  const pending = (id, kind, amount, date, seriesId = null) => ({ id, kind, amount, date, seriesId, description: id, tags: [] });
  const view = { history: [], pending: [pending('late', 'expense', 500, '2026-12-01'), pending('emi', 'expense', 38900, '2026-12-10', 's-emi'), pending('pay', 'income', 412500, '2026-12-15', 's-pay'), pending('emi-2', 'expense', 38900, '2027-01-10', 's-emi')] };
  const options = { today: '2026-12-04', search: '', kind: 'all', tags: [] };
  const titles = listing => listing.groups.map(group => [group.title, group.spent, group.received, group.rows.map(row => row.record.id)]);

  assert.deepEqual(titles(ledgerListing({ schedules: [] }, view, { ...options, filter: 'upcoming', payday: '2026-12-15' })), [
    ['Overdue', 500n, 0n, ['late']],
    [`Before payday · ${dateLabel('2026-12-15', '2026-12-04')}`, 38900n, 0n, ['emi']],
    ['Later', 0n, 412500n, ['pay']]
  ]);

  const schedule = (id, kind, amount, frequency, extra = {}) => ({ id, kind, amount, frequency, description: id, tags: [], paused: false, endsOn: null, ...extra });
  const ledger = { schedules: [schedule('s-emi', 'expense', 38900, 'monthly'), schedule('s-gym', 'expense', 1000, 'weekly'), schedule('s-pay', 'income', 412500, 'biweekly'), schedule('s-old', 'expense', 999, 'monthly', { endsOn: '2026-11-01' }), schedule('s-tv', 'expense', 1549, 'monthly', { paused: true })] };
  const recurring = ledgerListing(ledger, view, { ...options, filter: 'recurring' });

  // Weekly 10.00 is 43.33 a month; every 2 weeks 4,125.00 is 8,937.50.
  assert.deepEqual(recurring.groups.map(group => [group.title, group.spent, group.received, group.rows.map(row => [row.record.id, row.next])]), [
    ['Bills', 38900n + 4333n, 0n, [['s-emi', '2026-12-10'], ['s-gym', '']]],
    ['Income', 0n, 893750n, [['s-pay', '2026-12-15']]],
    ['Paused or ended', undefined, undefined, [['s-old', ''], ['s-tv', '']]]
  ]);
  assert.equal(monthlyCost({ amount: 1000, frequency: 'weekly' }), 4333n);
});

test('a date shows its year only when it is not in the current year', () => {
  assert.doesNotMatch(dateLabel('2026-03-05', '2026-12-04'), /2026/);
  assert.match(dateLabel('2025-12-31', '2026-01-01'), /2025/);
  assert.match(dateLabel('2027-01-01', '2026-12-31'), /2027/);
  assert.match(dateLabel('2026-03-05', '2026-12-04'), /5/);
});

test('tag details skip the first tag when it already names a description-less entry', () => {
  assert.equal(tagDetail({ description: 'Fuel', kind: 'expense', tags: ['Car', 'Transport'] }), '#Car · #Transport');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: ['Car', 'Transport'] }), '#Transport');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: ['Car'] }), '');
  assert.equal(tagDetail({ description: 'Fuel', kind: 'expense' }), '');
  assert.equal(tagDetail({ description: '', kind: 'expense', tags: [] }), '');
  assert.equal(entryName({ description: '', kind: 'income' }), 'Income');
  assert.equal(entryName({ description: '', kind: 'expense', tags: [] }), 'Expense');
  assert.equal(entryName({ description: '', kind: 'expense', tags: ['Car'] }), 'Car');
});

test('Activity keeps only the chosen type, and each empty result says what to change', () => {
  const pay = { id: 'pay', kind: 'income', amount: 412500, description: 'Pay', tags: [], settledOn: '2026-12-01' };
  const rent = { id: 'rent', kind: 'expense', amount: 165000, description: 'Rent', tags: [], settledOn: '2026-12-02' };
  const view = { history: [rent, pay], pending: [] };
  const ledger = { schedules: [] };
  const options = { today: '2026-12-04', filter: 'activity', search: '', kind: 'all', tags: [] };
  const ids = listing => listing.groups.flatMap(group => group.rows.map(row => row.record.id));

  assert.deepEqual(ids(ledgerListing(ledger, view, options)), ['rent', 'pay']);
  assert.deepEqual(ids(ledgerListing(ledger, view, { ...options, kind: 'income' })), ['pay']);
  assert.deepEqual(ids(ledgerListing(ledger, view, { ...options, kind: 'expense' })), ['rent']);

  const none = { history: [], pending: [] };

  assert.equal(ledgerListing(ledger, none, options).empty.text, 'Add an expense or income to start your ledger.');
  assert.equal(ledgerListing(ledger, none, { ...options, kind: 'income' }).empty.text, 'No income has been recorded.');
  assert.equal(ledgerListing(ledger, none, { ...options, kind: 'expense' }).empty.text, 'No expenses have been recorded.');
  assert.equal(ledgerListing(ledger, none, { ...options, filter: 'upcoming' }).empty.title, 'Nothing upcoming');
  assert.equal(ledgerListing(ledger, none, { ...options, filter: 'recurring' }).empty.title, 'No recurring schedules');
  assert.equal(ledgerListing(ledger, none, options).count, 0);
  assert.equal(ledgerListing(ledger, none, options).empty.key, 'activity|No activity yet|Add an expense or income to start your ledger.');

  // A search with no match asks for a different search; with a type but no search it is still the type's empty state.
  assert.equal(ledgerListing(ledger, view, { ...options, search: 'zzz' }).empty.text, 'Try a different search.');
  assert.equal(ledgerListing(ledger, view, { ...options, search: '   ' }).count, 2);
  assert.equal(ledgerListing(ledger, view, { ...options, kind: 'income', search: 'rent' }).empty.title, 'No matching entries');
  assert.equal(ledgerListing(ledger, view, { ...options, tags: ['Car'] }).empty.text, 'Try a different search or filter.');
  assert.equal(ledgerListing(ledger, view, { ...options, period: '2025' }).empty.text, 'Try a different search or filter.');
  assert.equal(ledgerListing(ledger, view, { ...options, period: '2026-12', kind: 'income' }).count, 1);
});

test('the filter summary names the type on Activity only', () => {
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'income', tagLabels: [] }), { count: 1, summary: 'Income' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', tagLabels: [] }), { count: 1, summary: 'Expenses' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [] }), { count: 0, summary: '' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'income', tagLabels: [] }), { count: 1, summary: 'Upcoming' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'all', tagLabels: ['Car'], periodLabel: '2026' }), { count: 3, summary: 'Upcoming · 2026 · Car' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'income', tagLabels: ['Car'], periodLabel: 'May 2026' }), { count: 3, summary: 'Income · May 2026 · Car' });
});
