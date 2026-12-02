import assert from 'node:assert/strict';
import test from 'node:test';
import { groupByMonth } from '../src/js/state/view-state.js';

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
