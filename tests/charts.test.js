import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exportBackup, parseBackup, replaceBook } from '../src/js/domain/backup.js';
import { renameTag } from '../src/js/domain/book.js';
import { ALL_TAGS_CHART, orderDisplayRows, reorderChartTags, chartCounter, chartDetails, chartRowKey, chartOrder, spendingTags, usualTagOrder, deleteChart, reorderCharts, saveChart, spendingBreakdown, upgradeCharts } from '../src/js/domain/charts.js';
import { periodEnd, periodStart, stepPeriod } from '../src/js/domain/dates.js';
import { emptyBook, upgradeBook } from '../src/js/domain/records.js';
import { FIXED_SERIES, generatedSeries, seriesColor } from '../src/js/state/palette.js';
import { asVersion } from './legacy-backup.js';

const posted = (id, kind, amount, settledOn, tags) => ({ id, kind, amount, settledOn, tags });

const december = { from: '2026-12-01', to: '2026-12-31' };
const listed = tags => ({ tags, rest: 'other' });

const history = [
  posted('pay', 'income', 412500, '2026-11-28', ['Salary']),
  posted('fuel', 'expense', 4820, '2026-11-21', ['Transport', 'Car']),
  posted('wash', 'expense', 1850, '2026-12-02', ['Transport', 'Car']),
  posted('lunch', 'expense', 2440, '2026-12-03', ['dining', 'Work']),
  posted('rent', 'expense', 165000, '2026-12-01', ['Housing']),
  posted('cash', 'expense', 500, '2026-12-02', [])
];

test('each expense counts once: single matches get a tag, multiple matches get Mixed', () => {
  const carFirst = spendingBreakdown(history, listed(['Car', 'Transport', 'Dining']), december);

  assert.deepEqual(carFirst.slices, [{ tag: 'Car', amount: 0 }, { tag: 'Transport', amount: 0 }, { tag: 'Dining', amount: 2440 }]);
  assert.equal(carFirst.other, 165500);
  assert.equal(carFirst.mixed, 1850);
  assert.equal(carFirst.spent, 169790);
  assert.equal(carFirst.slices.reduce((total, slice) => total + slice.amount, carFirst.other + carFirst.mixed), carFirst.spent);
  assert.deepEqual(spendingBreakdown(history, listed(['Transport', 'Car']), december).slices.map(slice => slice.amount), [0, 0]);
});

test('the breakdown keeps to the period and reports income separately', () => {
  const november = spendingBreakdown(history, listed(['Car']), { from: '2026-11-01', to: '2026-11-30' });

  assert.deepEqual(november, { spent: 4820, received: 412500, slices: [{ tag: 'Car', amount: 4820 }], untagged: 0, mixed: 0, other: 0, outside: 0 });
  assert.deepEqual(spendingBreakdown(history, listed(['Car']), { from: '2026-10-01', to: '2026-10-31' }), { spent: 0, received: 0, slices: [{ tag: 'Car', amount: 0 }], untagged: 0, mixed: 0, other: 0, outside: 0 });
  assert.equal(spendingBreakdown(history, listed(['Car']), { from: '2026-01-01', to: '2026-12-31' }).slices[0].amount, 6670);
});

test('every-tag chart groups multi-tag matches into Mixed regardless of order', () => {
  // The book's tags, most used first (bookTags order).
  const allTags = ['Transport', 'Car', 'dining', 'Work', 'Housing', 'Salary'];
  const all = spendingBreakdown(history, ALL_TAGS_CHART, december, allTags);

  // Both the car wash and lunch match two visible tags. They are counted once in Mixed.
  assert.deepEqual(all.slices, [{ tag: 'Housing', amount: 165000 }]);
  assert.equal(all.untagged, 500);
  assert.equal(all.mixed, 4290);
  assert.equal(all.other, 0);
  assert.equal(all.slices.reduce((total, slice) => total + slice.amount, all.untagged + all.mixed), all.spent);

  const both = [posted('a', 'expense', 100, '2026-12-01', ['Whole Foods', 'Groceries']), posted('b', 'expense', 200, '2026-12-02', ['Groceries', 'Whole Foods'])];

  assert.deepEqual(spendingBreakdown(both, ALL_TAGS_CHART, december, ['Groceries', 'Whole Foods']).mixed, 300);
  assert.deepEqual(spendingBreakdown(both, ALL_TAGS_CHART, december, ['Whole Foods', 'Groceries']).mixed, 300);
  assert.deepEqual(spendingBreakdown(both, { tags: ['Whole Foods'], rest: 'tags' }, december, ['Groceries', 'Whole Foods']).mixed, 300);

  // Displaying Car first does not change Mixed; unknown visible tags still match.
  assert.deepEqual(spendingBreakdown(history, { tags: ['Car'], rest: 'tags' }, december, allTags).slices[0], { tag: 'Car', amount: 0 });
  assert.equal(chartCounter(ALL_TAGS_CHART, ['Car'])({ tags: ['Unknown', 'Car'] }), undefined);
  assert.equal(chartCounter(ALL_TAGS_CHART, [])({ tags: ['Unknown'] }), 'Unknown');
  assert.equal(chartCounter({ tags: ['Car'], rest: 'other' }, allTags)({ tags: ['Transport'] }), undefined);
  assert.deepEqual(chartOrder({ tags: ['Rent'], rest: 'tags' }, ['car', 'Rent', 'Amazon', 'bills']), ['Rent', 'car', 'Amazon', 'bills']);
  assert.deepEqual(chartOrder({ tags: ['Rent', 'Car'], rest: 'other' }, ['Amazon']), ['Rent', 'Car']);
});

test('new books start with All tags, older charts sum the rest into Other and get All tags once', () => {
  assert.deepEqual(emptyBook().charts, [{ id: 'all-tags', name: 'All tags', tags: [], rest: 'tags' }]);

  const old = [{ id: 'mine', name: 'Mine', tags: ['Food'] }];
  const upgraded = upgradeCharts(old);

  assert.deepEqual(upgraded.map(chart => [chart.id, chart.rest]), [['all-tags', 'tags'], ['mine', 'other']]);
  assert.equal(upgradeCharts(upgraded), upgraded);
  // Deleting All tags sticks: current charts are never topped up again, even when none are left.
  assert.deepEqual(upgradeCharts([]), []);
  assert.deepEqual(upgradeCharts(upgraded.slice(1)), upgraded.slice(1));
});

test('periods start on an aligned month and step by their span', () => {
  assert.equal(periodStart('month', '2026-12-04'), '2026-12-01');
  assert.equal(periodStart('year', '2026-12-04'), '2026-01-01');
  assert.equal(stepPeriod('month', '2026-12-01', 1), '2027-01-01');
  assert.equal(stepPeriod('month', '2026-01-01', -1), '2025-12-01');
  assert.equal(stepPeriod('year', '2026-01-01', -1), '2025-01-01');
  assert.equal(periodEnd('month', '2028-02-01'), '2028-02-29');
  assert.equal(periodEnd('year', '2026-01-01'), '2026-12-31');
});

test('slots past the fixed eight get distinct generated colors for both themes', () => {
  assert.equal(seriesColor(0), 'var(--series-1)');
  assert.equal(seriesColor(7), 'var(--series-8)');
  assert.match(seriesColor(8), /^light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)$/);

  const extra = generatedSeries();
  const fixed = new Set([...FIXED_SERIES.light, ...FIXED_SERIES.dark]);

  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const declared = [...tokens.matchAll(/--series-[1-8]: (#[0-9a-f]{6})/g)].map(match => match[1]);

  assert.deepEqual(declared, [...FIXED_SERIES.light, ...FIXED_SERIES.dark]);
  assert.equal(new Set(extra.map(pair => pair.light)).size, extra.length);
  assert.ok(extra.every(pair => !fixed.has(pair.light) && !fixed.has(pair.dark)));
});

test('charts need a name and at least one distinct tag, and keep their place when edited', () => {
  assert.deepEqual(chartDetails({ id: 'c1', name: '  Spending  by  type ', tags: ['#Food', 'food', 'Car'], extra: 1 }),
    { id: 'c1', name: 'Spending by type', tags: ['Food', 'Car'], rest: 'other' });
  assert.throws(() => chartDetails({ id: 'c1', name: ' ', tags: ['Food'] }), /Name the chart/);
  assert.throws(() => chartDetails({ id: 'c1', name: 'A', tags: [] }), /at least one tag/);
  assert.deepEqual(chartDetails({ id: 'c1', name: 'A', tags: [], rest: 'tags' }).tags, []);
  assert.equal(chartDetails({ id: 'c1', name: 'A', tags: 'abcdefghijklmnopqrst'.split('') }).tags.length, 20);

  let book = saveChart(saveChart(emptyBook(), { id: 'a', name: 'A', tags: ['Food'] }), { id: 'b', name: 'B', tags: ['Car'] });

  book = saveChart(book, { id: 'a', name: 'A2', tags: ['Rent'] });
  assert.deepEqual(book.charts.map(chart => chart.name), ['All tags', 'A2', 'B']);
  assert.deepEqual(deleteChart(book, 'a').charts.map(chart => chart.id), ['all-tags', 'b']);
  assert.throws(() => deleteChart(book, 'gone'), /already deleted/);
});

test('books and backups from before charts get All tags or none, and backups carry charts', () => {
  const { charts, ...stored } = emptyBook();

  assert.deepEqual(upgradeBook(stored).charts, emptyBook().charts);

  const source = saveChart(emptyBook(), { id: 'spend', name: 'Spending', tags: ['Food', 'Car'] });
  const text = exportBackup(source);

  assert.equal(JSON.parse(text).version, 10);
  assert.deepEqual(parseBackup(text).charts, source.charts);

  const v6 = JSON.parse(text);

  delete asVersion(v6, 6).charts;
  assert.deepEqual(parseBackup(JSON.stringify(v6)).charts, []);

  const v7 = JSON.parse(text);

  delete v7.book.charts;
  assert.throws(() => parseBackup(JSON.stringify(v7)), /invalid records/);
});

test('a chart can leave out the spending outside its tags, and only needs a tag to do it', () => {
  assert.equal(chartDetails({ id: 'c1', name: 'A', tags: ['Food'], rest: 'hide' }).rest, 'hide');
  assert.equal(chartDetails({ id: 'c1', name: 'A', tags: ['Food'], rest: 'nonsense' }).rest, 'other');
  assert.throws(() => chartDetails({ id: 'c1', name: 'A', tags: [], rest: 'hide' }), /at least one tag/);
  assert.equal(saveChart(emptyBook(), { id: 'a', name: 'A', tags: ['Food'], rest: 'hide' }).charts.at(-1).rest, 'hide');
});

test('hiding the rest leaves the breakdown math alone, so the screen can drop Other', () => {
  const history = [
    { kind: 'expense', amount: 999, settledOn: '2026-12-03', tags: ['Subscriptions'] },
    { kind: 'expense', amount: 347_784, settledOn: '2026-12-04', tags: ['Food'] }
  ];
  const hidden = spendingBreakdown(history, { tags: ['Subscriptions'], rest: 'hide' }, december);

  assert.deepEqual(hidden, spendingBreakdown(history, { tags: ['Subscriptions'], rest: 'other' }, december));
  assert.equal(hidden.slices[0].amount + hidden.other, hidden.spent);
});

test('a chart that hides the rest survives a backup', () => {
  const source = saveChart(emptyBook(), { id: 'subs', name: 'Subscriptions', tags: ['Subscriptions'], rest: 'hide' });

  assert.equal(parseBackup(exportBackup(source)).charts.at(-1).rest, 'hide');
  assert.deepEqual(parseBackup(exportBackup(source)).charts, source.charts);
});

test('unmoved tags follow the order you usually type them in, judged only on transactions carrying both', () => {
  const transaction = tags => ({ kind: 'expense', tags });
  const book = {
    schedules: [],
    transactions: [
      ...Array(3).fill(['Whole Foods', 'Groceries']), ...Array(7).fill(['Groceries', 'Whole Foods']),
      // Single-tag transactions make Whole Foods the most used, but say nothing about the pair.
      ...Array(20).fill(['Whole Foods']),
      ['Costco', 'Groceries'], ['Costco', 'Groceries', 'Household']
    ].map(transaction)
  };
  const order = usualTagOrder(book);

  assert.ok(order.indexOf('Groceries') < order.indexOf('Whole Foods'));
  assert.ok(order.indexOf('Costco') < order.indexOf('Groceries'));
  assert.equal(chartCounter(ALL_TAGS_CHART, order)({ tags: ['Whole Foods', 'Groceries'] }), undefined);

  // A loop (A before B, B before C, C before A) still gives every tag one place.
  const loop = usualTagOrder({ schedules: [], transactions: [['A', 'B'], ['B', 'C'], ['C', 'A']].map(transaction) });

  assert.deepEqual([...loop].sort(), ['A', 'B', 'C']);
  assert.deepEqual(usualTagOrder({ schedules: [], transactions: [] }), []);
});

test('a pair keeps its usual order even when the other tag beats more tags', () => {
  const transactions = [
    ...Array(2).fill(['Whole Foods', 'Groceries']), ['Groceries', 'Whole Foods'],
    ['Groceries', 'India'], ['Groceries', 'Trader Joes'], ['Groceries', 'Household']
  ].map(tags => ({ kind: 'expense', tags }));
  const order = usualTagOrder({ schedules: [], transactions });

  assert.ok(order.indexOf('Whole Foods') < order.indexOf('Groceries'));
});

test('a hidden tag gets no row on an every-tag chart; its expenses count toward their next tag or Other', () => {
  const chart = chartDetails({ id: 'all-tags', name: 'All tags', tags: ['Whole Foods', 'Groceries'], rest: 'tags', hidden: ['Whole Foods', 'Costco', 'Costco'] });

  // A tag both listed and hidden stays listed; duplicates go.
  assert.deepEqual(chart.hidden, ['Costco']);
  assert.deepEqual(chartOrder(chart, ['Costco', 'Groceries', 'Household', 'Whole Foods']), ['Whole Foods', 'Groceries', 'Household']);

  const count = chartCounter(chart, ['Costco', 'Groceries', 'Household']);

  assert.equal(count({ tags: ['Costco', 'Groceries', 'Household'] }), undefined);
  assert.equal(count({ tags: ['Costco'] }), undefined);
  assert.equal(chartDetails({ id: 'c', name: 'C', tags: ['Car'], rest: 'other', hidden: ['Costco'] }).hidden, undefined);

  // Untagged holds only expenses with no tags, so it matches the Transactions Untagged filter; hidden-only ones are Other.
  const spent = [posted('a', 'expense', 100, '2026-12-01', ['Costco']), posted('b', 'expense', 200, '2026-12-01', []), posted('c', 'expense', 400, '2026-12-01', ['Costco', 'Groceries'])];
  const breakdown = spendingBreakdown(spent, chart, december, ['Costco', 'Groceries']);

  assert.deepEqual([breakdown.untagged, breakdown.other], [200, 100]);
  assert.deepEqual(breakdown.slices.filter(slice => slice.amount), [{ tag: 'Groceries', amount: 400 }]);

  // A chart of picked tags still counts untagged expenses in Other.
  assert.deepEqual([spendingBreakdown(spent, listed(['Groceries']), december).untagged, spendingBreakdown(spent, listed(['Groceries']), december).other], [0, 300]);
});

test('charts list only tags used on expenses', () => {
  const book = { schedules: [{ kind: 'income', tags: ['Salary'] }], transactions: [
    { kind: 'income', tags: ['Salary', 'Bonus'] }, { kind: 'income', tags: ['Groceries'] }, { kind: 'expense', tags: ['Groceries', 'Costco'] }
  ] };

  assert.deepEqual(spendingTags(book).sort(), ['Costco', 'Groceries']);
  assert.deepEqual(usualTagOrder(book), ['Groceries', 'Costco']);
});

test('a chart name must be text, and a chart needs a valid identifier', () => {
  assert.throws(() => chartDetails({ id: 'car', name: 42, tags: ['Car'] }), /Name the chart/);
  assert.throws(() => chartDetails({ id: 'car', tags: ['Car'] }), /Name the chart/);
  assert.throws(() => chartDetails({ id: 'car', name: '   ', tags: ['Car'] }), /Name the chart/);
  assert.throws(() => chartDetails({ id: 'car', name: 'x'.repeat(41), tags: ['Car'] }), /40 characters/);
  assert.throws(() => chartDetails({ id: 'not valid', name: 'Car', tags: ['Car'] }), /Invalid chart identifier/);
  assert.throws(() => chartDetails(null), /Invalid chart identifier/);
  assert.equal(chartDetails({ id: 'car', name: '  My   car  ', tags: ['Car'] }).name, 'My car');
  assert.equal(chartDetails({ id: 'car', name: 'x'.repeat(40), tags: ['Car'] }).name.length, 40);
});

test('old charts that already include All tags only gain the rest choice', () => {
  const stored = [{ id: 'car', name: 'Car', tags: ['Car'] }, { id: 'all-tags', name: 'All tags', tags: [] }];
  const upgraded = upgradeCharts(stored);

  assert.deepEqual(upgraded.map(chart => [chart.id, chart.rest]), [['car', 'other'], ['all-tags', 'other']]);

  // A chart that already chose keeps its choice while the others are upgraded.
  const mixed = upgradeCharts([{ id: 'all-tags', name: 'All tags', tags: [], rest: 'tags' }, { id: 'car', name: 'Car', tags: ['Car'] }]);

  assert.deepEqual(mixed.map(chart => chart.rest), ['tags', 'other']);
  assert.deepEqual(upgradeCharts([]), []);
});

test('saving and deleting charts work on a book stored before charts existed', () => {
  const book = emptyBook();

  delete book.charts;

  const saved = saveChart(book, { id: 'car', name: 'Car', tags: ['Car'] });

  assert.deepEqual(saved.charts.map(chart => chart.id), ['car']);
  assert.throws(() => deleteChart(book, 'car'), /already deleted/);
  assert.deepEqual(deleteChart(saved, 'car').charts, []);
  assert.throws(() => deleteChart(saved, 'missing'), /already deleted/);
});

test('transactions and schedules saved before tags existed are ignored by the usual tag order and counter', () => {
  const book = {
    schedules: [{ kind: 'expense' }],
    transactions: [{ kind: 'expense' }, { kind: 'expense', tags: ['A', 'B'] }, { kind: 'income', tags: ['Salary'] }]
  };

  assert.deepEqual(usualTagOrder(book), ['A', 'B']);
  assert.equal(chartCounter({ tags: ['A'], rest: 'other' })({}), undefined);
  assert.equal(chartCounter(ALL_TAGS_CHART, ['A'])({}), undefined);
  assert.equal(chartCounter({ tags: ['A'], rest: 'other' })({ tags: ['B'] }), undefined);
});

test('a tag the book list has not seen still counts on an every-tag chart unless it is hidden', () => {
  const counter = chartCounter({ ...ALL_TAGS_CHART, hidden: ['Gifts'] }, ['Food']);

  assert.equal(counter({ tags: ['New'] }), 'New');
  assert.equal(counter({ tags: ['Gifts'] }), undefined);
  assert.equal(counter({ tags: ['New', 'Food'] }), undefined);
  assert.equal(counter({ tags: ['Gifts', 'new'] }), 'new');
});

test('when tag pairs loop, the tag that wins the most remaining pairs goes first', () => {
  const transaction = tags => ({ kind: 'expense', tags });

  // A before B, B before C and C before A loop. C also comes before D and E, so it beats A and B
  // even though A is used more often.
  const book = {
    schedules: [],
    transactions: [['A', 'B'], ['B', 'C'], ['C', 'A'], ['C', 'D'], ['C', 'E'], ['A'], ['A'], ['A']].map(transaction)
  };

  assert.deepEqual(usualTagOrder(book), ['C', 'A', 'B', 'D', 'E']);
});

const mixed = [
  posted('a', 'expense', 1000, '2026-12-01', ['Groceries', 'Costco']),
  posted('b', 'expense', 2500, '2026-12-02', ['Costco']),
  posted('c', 'expense', 700, '2026-12-03', []),
  posted('d', 'expense', 1300, '2026-12-04', ['Car', 'Groceries', 'Fun']),
  posted('e', 'expense', 90, '2026-12-05', ['Fun']),
  posted('f', 'expense', 4100, '2026-12-06', ['Rent']),
  posted('g', 'expense', 333, '2026-12-07', ['car']),
  posted('h', 'income', 99999, '2026-12-08', ['Salary', 'Groceries']),
  posted('i', 'expense', 55, '2026-11-30', ['Rent']),
  posted('j', 'expense', 66, '2027-01-01', ['Rent'])
];

const everyChart = [
  { tags: [], rest: 'tags' },
  { tags: ['Fun'], rest: 'tags', hidden: ['Rent', 'Costco'] },
  { tags: [], rest: 'tags', hidden: ['Rent', 'Costco', 'Groceries', 'Car', 'Fun'] },
  { tags: ['Costco', 'Car'], rest: 'other' },
  { tags: ['Rent'], rest: 'hide' },
  { tags: ['Nothing used'], rest: 'other' }
];

test('on every kind of chart the rows, Untagged and Other add up to what was spent, and each expense counts once', () => {
  const allTags = usualTagOrder({ transactions: mixed, schedules: [] });
  const total = mixed.filter(transaction => transaction.kind === 'expense' && transaction.settledOn.startsWith('2026-12')).reduce((sum, transaction) => sum + transaction.amount, 0);

  for (const chart of everyChart) {
    const result = spendingBreakdown(mixed, chart, december, allTags);
    const rows = result.slices.reduce((sum, slice) => sum + slice.amount, 0);

    assert.equal(result.spent, total, JSON.stringify(chart));
    assert.equal(rows + result.mixed + result.untagged + result.other, total, JSON.stringify(chart));
    assert.equal(result.received, 99999, JSON.stringify(chart));
  }
});

test('an expense with no tags is Untagged on an every-tag chart and Other on the others', () => {
  const only = [posted('x', 'expense', 700, '2026-12-03', [])];
  const every = spendingBreakdown(only, { tags: [], rest: 'tags' }, december, []);
  const picked = spendingBreakdown(only, { tags: ['Car'], rest: 'other' }, december, []);
  const hidden = spendingBreakdown(only, { tags: ['Car'], rest: 'hide' }, december, []);

  assert.deepEqual([every.untagged, every.other], [700, 0]);
  assert.deepEqual([picked.untagged, picked.other], [0, 700]);
  assert.deepEqual([hidden.untagged, hidden.other], [0, 700]);
});

test('an expense whose only tags are hidden is Other, not Untagged', () => {
  const only = [posted('x', 'expense', 700, '2026-12-03', ['Rent'])];
  const result = spendingBreakdown(only, { tags: [], rest: 'tags', hidden: ['Rent'] }, december, ['Rent']);

  assert.deepEqual([result.untagged, result.other, result.slices], [0, 700, []]);
});

test('a tag used only on income never gets a row, even when an expense shares the transaction with it', () => {
  const book = { transactions: [posted('p', 'income', 5000, '2026-12-01', ['Salary', 'Bonus']), posted('x', 'expense', 100, '2026-12-02', ['Food'])], schedules: [] };
  const tags = usualTagOrder(book);
  const result = spendingBreakdown(book.transactions, { tags: [], rest: 'tags' }, december, tags);

  assert.deepEqual(tags, ['Food']);
  assert.deepEqual(result.slices.map(slice => slice.tag), ['Food']);
  assert.equal(result.received, 5000);
});

test('a chart over an empty book or an empty month has no rows and no totals', () => {
  assert.deepEqual(spendingBreakdown([], { tags: [], rest: 'tags' }, december, []), { spent: 0, received: 0, slices: [], untagged: 0, mixed: 0, other: 0, outside: 0 });
  assert.deepEqual(usualTagOrder({ transactions: [], schedules: [] }), []);

  const quiet = spendingBreakdown(mixed, { tags: ['Rent'], rest: 'other' }, { from: '2026-10-01', to: '2026-10-31' }, []);

  assert.deepEqual([quiet.spent, quiet.received, quiet.other], [0, 0, 0]);
  assert.deepEqual(quiet.slices, [{ tag: 'Rent', amount: 0 }]);
});

test('expenses on the first and last day of a period count in it, and the days either side do not', () => {
  const edge = [
    posted('a', 'expense', 1, '2026-11-30', ['T']), posted('b', 'expense', 10, '2026-12-01', ['T']),
    posted('c', 'expense', 100, '2026-12-31', ['T']), posted('d', 'expense', 1000, '2027-01-01', ['T'])
  ];

  assert.equal(spendingBreakdown(edge, { tags: ['T'], rest: 'other' }, december).spent, 110);
  assert.equal(spendingBreakdown(edge, { tags: ['T'], rest: 'other' }, { from: periodStart('year', '2026-12-31'), to: periodEnd('year', '2026-01-01') }).spent, 111);
});

test('the usual tag order does not depend on the order the transactions were added in', () => {
  const transactions = [
    posted('1', 'expense', 1, '2026-12-01', ['A', 'B']), posted('2', 'expense', 1, '2026-12-01', ['B', 'C']),
    posted('3', 'expense', 1, '2026-12-01', ['C', 'A']), posted('4', 'expense', 1, '2026-12-01', ['D']),
    posted('5', 'expense', 1, '2026-12-01', ['D']), posted('6', 'expense', 1, '2026-12-01', ['E'])
  ];

  const forward = usualTagOrder({ transactions, schedules: [] });

  assert.deepEqual(usualTagOrder({ transactions: [...transactions].reverse(), schedules: [] }), forward);
  assert.deepEqual(usualTagOrder({ transactions: [transactions[2], transactions[4], transactions[0], transactions[5], transactions[1], transactions[3]], schedules: [] }), forward);
  assert.deepEqual([...forward].sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(forward[0], 'D');
});

test('two tags used equally often and never together fall back to alphabetical order', () => {
  const transactions = [posted('1', 'expense', 1, '2026-12-01', ['Zoo']), posted('2', 'expense', 1, '2026-12-01', ['Art'])];

  assert.deepEqual(usualTagOrder({ transactions, schedules: [] }), ['Art', 'Zoo']);
  assert.deepEqual(usualTagOrder({ transactions: [...transactions].reverse(), schedules: [] }), ['Art', 'Zoo']);
});

test('two tags always typed in the same order keep it however the counts fall', () => {
  const transactions = [
    posted('1', 'expense', 1, '2026-12-01', ['Rare', 'Common']),
    ...Array.from({ length: 4 }, (_, index) => posted(`c${index}`, 'expense', 1, '2026-12-01', ['Common']))
  ];

  assert.deepEqual(usualTagOrder({ transactions, schedules: [] }), ['Rare', 'Common']);
});

test('two fresh devices both start with All tags, so importing one backup into the other leaves one and changes nothing', () => {
  const fresh = emptyBook();
  const restored = replaceBook(fresh, parseBackup(exportBackup(emptyBook())));

  assert.equal(restored.charts.length, 1);
  assert.equal(restored, fresh);
});

test('the All tags chart can be deleted in the domain, so the screen alone guards it and rebuilds it when missing', () => {
  const without = deleteChart(emptyBook(), 'all-tags');

  assert.deepEqual(without.charts, []);
  assert.deepEqual(saveChart(without, { ...ALL_TAGS_CHART, tags: [] }).charts, [{ ...ALL_TAGS_CHART, tags: [] }]);
});

test('chart names may use exactly forty characters and not forty-one, and the stored name has single spaces', () => {
  assert.equal(chartDetails({ id: 'c', name: 'n'.repeat(40), tags: ['A'] }).name.length, 40);
  assert.throws(() => chartDetails({ id: 'c', name: 'n'.repeat(41), tags: ['A'] }), /40 characters/);
  assert.equal(chartDetails({ id: 'c', name: `  ${'ab '.repeat(13)}  `, tags: ['A'] }).name, 'ab '.repeat(13).trim());
});

test('each expense opens under exactly one chart row, and the expenses of a row add up to its amount', () => {
  const groceries = [
    posted('patel', 'expense', 2024, '2026-12-02', ['Groceries', 'Patel']),
    posted('foods', 'expense', 6360, '2026-12-04', ['Whole Foods', 'Groceries']),
    posted('toll', 'expense', 1947, '2026-12-17', []),
    posted('massage', 'expense', 15500, '2026-12-17', ['Chinnu']),
    posted('loan', 'expense', 315000, '2026-12-02', ['Houston Home', 'EMI'])
  ];
  const chart = listed(['EMI', 'Groceries', 'Houston Home']);
  const rowOf = chartRowKey(chart);
  const breakdown = spendingBreakdown(groceries, chart, december);
  const sum = key => groceries.filter(item => rowOf(item) === key).reduce((total, item) => total + item.amount, 0);

  // A row with a picked tag never lands in Other, even when it also carries a tag the chart did not pick.
  assert.deepEqual(groceries.map(rowOf), ['t:groceries', 't:groceries', 'other', 'other', 'mixed']);
  assert.equal(sum('other'), breakdown.other);
  assert.equal(sum('mixed'), breakdown.mixed);
  assert.equal(sum('t:houston home'), 0);
  for (const slice of breakdown.slices) assert.equal(sum(`t:${slice.tag.toLowerCase()}`), slice.amount);

  const every = { tags: [], rest: 'tags', hidden: ['Chinnu'] };

  assert.deepEqual(groceries.map(chartRowKey(every, usualTagOrder({ transactions: groceries, schedules: [] }))).slice(2, 4), ['untagged', 'other']);
});

test('chart tab order preserves chart details and survives backup round trip', () => {
  const book = saveChart(saveChart(emptyBook(), { id: 'a', name: 'A', tags: ['Car'] }), { id: 'b', name: 'B', tags: ['Food'] });
  const current = book.charts.map(chart => chart.id);
  const ordered = reorderCharts(book, ['b', 'all-tags', 'a'], current);

  assert.deepEqual(ordered.charts, [book.charts[2], book.charts[0], book.charts[1]]);
  assert.deepEqual(book.charts.map(chart => chart.id), current);
  assert.deepEqual(parseBackup(exportBackup(ordered)).charts, ordered.charts);
  const edited = saveChart(ordered, { id: 'a', name: 'A2', tags: ['Rent'] });

  assert.deepEqual(edited.charts.map(chart => chart.id), ['b', 'all-tags', 'a']);
});

test('reordering refuses stale, missing or duplicated chart identifiers', () => {
  const book = saveChart(emptyBook(), { id: 'a', name: 'A', tags: ['Car'] });

  assert.throws(() => reorderCharts(book, ['a', 'all-tags'], ['a', 'all-tags']), /charts changed/);
  for (const ids of [['a'], ['a', 'a'], ['a', 'unknown']]) {
    assert.throws(() => reorderCharts(book, ids, ['all-tags', 'a']), /Keep every chart/);
  }
  const edited = saveChart(book, { id: 'a', name: 'Updated', tags: ['Food'] });

  assert.equal(reorderCharts(edited, ['a', 'all-tags'], ['all-tags', 'a']).charts[0].name, 'Updated');
});

test('visible tag reorder uses the editor order, retains absent slots, ignores legacy display metadata', () => {
  const book = saveChart(emptyBook(), { id: 'sample', name: 'Sample', tags: ['Car', 'Absent', 'Transport'], rest: 'other', displayOrder: ['other', 't:transport', 't:car'] });
  const chart = book.charts.at(-1);
  const expected = ['t:car', 't:transport'];
  const rows = ['other', 't:transport', 't:car'].map(key => ({ key }));
  assert.deepEqual(orderDisplayRows(rows, chart).map(row => row.key), [...expected, 'other']);
  const ordered = reorderChartTags(book, { id: chart.id, keys: ['t:transport', 't:car'], expected, revision: book.revision });
  const changed = ordered.charts.at(-1);
  assert.deepEqual(changed.tags, ['Transport', 'Absent', 'Car']);
  assert.deepEqual(orderDisplayRows(rows, changed).map(row => row.key), ['t:transport', 't:car', 'other']);
  assert.deepEqual(parseBackup(exportBackup(ordered)).charts, ordered.charts);
  assert.throws(() => reorderChartTags({ ...ordered, revision: ordered.revision + 1 }, { id: chart.id, keys: expected, expected, revision: ordered.revision }), /chart changed/);
  assert.throws(() => reorderChartTags(ordered, { id: chart.id, keys: ['t:car', 't:car'], expected: ['other', 't:car'], revision: ordered.revision }), /Keep every/);
  assert.throws(() => chartDetails({ ...chart, displayOrder: ['unexpected'] }), /Invalid chart display row/);
});

test('display ordering follows a tag rename/merge including every-tag chart with no explicit allocation order', () => {
  let book = emptyBook();
  book = { ...book, transactions: [posted('a', 'expense', 100, '2026-12-01', ['Car', 'Transport'])] };
  book = saveChart(book, { ...ALL_TAGS_CHART, displayOrder: ['t:car', 'untagged', 't:transport', 'other'] });
  const renamed = renameTag(book, { from: 'Car', to: 'Transport' });

  assert.deepEqual(renamed.charts[0].displayOrder, ['t:transport', 'untagged', 'other']);
  assert.deepEqual(renamed.charts[0].tags, []);
});

test('every-tag reorder changes only display, never counting', () => {
  const book = { ...emptyBook(), transactions: [...history, posted('car-alone', 'expense', 100, '2026-12-01', ['Car'])] };
  const chart = book.charts[0];
  const usual = usualTagOrder(book);
  const initial = chartOrder(chart, usual);
  const expected = initial.filter(tag => ['car', 'transport'].includes(tag.toLowerCase())).map(tag => `t:${tag.toLowerCase()}`);
  assert.deepEqual(chart.tags, []);
  const next = reorderChartTags(book, { id: chart.id, keys: [...expected].reverse(), expected, revision: book.revision }).charts[0];
  assert.equal(chartRowKey(chart, usual)(history[2]), 'mixed');
  assert.equal(chartRowKey(next, usual)(history[2]), 'mixed');
  assert.deepEqual(next.tags.filter(tag => !['car','transport'].includes(tag.toLowerCase())), initial.filter(tag => !['car','transport'].includes(tag.toLowerCase())));
  assert.equal(spendingBreakdown(history, next, december, usual).mixed, spendingBreakdown(history, chart, december, usual).mixed);
});
