import assert from 'node:assert/strict';
import test from 'node:test';
import { backupDue, backupFileName, exportBackup, importCounts, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { saveEntry, skipEntry } from '../src/js/domain/ledger.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, findEntry } from '../src/js/domain/recurrence.js';

function withEntry(ledger, id, amount) {
  return saveEntry(ledger, {
    id, expectedVersion: null, kind: 'expense', amount, date: '2026-04-01', description: '<img onerror=alert(1)>', category: ''
  }, '2026-04-01');
}

test('a backup round-trips exact data including recurrence exceptions', () => {
  const today = '2026-04-01';
  let source = withEntry(emptyLedger(), 'expense', 499);

  source.settings = { currency: 'CAD', openingBalance: 145, theme: 'dark' };

  source = changeSchedule(source, {
    id: 'water', expectedVersion: null, kind: 'expense', amount: 1600,
    description: 'Water', category: 'Utilities', anchor: today, frequency: 'monthly'
  }, today);

  const occurrence = findEntry(source, 'r:water:2026-04-01');

  source = skipEntry(source, { id: occurrence.id, expectedVersion: occurrence.version });
  const text = exportBackup(source);
  const restored = mergeBackup(emptyLedger(), parseBackup(text));

  assert.equal(exportBackup(restored), text);
  assert.equal(findEntry(restored, occurrence.id).status, 'skipped');
});

test('merge keeps local collisions, adds new records and is idempotent', () => {
  const source = withEntry(withEntry(emptyLedger(), 'same', 100), 'new', 300);
  const local = withEntry(withEntry(emptyLedger(), 'same', 250), 'local', 200);
  const backup = parseBackup(exportBackup(source));
  const merged = mergeBackup(local, backup);

  assert.deepEqual(merged.entries.map(entry => entry.amount), [250, 200, 300]);
  assert.equal(mergeBackup(merged, backup), merged);
  assert.throws(() => mergeBackup(merged, { ...backup, settings: { ...backup.settings, currency: 'EUR' } }), /different currency/);
});

test('malformed records, unsupported formats and duplicate identifiers reject the whole file', () => {
  const source = JSON.parse(exportBackup(withEntry(emptyLedger(), 'record', 200)));

  assert.throws(() => parseBackup('{'), /valid After Bills JSON/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, version: 9 })), /not supported/);
  source.ledger.entries.push({ ...source.ledger.entries[0], id: 'invalid', amount: '2.00' });
  assert.throws(() => parseBackup(JSON.stringify(source)), /positive amount/);
  source.ledger.entries[1] = source.ledger.entries[0];
  assert.throws(() => parseBackup(JSON.stringify(source)), /duplicate/);
  source.ledger.entries[1] = { ...source.ledger.entries[0], seriesId: 'missing', occurrenceOn: '2026-04-01' };
  assert.throws(() => parseBackup(JSON.stringify(source)), /invalid records/);
});

test('version 3 backups preserve installment cutoff dates and version 2 schedules remain open-ended', () => {
  const today = '2026-04-01';

  const source = changeSchedule(emptyLedger(), {
    id: 'laptop', expectedVersion: null, kind: 'expense', amount: 1900, description: 'Laptop',
    category: 'Installments (EMI)', anchor: today, frequency: 'monthly', endsOn: '2026-06-01'
  }, today);

  const restored = mergeBackup(emptyLedger(), parseBackup(exportBackup(source)));

  assert.equal(restored.schedules[0].endsOn, '2026-06-01');
  assert.equal(findEntry(restored, 'r:laptop:2026-07-01'), null);

  const json = JSON.parse(exportBackup(source));
  const [schedule] = json.ledger.schedules;

  delete schedule.endsOn;
  delete schedule.periods[0].endsOn;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  json.version = 2;
  schedule.category = schedule.periods[0].category = 'Shopping';
  const legacy = mergeBackup(emptyLedger(), parseBackup(JSON.stringify(json)));

  assert.equal(legacy.schedules[0].endsOn, null);
  assert.equal(findEntry(legacy, 'r:laptop:2026-07-01').status, 'pending');
});

test('backup files are named by local date and time, and an import reports what it added', () => {
  assert.equal(backupFileName(new Date(2026, 11, 3, 9, 5)), 'after-bills-backup-2026-12-03-0905.json');

  const source = withEntry(emptyLedger(), 'one', 200);

  source.settings = { ...source.settings, openingBalance: 5000 };
  const merged = mergeBackup(emptyLedger(), parseBackup(exportBackup(source)));
  const more = withEntry(emptyLedger(), 'two', 300);

  assert.deepEqual(importCounts(emptyLedger(), merged), { entries: 1, schedules: 0, charts: 0, openingBalance: true });
  assert.deepEqual(importCounts(merged, mergeBackup(merged, parseBackup(exportBackup(source)))), { entries: 0, schedules: 0, charts: 0, openingBalance: false });
  assert.deepEqual(importCounts(merged, mergeBackup(merged, parseBackup(exportBackup(more)))), { entries: 1, schedules: 0, charts: 0, openingBalance: false });
});

test('the backup reminder shows for a ledger with records after two weeks or with no export', () => {
  assert.equal(backupDue('', '2026-12-03', true), true);
  assert.equal(backupDue('', '2026-12-03', false), false);
  assert.equal(backupDue('2026-11-20', '2026-12-03', true), false);
  assert.equal(backupDue('2026-11-19', '2026-12-03', true), true);
});
