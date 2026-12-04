import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSummary, groupByMonth, nextPerSchedule } from '../src/js/state/view-state.js';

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

test('the filter summary names a non-default view, a type on Activity only, and a tag', () => {
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'all', tag: '', tagLabel: '' }), { count: 0, summary: '' });
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', tag: 'car', tagLabel: 'Car' }), { count: 2, summary: 'Expenses · #Car' });
  assert.deepEqual(filterSummary({ filter: 'upcoming', kind: 'income', tag: '', tagLabel: '' }), { count: 1, summary: 'Upcoming' });
});
