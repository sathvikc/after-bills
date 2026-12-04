import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, importCounts, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { chartDetails, deleteChart, saveChart, spendingBreakdown } from '../src/js/domain/charts.js';
import { emptyLedger, upgradeLedger } from '../src/js/domain/records.js';

const posted = (id, kind, amount, settledOn, tags) => ({ id, kind, amount, settledOn, tags });

const history = [
  posted('pay', 'income', 412500, '2026-11-28', ['Salary']),
  posted('fuel', 'expense', 4820, '2026-11-21', ['Transport', 'Car']),
  posted('wash', 'expense', 1850, '2026-12-02', ['Transport', 'Car']),
  posted('lunch', 'expense', 2440, '2026-12-03', ['dining', 'Work']),
  posted('rent', 'expense', 165000, '2026-12-01', ['Housing']),
  posted('cash', 'expense', 500, '2026-12-02', [])
];

test('each expense counts once, toward the first chart tag it carries in chart order', () => {
  const carFirst = spendingBreakdown(history, ['Car', 'Transport', 'Dining'], '2026-12');

  assert.deepEqual(carFirst.slices, [{ tag: 'Car', amount: 1850 }, { tag: 'Transport', amount: 0 }, { tag: 'Dining', amount: 2440 }]);
  assert.equal(carFirst.other, 165500);
  assert.equal(carFirst.spent, 169790);
  assert.equal(carFirst.slices.reduce((total, slice) => total + slice.amount, carFirst.other), carFirst.spent);
  assert.deepEqual(spendingBreakdown(history, ['Transport', 'Car'], '2026-12').slices.map(slice => slice.amount), [1850, 0]);
});

test('the breakdown keeps to the month and reports income separately', () => {
  const november = spendingBreakdown(history, ['Car'], '2026-11');

  assert.deepEqual(november, { spent: 4820, received: 412500, slices: [{ tag: 'Car', amount: 4820 }], other: 0 });
  assert.deepEqual(spendingBreakdown(history, ['Car'], '2026-10'), { spent: 0, received: 0, slices: [{ tag: 'Car', amount: 0 }], other: 0 });
});

test('charts need a name and 1 to 8 distinct tags, and keep their place when edited', () => {
  assert.deepEqual(chartDetails({ id: 'c1', name: '  Spending  by  type ', tags: ['#Food', 'food', 'Car'], extra: 1 }),
    { id: 'c1', name: 'Spending by type', tags: ['Food', 'Car'] });
  assert.throws(() => chartDetails({ id: 'c1', name: ' ', tags: ['Food'] }), /Name the chart/);
  assert.throws(() => chartDetails({ id: 'c1', name: 'A', tags: [] }), /between 1 and 8/);
  assert.throws(() => chartDetails({ id: 'c1', name: 'A', tags: 'abcdefghi'.split('') }), /between 1 and 8/);

  let ledger = saveChart(saveChart(emptyLedger(), { id: 'a', name: 'A', tags: ['Food'] }), { id: 'b', name: 'B', tags: ['Car'] });

  ledger = saveChart(ledger, { id: 'a', name: 'A2', tags: ['Rent'] });
  assert.deepEqual(ledger.charts.map(chart => chart.name), ['A2', 'B']);
  assert.deepEqual(deleteChart(ledger, 'a').charts.map(chart => chart.id), ['b']);
  assert.throws(() => deleteChart(ledger, 'gone'), /already deleted/);
});

test('ledgers and backups from before charts get none, and backups carry charts', () => {
  const { charts, ...stored } = emptyLedger();

  assert.deepEqual(upgradeLedger(stored).charts, []);

  const source = saveChart(emptyLedger(), { id: 'spend', name: 'Spending', tags: ['Food', 'Car'] });
  const text = exportBackup(source);

  assert.equal(JSON.parse(text).version, 7);
  assert.deepEqual(parseBackup(text).charts, source.charts);

  const v6 = JSON.parse(text);

  v6.version = 6;
  delete v6.ledger.charts;
  assert.deepEqual(parseBackup(JSON.stringify(v6)).charts, []);

  const v7 = JSON.parse(text);

  delete v7.ledger.charts;
  assert.throws(() => parseBackup(JSON.stringify(v7)), /invalid records/);

  const local = saveChart(emptyLedger(), { id: 'spend', name: 'Mine', tags: ['Rent'] });
  const merged = mergeBackup(local, parseBackup(exportBackup(saveChart(source, { id: 'who', name: 'Who', tags: ['Chinnu'] }))));

  assert.deepEqual(merged.charts.map(chart => chart.name), ['Mine', 'Who']);
  assert.equal(importCounts(local, merged).charts, 1);
});
