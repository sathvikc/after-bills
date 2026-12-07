import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceLedger } from '../src/js/domain/backup.js';
import { deriveLedger, renameTag, saveEntry } from '../src/js/domain/ledger.js';
import { emptyLedger, entryDetails, ledgerTags, matchTagSpelling, normalizeTags, upgradeLedger } from '../src/js/domain/records.js';
import { descriptionSuggestions, descriptionTags, rankTags } from '../src/js/domain/suggestions.js';
import { changeSchedule, findEntry } from '../src/js/domain/recurrence.js';
import { entryName, searchRecords, tagDetail, UNTAGGED, withTags } from '../src/js/state/view-state.js';

const today = '2026-04-01';

function add(ledger, id, tags, extra = {}) {
  return saveEntry(ledger, {
    id, expectedVersion: null, kind: 'expense', amount: 100, date: today, description: '', category: '', tags, ...extra
  }, today);
}

test('tags are trimmed, unhashed and deduplicated without regard to case', () => {
  assert.deepEqual(normalizeTags([' #Car ', 'car', 'EMI', '  road   trip ', '', '#']), ['Car', 'EMI', 'road trip']);
  assert.deepEqual(normalizeTags(), []);
  assert.throws(() => normalizeTags('Car'), /tags as text/);
  assert.throws(() => normalizeTags(['x'.repeat(25)]), /24 characters/);
  assert.deepEqual(normalizeTags(['x'.repeat(24)]), ['x'.repeat(24)]);
  assert.throws(() => normalizeTags(Array.from({ length: 11 }, (_, index) => `t${index}`)), /10 tags/);
  assert.deepEqual(matchTagSpelling(['CAR', 'new'], ['Car', 'EMI']), ['Car', 'new']);
});

test('a new entry reuses the spelling already in the ledger, and editing the only use can change it', () => {
  let ledger = add(emptyLedger(), 'fuel', ['Car']);

  ledger = add(ledger, 'emi', ['car', 'emi']);
  assert.deepEqual(ledger.entries.find(entry => entry.id === 'emi').tags, ['Car', 'emi']);
  assert.deepEqual(ledgerTags(ledger), ['Car', 'emi']);

  const solo = add(emptyLedger(), 'one', ['car']);
  const renamed = saveEntry(solo, { ...solo.entries[0], expectedVersion: solo.entries[0].version, tags: ['Car'] }, today);

  assert.deepEqual(renamed.entries[0].tags, ['Car']);
});

test('schedule occurrences carry the schedule tags and old records without tags read as none', () => {
  let ledger = add(emptyLedger(), 'fuel', ['Car']);

  ledger = changeSchedule(ledger, {
    id: 'loan', expectedVersion: null, kind: 'expense', amount: 4500, description: 'Car EMI',
    anchor: today, frequency: 'monthly', tags: ['CAR', 'EMI']
  }, today);

  assert.deepEqual(findEntry(ledger, 'r:loan:2026-05-01').tags, ['Car', 'EMI']);

  const legacy = { ...emptyLedger(), entries: [{ ...ledger.entries[0], tags: undefined }] };

  assert.deepEqual(ledgerTags(legacy), []);
  assert.equal(deriveLedger(legacy, today).history.length, 1);
});

test('search matches tags', () => {
  const records = [{ description: 'Fuel', tags: ['Car'] }, { description: 'Lunch' }];

  assert.deepEqual(searchRecords(records, 'car').map(record => record.description), ['Fuel']);
});

test('backups round-trip tags, records saved before tags export, format 5 categories become tags and format 4 imports with none', () => {
  let ledger = add(emptyLedger(), 'fuel', ['Car']);

  ledger = changeSchedule(ledger, {
    id: 'loan', expectedVersion: null, kind: 'expense', amount: 4500, description: 'Car EMI',
    anchor: today, frequency: 'monthly', tags: ['Car', 'EMI']
  }, today);

  const restored = replaceLedger(emptyLedger(), parseBackup(exportBackup(ledger)));

  assert.deepEqual(restored.entries[0].tags, ['Car']);
  assert.deepEqual(restored.schedules[0].tags, ['Car', 'EMI']);

  const strip = ({ tags: _tags, ...record }) => record;

  const old = {
    ...ledger,
    entries: ledger.entries.map(strip),
    schedules: ledger.schedules.map(schedule => ({ ...strip(schedule), periods: schedule.periods.map(strip) }))
  };

  const json = JSON.parse(exportBackup(old));

  assert.equal(json.version, 8);
  assert.deepEqual(replaceLedger(emptyLedger(), parseBackup(JSON.stringify(json))).schedules[0].tags, []);

  const v5 = JSON.parse(exportBackup(ledger));

  v5.version = 5;
  v5.ledger.entries[0].category = 'Transport';
  assert.deepEqual(parseBackup(JSON.stringify(v5)).entries[0].tags, ['Transport', 'Car']);

  delete json.ledger.entries[0].tags;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  json.version = 4;
  assert.deepEqual(parseBackup(JSON.stringify(json)).entries[0].tags, []);
});

test('a category becomes the first tag, EMI by its short name, within the tag limit', () => {
  const base = { kind: 'expense', amount: 100, description: '' };

  assert.deepEqual(entryDetails({ ...base, category: 'Groceries', tags: ['Amazon'] }), { ...base, tags: ['Groceries', 'Amazon'] });
  assert.deepEqual(entryDetails({ ...base, category: 'Installments (EMI)', tags: ['emi', 'Car'] }).tags, ['EMI', 'Car']);
  assert.deepEqual(entryDetails({ ...base, category: '', tags: [] }).tags, []);
  assert.equal(entryDetails({ ...base, category: 'Shopping', tags: Array.from({ length: 10 }, (_, index) => `t${index}`) }).tags.length, 10);
  assert.deepEqual(entryDetails({ ...base, category: 'Other', tags: ['Amazon'] }).tags, ['Amazon']);
});

test('a stored ledger moves categories into tags, in one spelling, and an upgraded one is left alone', () => {
  const entry = (id, category, tags) => ({ id, kind: 'expense', amount: 100, description: '', category, tags, date: today, status: 'posted', settledOn: today, seriesId: null, occurrenceOn: null, version: 1 });
  const period = { kind: 'expense', amount: 50, description: 'Netflix', category: 'Subscriptions', anchor: today, frequency: 'monthly', endsOn: null, paycheck: false, from: today, until: null, version: 1 };

  const stored = {
    ...emptyLedger(),
    entries: [entry('a', 'Groceries', ['groceries', 'Amazon']), entry('b', '', ['GROCERIES'])],
    schedules: [{ ...period, id: 'tv', paused: false, periods: [period] }]
  };

  const upgraded = upgradeLedger(stored);

  assert.deepEqual(upgraded.entries.map(item => [Object.hasOwn(item, 'category'), item.tags]), [[false, ['Groceries', 'Amazon']], [false, ['Groceries']]]);
  assert.deepEqual([upgraded.schedules[0].tags, upgraded.schedules[0].periods[0].tags], [['Subscriptions'], ['Subscriptions']]);
  assert.equal(upgradeLedger(upgraded), upgraded);
  assert.equal(findEntry(upgraded, 'r:tv:2026-05-01').tags[0], 'Subscriptions');
});

test('names fall back to the first tag, details skip it, and the tag filter keeps records with any chosen tag', () => {
  const plain = { kind: 'expense', description: '', tags: ['Groceries', 'Amazon'] };

  assert.equal(entryName(plain), 'Groceries');
  assert.equal(tagDetail(plain), '#Amazon');
  assert.equal(tagDetail({ ...plain, description: 'Weekly shop' }), '#Groceries · #Amazon');
  // A description that matches a tag keeps the tag visible: Costco tagged #Costco still shows it.
  assert.equal(tagDetail({ ...plain, description: 'groceries' }), '#Groceries · #Amazon');
  assert.equal(entryName({ kind: 'income', description: '', tags: [] }), 'Income');
  const records = [plain, { kind: 'expense', description: 'Cash', tags: [] }, { description: 'Old' }, { kind: 'expense', description: 'Fuel', tags: ['Car'] }];

  assert.deepEqual(withTags(records, [UNTAGGED]).map(entryName), ['Cash', 'Old']);
  assert.deepEqual(withTags(records, ['amazon', 'car']).map(entryName), ['Groceries', 'Fuel']);
  assert.deepEqual(withTags(records, ['car', UNTAGGED]).map(entryName), ['Cash', 'Old', 'Fuel']);
  assert.deepEqual(withTags(records, ['gone']), []);
  assert.equal(withTags(records, []), records);
});

test('renaming a tag changes every entry, schedule and chart, and merges onto a tag already in use', () => {
  let ledger = add(add(emptyLedger(), 'a', ['Whole Foods', 'Groceries']), 'b', ['whole foods']);

  ledger = changeSchedule(ledger, {
    id: 'box', expectedVersion: null, kind: 'expense', amount: 3000, description: 'Veg box',
    anchor: today, frequency: 'monthly', tags: ['Whole Foods']
  }, today);
  ledger = { ...ledger, revision: 5, charts: [
    { id: 'all-tags', name: 'All tags', tags: ['Groceries'], rest: 'tags', hidden: ['Whole Foods'] },
    { id: 'food', name: 'Food', tags: ['Whole Foods', 'Dining'], rest: 'other' }
  ] };

  const renamed = renameTag(ledger, { from: 'WHOLE FOODS', to: ' #Costco ' });

  assert.deepEqual(renamed.entries.map(entry => [entry.tags, entry.version]), [[['Costco', 'Groceries'], 6], [['Costco'], 6]]);
  assert.deepEqual(renamed.schedules[0].tags, ['Costco']);
  assert.deepEqual(renamed.schedules[0].periods.map(period => period.tags), [['Costco']]);
  assert.equal(renamed.schedules[0].version, 6);
  assert.deepEqual(findEntry(renamed, 'r:box:2026-05-01').tags, ['Costco']);
  assert.deepEqual(renamed.charts[0].hidden, ['Costco']);
  assert.deepEqual(renamed.charts[1].tags, ['Costco', 'Dining']);

  // Onto a tag in use: one tag under its existing spelling, and a hidden tag that is now listed stays listed.
  const merged = renameTag(ledger, { from: 'Whole Foods', to: 'groceries' });

  assert.deepEqual(merged.entries.map(entry => entry.tags), [['Groceries'], ['Groceries']]);
  assert.deepEqual(merged.charts[0], { id: 'all-tags', name: 'All tags', tags: ['Groceries'], rest: 'tags' });

  // Case alone respells; records without the tag are left as they were.
  const respelled = renameTag(ledger, { from: 'groceries', to: 'GROCERIES' });

  assert.deepEqual(respelled.entries[0].tags, ['Whole Foods', 'GROCERIES']);
  assert.equal(respelled.entries[1], ledger.entries[1]);
  assert.equal(respelled.schedules[0], ledger.schedules[0]);

  assert.throws(() => renameTag(ledger, { from: 'Whole Foods', to: ' # ' }), /new name/);
  assert.throws(() => renameTag(ledger, { from: 'Whole Foods', to: 'x'.repeat(25) }), /at most 24/);
  assert.throws(() => renameTag(ledger, { from: 'Gone', to: 'New' }), /no longer in use/);
});

test('renaming a tag works on a ledger stored before charts existed', () => {
  const ledger = add(emptyLedger(), 'fuel', ['Car']);

  delete ledger.charts;

  const renamed = renameTag(ledger, { from: 'car', to: 'Vehicle' });

  assert.deepEqual(renamed.entries[0].tags, ['Vehicle']);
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

  assert.deepEqual(entryDetails({ ...base, category: 'groceries', tags: ['Groceries', 'Amazon'] }).tags, ['groceries', 'Amazon']);
  assert.deepEqual(entryDetails({ ...base, category: 'Health', tags: ten }).tags, ['Health', ...ten.slice(0, 9)]);
  assert.deepEqual(entryDetails({ ...base, category: 42, tags: ['a'] }).tags, ['a']);
  assert.throws(() => entryDetails({ ...base, tags: ten.concat('t10') }), /at most 10 tags/);
});

test('fields this app does not know are not kept on an entry or a schedule', () => {
  const details = entryDetails({ kind: 'expense', amount: 100, description: ' Lunch ', tags: ['Food'], secret: 'x', id: 'nope' });

  assert.deepEqual(details, { kind: 'expense', amount: 100, description: 'Lunch', tags: ['Food'] });
});

test('a ledger saved before tags existed lists no tags, searches and filters without error and renames nothing', () => {
  const old = { id: 'old', kind: 'expense', amount: 100, description: 'Coffee', date: today, status: 'posted', settledOn: today, seriesId: null, occurrenceOn: null, version: 1 };
  const ledger = { ...emptyLedger(), entries: [old] };

  assert.deepEqual(ledgerTags(ledger), []);
  assert.deepEqual(searchRecords(ledger.entries, 'coffee'), [old]);
  assert.deepEqual(withTags(ledger.entries, [UNTAGGED]), [old]);
  assert.deepEqual(searchRecords(ledger.entries, '#food'), []);
  assert.throws(() => renameTag(ledger, { from: 'food', to: 'meals' }), /no longer in use/);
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
  let ledger = emptyLedger();
  let n = 0;
  const record = (tags, kind = 'expense') => { ledger = { ...add(ledger, `e${n += 1}`, tags, { kind }), revision: n }; };

  record(['Groceries']); record(['Groceries']); record(['Groceries']);
  record(['Car', 'Fuel']); record(['Car', 'Fuel']); record(['Car', 'Insurance']);
  record(['Salary'], 'income'); record(['Salary'], 'income'); record(['Salary'], 'income'); record(['Salary'], 'income');

  // Nothing chosen: most used on this type first, so Salary leads only for income.
  assert.deepEqual(rankTags(ledger, { kind: 'expense' }).slice(0, 3), ['Car', 'Groceries', 'Fuel']);
  assert.equal(rankTags(ledger, { kind: 'income' })[0], 'Salary');

  // Car chosen: what was recorded with Car comes next, most often first.
  assert.deepEqual(rankTags(ledger, { chosen: ['car'], kind: 'expense' }).slice(0, 3), ['Car', 'Fuel', 'Insurance']);

  // Car and Fuel chosen: nothing else was recorded with both or with Fuel, so Insurance, once paired with Car, beats Groceries.
  assert.deepEqual(rankTags(ledger, { chosen: ['Car', 'Fuel'], kind: 'expense' }), ['Car', 'Fuel', 'Insurance', 'Groceries', 'Salary']);

  // A new pairing still offers every tag.
  assert.equal(rankTags(ledger, { chosen: ['Holiday'], kind: 'expense' }).length, 5);
  assert.deepEqual(rankTags(emptyLedger(), { chosen: ['Car'] }), []);
});

test('tag suggestions count schedules and their recorded dates, and match chosen tags in any case', () => {
  let ledger = changeSchedule(emptyLedger(), {
    id: 'netflix', expectedVersion: null, kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Subscriptions', 'Streaming'], anchor: today, frequency: 'monthly'
  }, today);

  ledger = { ...add(ledger, 'gym', ['Subscriptions', 'Health']), revision: 1 };
  ledger = { ...add(ledger, 'tv', ['subscriptions', 'Streaming']), revision: 2 };

  assert.deepEqual(rankTags(ledger, { chosen: ['SUBSCRIPTIONS'], kind: 'expense' }), ['Subscriptions', 'Streaming', 'Health']);
});

test('description suggestions list what was typed before on this type, starting matches first, most used and in its usual spelling', () => {
  let ledger = emptyLedger();
  let n = 0;
  const record = (description, tags = [], kind = 'expense') => { ledger = { ...add(ledger, `d${n += 1}`, tags, { description, kind }), revision: n }; };

  record('Shell', ['Car', 'Fuel']); record('shell ', ['Fuel']); record('Shell', ['Car', 'Fuel']);
  record('Whole Foods', ['Groceries']); record('Seashells', ['Gifts']); record('Salary', ['Salary'], 'income');

  assert.deepEqual(descriptionSuggestions(ledger, '', 'expense'), ['Shell', 'Seashells', 'Whole Foods']);
  assert.deepEqual(descriptionSuggestions(ledger, 'sh', 'expense'), ['Shell', 'Seashells']);
  assert.deepEqual(descriptionSuggestions(ledger, 'SHELL', 'expense'), ['Seashells']);
  assert.deepEqual(descriptionSuggestions(ledger, 'sa', 'expense'), []);
  assert.deepEqual(descriptionSuggestions(ledger, 'sa', 'income'), ['Salary']);
  assert.equal(descriptionSuggestions(ledger, '', 'expense', 1).length, 1);

  assert.deepEqual(descriptionTags(ledger, ' shell', 'expense'), ['Fuel', 'Car']);
  assert.deepEqual(descriptionTags(ledger, 'Shel', 'expense'), []);
  assert.deepEqual(descriptionTags(ledger, 'Salary', 'expense'), []);
  assert.deepEqual(descriptionTags(ledger, '', 'expense'), []);
});

test('suggestions follow each saved ledger, and the same ledger gives the same answer from its kept index', () => {
  let ledger = { ...add(emptyLedger(), 'a', ['Car', 'Fuel'], { description: 'Shell' }), revision: 1 };

  assert.deepEqual(descriptionTags(ledger, 'Shell', 'expense'), ['Car', 'Fuel']);
  assert.deepEqual(rankTags(ledger, { chosen: ['Car'], kind: 'expense' }), rankTags(ledger, { chosen: ['Car'], kind: 'expense' }));

  ledger = { ...add(ledger, 'b', ['Fuel', 'Snacks'], { description: 'shell' }), revision: 2 };

  assert.deepEqual(descriptionTags(ledger, 'SHELL', 'expense'), ['Fuel', 'Car', 'Snacks']);
  assert.deepEqual(rankTags(ledger, { chosen: ['Fuel'], kind: 'expense' }), ['Fuel', 'Car', 'Snacks']);
  assert.deepEqual(descriptionSuggestions(ledger, '', 'expense'), ['Shell']);
});

test('description suggestions include schedules, and fill up with containing matches after the starting ones within the limit', () => {
  let ledger = changeSchedule(emptyLedger(), {
    id: 'netflix', expectedVersion: null, kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Streaming'], anchor: today, frequency: 'monthly'
  }, today);
  let n = 0;
  const record = description => { ledger = { ...add(ledger, `s${n += 1}`, [], { description }), revision: n }; };

  record('Net bill'); record('Internet'); record('Internet'); record('Cabinet'); record('Nets');

  assert.deepEqual(descriptionSuggestions(ledger, 'net', 'expense'), ['Net bill', 'Netflix', 'Nets', 'Internet', 'Cabinet']);
  assert.deepEqual(descriptionSuggestions(ledger, 'net', 'expense', 2), ['Net bill', 'Netflix']);
  assert.deepEqual(descriptionSuggestions(ledger, 'ine', 'expense', 3), ['Cabinet']);
  assert.deepEqual(descriptionTags(ledger, 'netflix', 'expense'), ['Streaming']);
});
