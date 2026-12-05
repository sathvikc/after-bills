import assert from 'node:assert/strict';
import test from 'node:test';
import { chartCounter, spendingBreakdown } from '../src/js/domain/charts.js';
import { tagKey } from '../src/js/domain/records.js';
import { filterSummary, groupByMonth, ledgerListing, nextPerSchedule, recordYears, tagsLabel } from '../src/js/state/view-state.js';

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
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tagLabels: [], periodLabel: 'December 2026', focusLabel: '#Food (Spending chart)' }),
    { count: 2, summary: '#Food (Spending chart) · December 2026' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'all', tagLabels: [], focusLabel: '#Food (Spending chart)' }), { count: 1, summary: 'Upcoming' });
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

test('a chart row opened in the Ledger lists exactly the expenses that make up its amount', () => {
  const posted = (id, amount, settledOn, tags) => ({ id, kind: 'expense', amount, description: id, settledOn, tags });
  const history = [
    posted('wf', 6930, '2026-12-01', ['Whole Foods', 'Groceries']),
    posted('groc', 4107, '2026-12-03', ['Groceries', 'Whole Foods']),
    posted('wash', 1850, '2026-12-02', ['Transport', 'Car']),
    posted('cash', 1500, '2026-12-02', []),
    posted('nov', 8645, '2026-11-16', ['Groceries']),
    { id: 'pay', kind: 'income', amount: 412500, description: 'Pay', settledOn: '2026-12-01', tags: ['Groceries'] }
  ];
  const ledger = { schedules: [] };
  const view = { history, pending: [] };
  const range = { from: '2026-12-01', to: '2026-12-31' };
  const options = { today: '2026-12-04', search: '', kind: 'all', filter: 'activity', tags: [] };
  const total = listing => listing.groups.reduce((sum, group) => sum + group.rows.reduce((rows, row) => rows + row.record.amount, 0), 0);

  for (const chart of [{ tags: ['Groceries'], rest: 'other' }, { tags: ['Car'], rest: 'tags' }, { tags: ['Groceries', 'Car'], rest: 'hide' }, { tags: [], rest: 'tags' }]) {
    const allTags = ['Groceries', 'Whole Foods', 'Transport', 'Car'];
    const breakdown = spendingBreakdown(history, chart, range, allTags);
    const rows = [...breakdown.slices.map(slice => [tagKey(slice.tag), slice.amount]), ['', breakdown.other]];

    for (const [key, amount] of rows) {
      assert.equal(total(ledgerListing(ledger, view, { ...options, period: '2026-12', focus: { count: chartCounter(chart, allTags), key } })), amount, `${JSON.stringify(chart)} row "${key}"`);
    }
  }

  // Both grocery entries count toward Groceries when it is listed, whatever order they were tagged in.
  const listing = ledgerListing(ledger, view, { ...options, period: '2026-12', focus: { count: chartCounter({ tags: ['Groceries'], rest: 'tags' }, []), key: 'groceries' } });

  assert.deepEqual(listing.groups.flatMap(group => group.rows.map(row => row.record.id)).sort(), ['groc', 'wf']);
});
