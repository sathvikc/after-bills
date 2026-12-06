import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { deriveLedger, renameTag, saveEntry } from '../src/js/domain/ledger.js';
import { emptyLedger, entryDetails, ledgerTags, matchTagSpelling, normalizeTags, upgradeLedger } from '../src/js/domain/records.js';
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

  const restored = mergeBackup(emptyLedger(), parseBackup(exportBackup(ledger)));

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
  assert.deepEqual(mergeBackup(emptyLedger(), parseBackup(JSON.stringify(json))).schedules[0].tags, []);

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
