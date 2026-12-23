import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceBook } from '../src/js/domain/backup.js';
import { deriveBook, renameTag, saveTransaction } from '../src/js/domain/book.js';
import { emptyBook, starterTags, transactionDetails, bookTags, matchTagSpelling, normalizeTags, upgradeBook } from '../src/js/domain/records.js';
import { contextualTags, descriptionSuggestions, descriptionTags, rankTags, suggestedTags } from '../src/js/domain/suggestions.js';
import { changeSchedule, findTransaction } from '../src/js/domain/recurrence.js';
import { transactionName, searchRecords, tagDetail, UNTAGGED } from '../src/js/state/view-state.js';
import { matchesFilter } from '../src/js/domain/filters.js';
import { asVersion } from './legacy-backup.js';

const today = '2026-04-01';

function add(book, id, tags, extra = {}) {
  return saveTransaction(book, {
    id, expectedVersion: null, kind: 'expense', amount: 100, date: today, description: '', category: '', tags, ...extra
  }, today);
}

/** Records carrying any of these tags, as one Transactions tag filter keeps them. */
const withTags = (records, tags) => records.filter(matchesFilter({ include: tags, exclude: [], match: 'any' }));

test('tags are trimmed, unhashed and deduplicated without regard to case', () => {
  assert.deepEqual(normalizeTags([' #Car ', 'car', 'EMI', '  road   trip ', '', '#']), ['Car', 'EMI', 'road trip']);
  assert.deepEqual(normalizeTags(), []);
  assert.throws(() => normalizeTags('Car'), /tags as text/);
  assert.throws(() => normalizeTags(['x'.repeat(25)]), /24 characters/);
  assert.deepEqual(normalizeTags(['x'.repeat(24)]), ['x'.repeat(24)]);
  assert.throws(() => normalizeTags(Array.from({ length: 11 }, (_, index) => `t${index}`)), /10 tags/);
  assert.deepEqual(matchTagSpelling(['CAR', 'new'], ['Car', 'EMI']), ['Car', 'new']);
});

test('a new transaction reuses the spelling already in the book, and editing the only use can change it', () => {
  let book = add(emptyBook(), 'fuel', ['Car']);

  book = add(book, 'emi', ['car', 'emi']);
  assert.deepEqual(book.transactions.find(transaction => transaction.id === 'emi').tags, ['Car', 'emi']);
  assert.deepEqual(bookTags(book), ['Car', 'emi']);

  const solo = add(emptyBook(), 'one', ['car']);
  const renamed = saveTransaction(solo, { ...solo.transactions[0], expectedVersion: solo.transactions[0].version, tags: ['Car'] }, today);

  assert.deepEqual(renamed.transactions[0].tags, ['Car']);
});

test('schedule occurrences carry the schedule tags and old records without tags read as none', () => {
  let book = add(emptyBook(), 'fuel', ['Car']);

  book = changeSchedule(book, {
    id: 'loan', expectedVersion: null, kind: 'expense', amount: 4500, description: 'Car EMI',
    anchor: today, frequency: 'monthly', tags: ['CAR', 'EMI']
  }, today);

  assert.deepEqual(findTransaction(book, 'r:loan:2026-05-01').tags, ['Car', 'EMI']);

  const legacy = { ...emptyBook(), transactions: [{ ...book.transactions[0], tags: undefined }] };

  assert.deepEqual(bookTags(legacy), []);
  assert.equal(deriveBook(legacy, today).history.length, 1);
});

test('search matches tags', () => {
  const records = [{ description: 'Fuel', tags: ['Car'] }, { description: 'Lunch' }];

  assert.deepEqual(searchRecords(records, 'car').map(record => record.description), ['Fuel']);
});

test('backups round-trip tags, records saved before tags export, format 5 categories become tags and format 4 imports with none', () => {
  let book = add(emptyBook(), 'fuel', ['Car']);

  book = changeSchedule(book, {
    id: 'loan', expectedVersion: null, kind: 'expense', amount: 4500, description: 'Car EMI',
    anchor: today, frequency: 'monthly', tags: ['Car', 'EMI']
  }, today);

  const restored = replaceBook(emptyBook(), parseBackup(exportBackup(book)));

  assert.deepEqual(restored.transactions[0].tags, ['Car']);
  assert.deepEqual(restored.schedules[0].tags, ['Car', 'EMI']);

  const strip = ({ tags: _tags, ...record }) => record;

  const old = {
    ...book,
    transactions: book.transactions.map(strip),
    schedules: book.schedules.map(schedule => ({ ...strip(schedule), periods: schedule.periods.map(strip) }))
  };

  const json = JSON.parse(exportBackup(old));

  assert.equal(json.version, 10);
  assert.deepEqual(replaceBook(emptyBook(), parseBackup(JSON.stringify(json))).schedules[0].tags, []);

  const v5 = JSON.parse(exportBackup(book));

  asVersion(v5, 5).entries[0].category = 'Transport';
  assert.deepEqual(parseBackup(JSON.stringify(v5)).transactions[0].tags, ['Transport', 'Car']);

  delete json.book.transactions[0].tags;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  asVersion(json, 4);
  assert.deepEqual(parseBackup(JSON.stringify(json)).transactions[0].tags, []);
});

test('a category becomes the first tag, EMI by its short name, within the tag limit', () => {
  const base = { kind: 'expense', amount: 100, description: '' };

  assert.deepEqual(transactionDetails({ ...base, category: 'Groceries', tags: ['Amazon'] }), { ...base, tags: ['Groceries', 'Amazon'] });
  assert.deepEqual(transactionDetails({ ...base, category: 'Installments (EMI)', tags: ['emi', 'Car'] }).tags, ['EMI', 'Car']);
  assert.deepEqual(transactionDetails({ ...base, category: '', tags: [] }).tags, []);
  assert.equal(transactionDetails({ ...base, category: 'Shopping', tags: Array.from({ length: 10 }, (_, index) => `t${index}`) }).tags.length, 10);
  assert.deepEqual(transactionDetails({ ...base, category: 'Other', tags: ['Amazon'] }).tags, ['Amazon']);
});

test('a stored book moves categories into tags, in one spelling, and an upgraded one is left alone', () => {
  const transaction = (id, category, tags) => ({ id, kind: 'expense', amount: 100, description: '', category, tags, date: today, status: 'posted', settledOn: today, seriesId: null, occurrenceOn: null, version: 1 });
  const period = { kind: 'expense', amount: 50, description: 'Netflix', category: 'Subscriptions', anchor: today, frequency: 'monthly', endsOn: null, paycheck: false, from: today, until: null, version: 1 };

  const stored = {
    ...emptyBook(),
    transactions: [transaction('a', 'Groceries', ['groceries', 'Amazon']), transaction('b', '', ['GROCERIES'])],
    schedules: [{ ...period, id: 'tv', paused: false, periods: [period] }]
  };

  const upgraded = upgradeBook(stored);

  assert.deepEqual(upgraded.transactions.map(item => [Object.hasOwn(item, 'category'), item.tags]), [[false, ['Groceries', 'Amazon']], [false, ['Groceries']]]);
  assert.deepEqual([upgraded.schedules[0].tags, upgraded.schedules[0].periods[0].tags], [['Subscriptions'], ['Subscriptions']]);
  assert.equal(upgradeBook(upgraded), upgraded);
  assert.equal(findTransaction(upgraded, 'r:tv:2026-05-01').tags[0], 'Subscriptions');
});

test('names fall back to the first tag, details skip it, and the tag filter keeps records with any chosen tag', () => {
  const plain = { kind: 'expense', description: '', tags: ['Groceries', 'Amazon'] };

  assert.equal(transactionName(plain), 'Groceries');
  assert.equal(tagDetail(plain), '#Amazon');
  assert.equal(tagDetail({ ...plain, description: 'Weekly shop' }), '#Groceries · #Amazon');
  // A description that matches a tag keeps the tag visible: Costco tagged #Costco still shows it.
  assert.equal(tagDetail({ ...plain, description: 'groceries' }), '#Groceries · #Amazon');
  assert.equal(transactionName({ kind: 'income', description: '', tags: [] }), 'Income');
  const records = [plain, { kind: 'expense', description: 'Cash', tags: [] }, { description: 'Old' }, { kind: 'expense', description: 'Fuel', tags: ['Car'] }];

  assert.deepEqual(withTags(records, [UNTAGGED]).map(transactionName), ['Cash', 'Old']);
  assert.deepEqual(withTags(records, ['amazon', 'car']).map(transactionName), ['Groceries', 'Fuel']);
  assert.deepEqual(withTags(records, ['car', UNTAGGED]).map(transactionName), ['Cash', 'Old', 'Fuel']);
  assert.deepEqual(withTags(records, ['gone']), []);
});

test('renaming a tag changes every transaction, schedule and chart, and merges onto a tag already in use', () => {
  let book = add(add(emptyBook(), 'a', ['Whole Foods', 'Groceries']), 'b', ['whole foods']);

  book = changeSchedule(book, {
    id: 'box', expectedVersion: null, kind: 'expense', amount: 3000, description: 'Veg box',
    anchor: today, frequency: 'monthly', tags: ['Whole Foods']
  }, today);
  book = { ...book, revision: 5, charts: [
    { id: 'all-tags', name: 'All tags', tags: ['Groceries'], rest: 'tags', hidden: ['Whole Foods'] },
    { id: 'food', name: 'Food', tags: ['Whole Foods', 'Dining'], rest: 'other' }
  ] };

  const renamed = renameTag(book, { from: 'WHOLE FOODS', to: ' #Costco ' });

  assert.deepEqual(renamed.transactions.map(transaction => [transaction.tags, transaction.version]), [[['Costco', 'Groceries'], 6], [['Costco'], 6]]);
  assert.deepEqual(renamed.schedules[0].tags, ['Costco']);
  assert.deepEqual(renamed.schedules[0].periods.map(period => period.tags), [['Costco']]);
  assert.equal(renamed.schedules[0].version, 6);
  assert.deepEqual(findTransaction(renamed, 'r:box:2026-05-01').tags, ['Costco']);
  assert.deepEqual(renamed.charts[0].hidden, ['Costco']);
  assert.deepEqual(renamed.charts[1].tags, ['Costco', 'Dining']);

  // Onto a tag in use: one tag under its existing spelling, and a hidden tag that is now listed stays listed.
  const merged = renameTag(book, { from: 'Whole Foods', to: 'groceries' });

  assert.deepEqual(merged.transactions.map(transaction => transaction.tags), [['Groceries'], ['Groceries']]);
  assert.deepEqual(merged.charts[0], { id: 'all-tags', name: 'All tags', tags: ['Groceries'], rest: 'tags' });

  // Case alone respells; records without the tag are left as they were.
  const respelled = renameTag(book, { from: 'groceries', to: 'GROCERIES' });

  assert.deepEqual(respelled.transactions[0].tags, ['Whole Foods', 'GROCERIES']);
  assert.equal(respelled.transactions[1], book.transactions[1]);
  assert.equal(respelled.schedules[0], book.schedules[0]);

  assert.throws(() => renameTag(book, { from: 'Whole Foods', to: ' # ' }), /new name/);
  assert.throws(() => renameTag(book, { from: 'Whole Foods', to: 'x'.repeat(25) }), /at most 24/);
  assert.throws(() => renameTag(book, { from: 'Gone', to: 'New' }), /no longer in use/);
});

test('renaming a tag works on a book stored before charts existed', () => {
  const book = add(emptyBook(), 'fuel', ['Car']);

  delete book.charts;

  const renamed = renameTag(book, { from: 'car', to: 'Vehicle' });

  assert.deepEqual(renamed.transactions[0].tags, ['Vehicle']);
  assert.deepEqual(renamed.charts, []);
});

test('ten distinct tags are allowed, the eleventh is not, and a repeat does not count toward the limit', () => {
  const ten = Array.from({ length: 10 }, (_, index) => `t${index}`);

  assert.deepEqual(normalizeTags(ten), ten);
  assert.deepEqual(normalizeTags([...ten, 'T3', ' #t9 ']), ten);
  assert.throws(() => normalizeTags([...ten, 't10']), /at most 10 tags/);
  assert.deepEqual(normalizeTags([...ten, '  ', '#']), ten);
});

test('blank, hash-only and padded tags are cleaned before the length rules apply', () => {
  assert.deepEqual(normalizeTags(['', '   ', '#', '##', ' # ']), []);
  assert.deepEqual(normalizeTags(['##Car', '#  Car ']), ['Car']);
  assert.deepEqual(normalizeTags(['#' + 'x'.repeat(24)]), ['x'.repeat(24)]);
  assert.throws(() => normalizeTags(['#' + 'x'.repeat(25)]), /24 characters/);
  assert.deepEqual(normalizeTags(['  a \t  b\n c  ']), ['a b c']);
  assert.deepEqual(normalizeTags(['Straße', 'STRASSE']), ['Straße', 'STRASSE']);
  assert.deepEqual(normalizeTags(['ÉCOLE', 'école']), ['ÉCOLE']);
});

test('an old category already spelled differently as a tag becomes that one tag, even when it fills the limit', () => {
  const base = { kind: 'expense', amount: 100, description: '' };
  const ten = Array.from({ length: 10 }, (_, index) => `t${index}`);

  assert.deepEqual(transactionDetails({ ...base, category: 'groceries', tags: ['Groceries', 'Amazon'] }).tags, ['groceries', 'Amazon']);
  assert.deepEqual(transactionDetails({ ...base, category: 'Health', tags: ten }).tags, ['Health', ...ten.slice(0, 9)]);
  assert.deepEqual(transactionDetails({ ...base, category: 42, tags: ['a'] }).tags, ['a']);
  assert.throws(() => transactionDetails({ ...base, tags: ten.concat('t10') }), /at most 10 tags/);
});

test('fields this app does not know are not kept on a transaction or a schedule', () => {
  const details = transactionDetails({ kind: 'expense', amount: 100, description: ' Lunch ', tags: ['Food'], secret: 'x', id: 'nope' });

  assert.deepEqual(details, { kind: 'expense', amount: 100, description: 'Lunch', tags: ['Food'] });
});

test('a book saved before tags existed lists no tags, searches and filters without error and renames nothing', () => {
  const old = { id: 'old', kind: 'expense', amount: 100, description: 'Coffee', date: today, status: 'posted', settledOn: today, seriesId: null, occurrenceOn: null, version: 1 };
  const book = { ...emptyBook(), transactions: [old] };

  assert.deepEqual(bookTags(book), []);
  assert.deepEqual(searchRecords(book.transactions, 'coffee'), [old]);
  assert.deepEqual(withTags(book.transactions, [UNTAGGED]), [old]);
  assert.deepEqual(searchRecords(book.transactions, '#food'), []);
  assert.throws(() => renameTag(book, { from: 'food', to: 'meals' }), /no longer in use/);
});

test('search finds a tag with or without its hash, in any case, and a description by part of a word', () => {
  const records = [
    { description: 'Weekly shop', kind: 'expense', tags: ['Groceries'] },
    { description: 'Gas bill', kind: 'expense', tags: ['Utilities'] },
    { description: '', kind: 'income', tags: [] }
  ];

  assert.deepEqual(searchRecords(records, 'GROCER').map(record => record.description), ['Weekly shop']);
  assert.deepEqual(searchRecords(records, '  utilities ').map(record => record.description), ['Gas bill']);
  assert.deepEqual(searchRecords(records, 'ekly sh').map(record => record.description), ['Weekly shop']);
  assert.deepEqual(searchRecords(records, 'INCOME').length, 1);
  assert.equal(searchRecords(records, '   '), records);
  assert.deepEqual(searchRecords(records, 'zzz'), []);
});

test('tag suggestions start with the most used for the type, then put the tags usually paired with the chosen ones first', () => {
  let book = emptyBook();
  let n = 0;
  const record = (tags, kind = 'expense') => { book = { ...add(book, `e${n += 1}`, tags, { kind }), revision: n }; };

  record(['Groceries']); record(['Groceries']); record(['Groceries']);
  record(['Car', 'Fuel']); record(['Car', 'Fuel']); record(['Car', 'Insurance']);
  record(['Salary'], 'income'); record(['Salary'], 'income'); record(['Salary'], 'income'); record(['Salary'], 'income');

  // Nothing chosen: most used on this type first, so Salary leads only for income.
  assert.deepEqual(rankTags(book, { kind: 'expense' }).slice(0, 3), ['Car', 'Groceries', 'Fuel']);
  assert.equal(rankTags(book, { kind: 'income' })[0], 'Salary');

  // Car chosen: what was recorded with Car comes next, most often first.
  assert.deepEqual(rankTags(book, { chosen: ['car'], kind: 'expense' }).slice(0, 3), ['Car', 'Fuel', 'Insurance']);

  // Car and Fuel chosen: nothing else was recorded with both or with Fuel, so Insurance, once paired with Car, beats Groceries.
  assert.deepEqual(rankTags(book, { chosen: ['Car', 'Fuel'], kind: 'expense' }), ['Car', 'Fuel', 'Insurance', 'Groceries', 'Salary']);

  assert.deepEqual(contextualTags(book, { chosen: ['CAR'], kind: 'expense' }), ['Car', 'Fuel', 'Insurance']);
  assert.deepEqual(contextualTags(book, { chosen: ['Holiday'], kind: 'expense' }), []);
  assert.deepEqual(contextualTags(book, { kind: 'income' }), ['Salary']);

  // A new pairing still offers every tag.
  assert.equal(rankTags(book, { chosen: ['Holiday'], kind: 'expense' }).length, 5);
  assert.deepEqual(rankTags(emptyBook(), { chosen: ['Car'] }), []);
});

test('tag suggestions count schedules and their recorded dates, and match chosen tags in any case', () => {
  let book = changeSchedule(emptyBook(), {
    id: 'netflix', expectedVersion: null, kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Subscriptions', 'Streaming'], anchor: today, frequency: 'monthly'
  }, today);

  book = { ...add(book, 'gym', ['Subscriptions', 'Health']), revision: 1 };
  book = { ...add(book, 'tv', ['subscriptions', 'Streaming']), revision: 2 };

  assert.deepEqual(rankTags(book, { chosen: ['SUBSCRIPTIONS'], kind: 'expense' }), ['Subscriptions', 'Streaming', 'Health']);
});

test('description suggestions list what was typed before on this type, starting matches first, most used and in its usual spelling', () => {
  let book = emptyBook();
  let n = 0;
  const record = (description, tags = [], kind = 'expense') => { book = { ...add(book, `d${n += 1}`, tags, { description, kind }), revision: n }; };

  record('Shell', ['Car', 'Fuel']); record('shell ', ['Fuel']); record('Shell', ['Car', 'Fuel']);
  record('Whole Foods', ['Groceries']); record('Seashells', ['Gifts']); record('Salary', ['Salary'], 'income');

  assert.deepEqual(descriptionSuggestions(book, '', 'expense'), ['Shell', 'Seashells', 'Whole Foods']);
  assert.deepEqual(descriptionSuggestions(book, 'sh', 'expense'), ['Shell', 'Seashells']);
  assert.deepEqual(descriptionSuggestions(book, 'SHELL', 'expense'), ['Seashells']);
  assert.deepEqual(descriptionSuggestions(book, 'sa', 'expense'), []);
  assert.deepEqual(descriptionSuggestions(book, 'sa', 'income'), ['Salary']);
  assert.equal(descriptionSuggestions(book, '', 'expense', 1).length, 1);

  assert.deepEqual(descriptionTags(book, ' shell', 'expense'), ['Fuel', 'Car']);
  assert.deepEqual(descriptionTags(book, 'Shel', 'expense'), []);
  assert.deepEqual(descriptionTags(book, 'Salary', 'expense'), []);
  assert.deepEqual(descriptionTags(book, '', 'expense'), []);
});

test('suggestions follow each saved book, and the same book gives the same answer from its kept index', () => {
  let book = { ...add(emptyBook(), 'a', ['Car', 'Fuel'], { description: 'Shell' }), revision: 1 };

  assert.deepEqual(descriptionTags(book, 'Shell', 'expense'), ['Car', 'Fuel']);
  assert.deepEqual(rankTags(book, { chosen: ['Car'], kind: 'expense' }), rankTags(book, { chosen: ['Car'], kind: 'expense' }));

  book = { ...add(book, 'b', ['Fuel', 'Snacks'], { description: 'shell' }), revision: 2 };

  assert.deepEqual(descriptionTags(book, 'SHELL', 'expense'), ['Fuel', 'Car', 'Snacks']);
  assert.deepEqual(rankTags(book, { chosen: ['Fuel'], kind: 'expense' }), ['Fuel', 'Car', 'Snacks']);
  assert.deepEqual(descriptionSuggestions(book, '', 'expense'), ['Shell']);
});

test('description suggestions include schedules, and fill up with containing matches after the starting ones within the limit', () => {
  let book = changeSchedule(emptyBook(), {
    id: 'netflix', expectedVersion: null, kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Streaming'], anchor: today, frequency: 'monthly'
  }, today);
  let n = 0;
  const record = description => { book = { ...add(book, `s${n += 1}`, [], { description }), revision: n }; };

  record('Net bill'); record('Internet'); record('Internet'); record('Cabinet'); record('Nets');

  assert.deepEqual(descriptionSuggestions(book, 'net', 'expense'), ['Net bill', 'Netflix', 'Nets', 'Internet', 'Cabinet']);
  assert.deepEqual(descriptionSuggestions(book, 'net', 'expense', 2), ['Net bill', 'Netflix']);
  assert.deepEqual(descriptionSuggestions(book, 'ine', 'expense', 3), ['Cabinet']);
  assert.deepEqual(descriptionTags(book, 'netflix', 'expense'), ['Streaming']);
});

test('starter tags are suggested only until the book has tags, so a renamed starter tag stays gone', () => {
  assert.deepEqual(suggestedTags(emptyBook(), { kind: 'expense' }), starterTags);

  let book = saveTransaction(emptyBook(), { id: 'meal', currency: 'USD', kind: 'expense', amount: 1200, description: 'Lunch', tags: ['Dining'], date: today, expectedVersion: null }, today);

  book = renameTag(book, { from: 'Dining', to: 'Food' });

  assert.deepEqual(suggestedTags(book, { kind: 'expense' }), ['Food']);
  assert.deepEqual(suggestedTags(book, { chosen: ['Food'], kind: 'income' }), ['Food']);
});

test('a repeating record suggests the tags schedules use first, learned from the book', () => {
  let book = emptyBook();

  for (const [id, tags] of [['a', ['Food']], ['b', ['Food']], ['c', ['Food']], ['f', ['Food']], ['d', ['Groceries']], ['e', ['Groceries']], ['g', ['Groceries']]]) {
    book = saveTransaction(book, { id, currency: 'USD', kind: 'expense', amount: 500, description: '', tags, date: today, expectedVersion: null }, today);
  }

  book = changeSchedule(book, { id: 'card', kind: 'expense', amount: 2000, description: 'Card', tags: ['EMI'], anchor: today, frequency: 'monthly', expectedVersion: null }, today);
  book = changeSchedule(book, { id: 'tv', kind: 'expense', amount: 900, description: 'TV', tags: ['Subscriptions'], anchor: today, frequency: 'monthly', expectedVersion: null }, today);
  book = changeSchedule(book, { id: 'loan', kind: 'expense', amount: 9000, description: 'Loan', tags: ['EMI'], anchor: today, frequency: 'monthly', expectedVersion: null }, today);
  book = changeSchedule(book, { id: 'pay', kind: 'income', amount: 9000, description: 'Pay', tags: ['Salary'], anchor: today, frequency: 'monthly', expectedVersion: null }, today);

  assert.deepEqual(rankTags(book, { kind: 'expense' }).slice(0, 2), ['Food', 'Groceries']);
  assert.deepEqual(rankTags(book, { kind: 'expense', repeating: true }).slice(0, 3), ['EMI', 'Subscriptions', 'Food']);
  assert.deepEqual(rankTags(book, { kind: 'income', repeating: true })[0], 'Salary');
  assert.deepEqual(contextualTags(book, { kind: 'expense', repeating: true }), ['EMI', 'Subscriptions']);
});
