import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { renameTag, saveTransaction } from '../src/js/domain/book.js';
import { chartCounts, chartDetails, chartOrder, chartRowKey, chartScope, saveChart, spendingBreakdown, usualTagOrder } from '../src/js/domain/charts.js';
import { UNTAGGED } from '../src/js/domain/filters.js';
import { emptyBook } from '../src/js/domain/records.js';
import { asVersion } from './legacy-backup.js';

const posted = (id, amount, tags, kind = 'expense') => ({ id, kind, amount, settledOn: '2026-12-10', tags });
const december = { from: '2026-12-01', to: '2026-12-31' };

const history = [
  posted('groceries', 6000, ['Food', 'Groceries']),
  posted('dinner', 4000, ['Food']),
  posted('beach-food', 2500, ['Food', 'Vacation']),
  posted('hotel', 18000, ['Vacation', 'Hotel']),
  posted('souvenir', 1200, ['Vacation']),
  posted('fuel', 3000, ['Car']),
  posted('cash', 500, []),
  posted('pay', 400000, ['Salary'], 'income')
];
const allTags = usualTagOrder({ transactions: history, schedules: [] });
const filter = (include = [], exclude = [], match = 'any') => ({ include, exclude, match });
const trips = { tags: [], rest: 'tags', filter: filter(['Vacation']) };
const everyday = { tags: [], rest: 'tags', filter: filter([], ['vacation']) };

/** Every part of a breakdown, which together must make up what was spent. */
const parts = breakdown => breakdown.slices.reduce((sum, slice) => sum + slice.amount, 0) + breakdown.untagged + breakdown.mixed + breakdown.other + breakdown.outside;
const rowsOf = (chart, records = history) => Object.fromEntries(records.filter(item => item.kind === 'expense').map(item => [item.id, chartRowKey(chart, allTags)(item)]));

test('a chart only with a tag counts just those expenses, and the tag gets no row of its own', () => {
  const breakdown = spendingBreakdown(history, trips, december, allTags);

  assert.deepEqual(breakdown.slices.filter(slice => slice.amount), [{ tag: 'Food', amount: 2500 }, { tag: 'Hotel', amount: 18000 }]);
  // The souvenir carries only the scope tag, so on this chart it has no other tag: Untagged, not a Vacation row.
  assert.equal(breakdown.untagged, 1200);
  assert.equal(breakdown.outside, 13500);
  assert.equal(breakdown.received, 400000);
  assert.equal(parts(breakdown), breakdown.spent);
  assert.ok(!chartOrder(trips, allTags).includes('Vacation'));
});

test('a chart that leaves a tag out counts everything else, so trip food never mixes with everyday food', () => {
  const breakdown = spendingBreakdown(history, everyday, december, allTags);
  const food = breakdown.slices.find(slice => slice.tag === 'Food');

  assert.equal(food.amount, 4000);
  assert.equal(breakdown.mixed, 6000);
  assert.equal(breakdown.outside, 2500 + 18000 + 1200);
  assert.equal(breakdown.untagged, 500);
  assert.equal(parts(breakdown), breakdown.spent);
  assert.deepEqual(rowsOf(everyday), {
    groceries: 'mixed', dinner: 't:food', 'beach-food': 'outside', hotel: 'outside', souvenir: 'outside', fuel: 't:car', cash: 'untagged'
  });
});

test('a chart filter of all tags needs every one, and an excluded tag drops an expense carrying it', () => {
  const fits = chartScope({ filter: filter(['Food', 'vacation'], ['Hotel', 'Car'], 'all') });

  assert.deepEqual(history.filter(fits).map(item => item.id), ['beach-food']);
  assert.equal(chartScope({})(posted('x', 1, undefined)), true);
  assert.equal(chartScope({ filter: filter(['Food']) })(posted('x', 1, undefined)), false);
  assert.equal(chartScope({ filter: filter([], ['Food']) })(posted('x', 1, undefined)), true);
});

test('an expense with several eligible chart tags counts once in Mixed independent of tag ordering', () => {
  // On Trips the beach food carries Food and the filtered tag: only Food counts.
  assert.equal(rowsOf(trips)['beach-food'], 't:food');
  // A hidden tag does not count; on a chart of picked tags, several picked tags count in Mixed.
  assert.equal(rowsOf({ tags: [], rest: 'tags', hidden: ['Groceries'] }).groceries, 't:food');
  assert.equal(rowsOf({ tags: ['Food', 'Groceries'], rest: 'other' }).groceries, 'mixed');
  assert.equal(rowsOf({ tags: ['Groceries', 'Food'], rest: 'other' }).groceries, 'mixed');
});

test('what a chart counts is what its List shows, and it adds up to the chart total', () => {
  const charts = [
    trips, everyday,
    { tags: ['Food', 'Hotel'], rest: 'hide', filter: filter(['Vacation']) },
    { tags: [], rest: 'tags', filter: filter(['Hotel', 'Groceries']) },
    { tags: ['Vacation', 'Food'], rest: 'other', filter: filter(['Food', 'Vacation'], ['Hotel'], 'all') },
    { tags: ['Food', 'Groceries'], rest: 'hide' },
    { tags: ['Food'], rest: 'other', filter: filter([], ['Vacation']) }
  ];

  for (const chart of charts) {
    const breakdown = spendingBreakdown(history, chart, december, allTags);
    const total = breakdown.spent - breakdown.outside - (chart.rest === 'hide' ? breakdown.other : 0);
    const listed = history.filter(chartCounts(chart, allTags)).reduce((sum, item) => sum + item.amount, 0);

    assert.equal(listed, total, JSON.stringify(chart));
    assert.equal(parts(breakdown), breakdown.spent, JSON.stringify(chart));
  }

  assert.equal(chartCounts(trips, allTags)(posted('pay', 1, ['Vacation'], 'income')), false);
});

test('every expense lands in exactly one row whatever the chart, and the rows add up to the breakdown', () => {
  const tags = ['Food', 'Vacation', 'Hotel', 'Car', 'Groceries'];
  const charts = [];

  const filterSets = [filter(), filter(['Vacation']), filter([], ['Vacation']), filter(['Food', 'Car'], ['Hotel'], 'all'), filter(['Food', 'Hotel']), filter([UNTAGGED, 'Car']), filter([], [UNTAGGED, 'Food'])];

  for (const rest of ['tags', 'other', 'hide']) {
    for (const tagFilter of filterSets) {
      charts.push({ tags: rest === 'tags' ? [] : ['Food', 'Hotel', 'Car', 'Groceries'], rest, filter: tagFilter, hidden: rest === 'tags' ? ['Car'] : [] });
    }
  }

  // Every combination of up to three of the tags, plus none.
  const records = [posted('none', 7, [])];

  tags.forEach((a, i) => tags.slice(i).forEach((b, j) => tags.slice(i + j).forEach(c => records.push(posted(`${a}-${b}-${c}`, 11 + records.length, [...new Set([a, b, c])])))));

  for (const chart of charts) {
    const valid = chartDetails({ id: 'c', name: 'C', ...chart });
    const breakdown = spendingBreakdown(records, valid, december, tags);
    const rowOf = chartRowKey(valid, tags);
    const sum = key => records.filter(item => rowOf(item) === key).reduce((total, item) => total + item.amount, 0);

    assert.equal(parts(breakdown), breakdown.spent);

    for (const slice of breakdown.slices) assert.equal(sum(`t:${slice.tag.toLowerCase()}`), slice.amount);

    for (const key of ['untagged', 'mixed', 'other', 'outside']) assert.equal(sum(key), breakdown[key], `${key} ${JSON.stringify(valid)}`);
  }
});

test('a chart stores its filter apart from its rows: picked tags stay, but a settled tag gets no row', () => {
  const saved = chartDetails({ id: 'c', name: 'Trips', tags: ['Food', 'vacation', 'Hotel'], rest: 'other', filter: { include: ['#Vacation'], exclude: ['Work'] } });

  assert.deepEqual(saved, { id: 'c', name: 'Trips', tags: ['Food', 'vacation', 'Hotel'], rest: 'other', filter: filter(['Vacation'], ['Work']) });
  assert.deepEqual(chartOrder(saved, allTags), ['Food', 'Hotel']);
  assert.deepEqual(chartDetails({ id: 'c', name: 'A', tags: [], rest: 'tags', hidden: ['Vacation', 'Car'], filter: { exclude: ['Vacation'] } }),
    { id: 'c', name: 'A', tags: [], rest: 'tags', hidden: ['Vacation', 'Car'], filter: filter([], ['Vacation']) });
  // Food or Dining: both still get rows, since an expense may carry either.
  assert.deepEqual(chartOrder(chartDetails({ id: 'c', name: 'Eating', tags: ['Food', 'Dining'], filter: { include: ['Food', 'Dining'] } }), allTags), ['Food', 'Dining']);
  // An empty filter stays off the stored chart, and fields it does not know (the unreleased `filters` list) are dropped.
  assert.deepEqual(chartDetails({ id: 'c', name: 'A', tags: ['Food'], filter: { include: [], exclude: [] }, filters: [{ op: 'any', tags: ['Food'] }] }), { id: 'c', name: 'A', tags: ['Food'], rest: 'other' });
  assert.throws(() => chartDetails({ id: 'c', name: 'A', tags: ['Vacation'], filter: { include: ['Vacation'] } }), /do not require or exclude/);
  assert.throws(() => chartDetails({ id: 'c', name: 'A', tags: ['Vacation'], filter: { exclude: ['vacation'] } }), /do not require or exclude/);
  assert.throws(() => chartDetails({ id: 'c', name: 'A', tags: [], rest: 'tags', filter: 'Vacation' }), /Invalid filters/);
});

test('a filter tag no expense carries any more keeps meaning what it said: included, nothing; excluded, no change', () => {
  const gone = spendingBreakdown(history, { tags: [], rest: 'tags', filter: filter(['Sailing']) }, december, allTags);
  const ignored = spendingBreakdown(history, { tags: [], rest: 'tags', filter: filter([], ['Sailing']) }, december, allTags);

  assert.equal(gone.outside, gone.spent);
  assert.deepEqual(ignored, { ...spendingBreakdown(history, { tags: [], rest: 'tags' }, december, allTags) });
});

test('renaming a tag follows it into chart filters, and a merge never leaves a chart without a row', () => {
  let book = emptyBook();

  for (const [id, tags] of [['a', ['Vacation', 'Food']], ['b', ['Trip']], ['c', ['Dining']], ['d', ['Work']]]) {
    book = saveTransaction(book, { id, expectedVersion: null, currency: 'USD', kind: 'expense', amount: 100, description: id, date: '2026-12-01', tags }, '2026-12-10');
  }

  book = saveChart(book, { id: 'trips', name: 'Trips', tags: [], rest: 'tags', filter: filter(['Vacation'], ['Work']) });
  book = saveChart(book, { id: 'dining', name: 'Dining', tags: ['Dining'], rest: 'hide', filter: filter(['Trip']) });
  book = saveChart(book, { id: 'both', name: 'Both', tags: ['Food'], rest: 'other', filter: filter(['Vacation'], ['Trip']) });

  const renamed = renameTag(book, { from: 'Vacation', to: 'Holiday' });

  assert.deepEqual(renamed.charts.find(chart => chart.id === 'trips').filter, filter(['Holiday'], ['Work']));

  // Merging the picked Dining into the required Trip: the chart keeps its row and drops the requirement.
  const merged = renameTag(book, { from: 'Dining', to: 'Trip' });

  assert.deepEqual(merged.charts.find(chart => chart.id === 'dining'), { id: 'dining', name: 'Dining', tags: ['Trip'], rest: 'hide' });

  // Merging an excluded tag into an included one: exclusion wins, as it does when a record carries both.
  const vetoed = renameTag(book, { from: 'Trip', to: 'Vacation' });

  assert.deepEqual(vetoed.charts.find(chart => chart.id === 'both'), { id: 'both', name: 'Both', tags: ['Food'], rest: 'other', filter: filter([], ['Vacation']) });
});

test('chart filters survive a backup, and version 9 backups still import without one', () => {
  const book = saveChart(emptyBook(), { id: 'trips', name: 'Trips', tags: ['Food'], rest: 'hide', filter: filter(['Vacation', 'Beach'], ['Work'], 'all') });
  const text = exportBackup(book);

  assert.equal(JSON.parse(text).version, 10);
  assert.deepEqual(JSON.parse(text).book.charts.find(chart => chart.id === 'trips').filter, filter(['Vacation', 'Beach'], ['Work'], 'all'));
  assert.deepEqual(parseBackup(text).charts, book.charts);

  const v9 = JSON.parse(text);

  asVersion(v9, 9);
  v9.book.charts = [{ id: 'old', name: 'Old', tags: ['Food'], rest: 'other' }];
  assert.deepEqual(parseBackup(JSON.stringify(v9)).charts, v9.book.charts);

  const broken = JSON.parse(text);

  broken.book.charts.find(chart => chart.id === 'trips').filter = { include: 'Vacation' };
  assert.throws(() => parseBackup(JSON.stringify(broken)), /Invalid filters/);
});
