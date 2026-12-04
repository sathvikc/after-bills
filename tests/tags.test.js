import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { deriveLedger, saveEntry } from '../src/js/domain/ledger.js';
import { emptyLedger, ledgerTags, matchTagSpelling, normalizeTags } from '../src/js/domain/records.js';
import { changeSchedule, findEntry } from '../src/js/domain/recurrence.js';
import { searchRecords } from '../src/js/state/view-state.js';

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
    category: 'Installments (EMI)', anchor: today, frequency: 'monthly', tags: ['CAR', 'EMI']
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

test('format 5 backups round-trip tags, records saved before tags export, and format 4 imports with none', () => {
  let ledger = add(emptyLedger(), 'fuel', ['Car']);

  ledger = changeSchedule(ledger, {
    id: 'loan', expectedVersion: null, kind: 'expense', amount: 4500, description: 'Car EMI',
    category: 'Installments (EMI)', anchor: today, frequency: 'monthly', tags: ['Car', 'EMI']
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

  assert.equal(json.version, 5);
  assert.deepEqual(mergeBackup(emptyLedger(), parseBackup(JSON.stringify(json))).schedules[0].tags, []);

  delete json.ledger.entries[0].tags;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  json.version = 4;
  assert.deepEqual(parseBackup(JSON.stringify(json)).entries[0].tags, []);
});
