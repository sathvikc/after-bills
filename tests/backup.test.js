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

function scheduleLedger() {
  return changeSchedule(emptyLedger(), {
    id: 'water', expectedVersion: null, kind: 'expense', amount: 1600,
    description: 'Water', category: '', anchor: '2026-04-01', frequency: 'monthly'
  }, '2026-04-01');
}

test('a ledger stored before charts, tags, paychecks and end dates exports them with their defaults', () => {
  const ledger = scheduleLedger();
  const [schedule] = ledger.schedules;

  delete ledger.charts;
  delete schedule.endsOn;
  delete schedule.paycheck;
  delete schedule.tags;

  for (const period of schedule.periods) {
    delete period.endsOn;
    delete period.paycheck;
    delete period.tags;
  }

  const backup = JSON.parse(exportBackup(ledger));
  const [exported] = backup.ledger.schedules;

  assert.deepEqual(backup.ledger.charts, []);
  assert.deepEqual([exported.endsOn, exported.paycheck, exported.tags], [null, false, []]);
  assert.deepEqual([exported.periods[0].endsOn, exported.periods[0].paycheck, exported.periods[0].tags], [null, false, []]);
  assert.deepEqual(parseBackup(JSON.stringify(backup)).charts, []);
});

test('importing into a ledger without a charts list adds the backup charts and counts them', () => {
  const source = emptyLedger();
  const local = emptyLedger();

  source.charts = [...source.charts, { id: 'car', name: 'Car', tags: ['Car'], rest: 'other' }];
  delete local.charts;

  const backup = parseBackup(exportBackup(source));
  const merged = mergeBackup(local, backup);

  assert.deepEqual(merged.charts.map(chart => chart.id), ['all-tags', 'car']);
  assert.equal(importCounts(local, merged).charts, 2);
  assert.equal(importCounts(merged, local).charts, -2);

  // A backup parsed from a file without charts (version 6) has none to add.
  const legacy = mergeBackup(local, { ...backup, charts: undefined });

  assert.equal(legacy, local);
});

test('an empty ledger imports the backup theme only until it has been edited once', () => {
  const source = emptyLedger();

  source.settings = { currency: 'EUR', openingBalance: 0, theme: 'dark' };

  const backup = parseBackup(exportBackup(source));

  assert.equal(mergeBackup(emptyLedger(), backup).settings.theme, 'dark');
  assert.equal(mergeBackup({ ...emptyLedger(), revision: 3 }, backup).settings.theme, 'system');
  assert.equal(mergeBackup({ ...emptyLedger(), revision: 3 }, backup).settings.currency, 'EUR');
});

test('a ledger with amounts keeps its own settings and an identical empty backup changes nothing', () => {
  const local = withEntry(emptyLedger(), 'mine', 100);
  const backup = parseBackup(exportBackup(emptyLedger()));

  assert.equal(mergeBackup(local, backup), local);
  assert.equal(mergeBackup(emptyLedger(), backup).revision, 0);
});

test('schedule periods must be dated, ordered and consistent with the paused state', () => {
  const base = JSON.parse(exportBackup(scheduleLedger()));
  const edit = change => {
    const copy = structuredClone(base);

    change(copy.ledger.schedules[0]);

    return JSON.stringify(copy);
  };

  assert.doesNotThrow(() => parseBackup(JSON.stringify(base)));
  assert.throws(() => parseBackup(edit(schedule => { schedule.periods = []; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.periods[0].from = '2026-03-01'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.periods[0].until = '2026-04-01'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.paused = true; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.amount = 1700; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.paused = 'no'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(schedule => { schedule.periods.push({ ...schedule.periods[0], from: '2026-04-01', until: null }); })), /invalid records/);

  const paused = JSON.parse(edit(schedule => {
    schedule.paused = true;
    schedule.periods[0].until = '2026-06-01';
  }));

  assert.equal(parseBackup(JSON.stringify(paused)).schedules[0].paused, true);
});

test('entries must match their status, series and settlement date', () => {
  const pending = saveEntry(emptyLedger(), {
    id: 'one', expectedVersion: null, kind: 'expense', amount: 200, date: '2026-04-05', description: '', category: ''
  }, '2026-04-01');

  const base = JSON.parse(exportBackup(pending));
  const edit = change => {
    const copy = structuredClone(base);

    change(copy.ledger.entries[0]);

    return JSON.stringify(copy);
  };

  assert.equal(base.ledger.entries[0].status, 'pending');
  assert.throws(() => parseBackup(edit(item => { item.status = 'skipped'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.status = 'posted'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.settledOn = '2026-04-01'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.status = 'archived'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.date = '2026-02-30'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.occurrenceOn = '2026-04-01'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { item.id = 'has space'; })), /invalid records/);
  assert.throws(() => parseBackup(edit(item => { delete item.tags; })), /invalid records/);
  assert.equal(parseBackup(edit(item => { item.status = 'posted'; item.settledOn = '2026-04-02'; })).entries[0].status, 'posted');
});

test('files that are not a ledger backup are refused before any record is read', () => {
  const source = JSON.parse(exportBackup(emptyLedger()));

  assert.throws(() => parseBackup('null'), /not supported/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, format: 'other' })), /not supported/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, ledger: { ...source.ledger, entries: {} } })), /invalid records/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, ledger: { ...source.ledger, charts: undefined } })), /invalid records/);
  assert.throws(() => parseBackup(JSON.stringify({ ...source, ledger: { ...source.ledger, settings: { ...source.ledger.settings, currency: 'ZZZ' } } })), /supported currency/);
  assert.deepEqual(parseBackup(JSON.stringify({ ...source, version: 6, ledger: { ...source.ledger, charts: undefined } })).charts, []);
});

test('the reminder turns on at the fourteenth day, stays on after, and ignores a future export date', () => {
  assert.equal(backupDue('2026-12-04', '2026-12-17', true), false);
  assert.equal(backupDue('2026-12-03', '2026-12-17', true), true);
  assert.equal(backupDue('2026-12-02', '2026-12-17', true), true);
  assert.equal(backupDue('2026-12-17', '2026-12-17', true), false);
  assert.equal(backupDue('2026-12-18', '2026-12-17', true), false);
  assert.equal(backupDue('2027-12-17', '2026-12-17', true), false);
  assert.equal(backupDue('2025-12-31', '2026-01-14', true), true);
  assert.equal(backupDue('2025-12-31', '2026-01-13', true), false);
  assert.equal(backupDue('2020-01-01', '2026-12-17', false), false);
});

test('text that is cut short, empty or not an object is refused and names the problem', () => {
  const text = exportBackup(withEntry(emptyLedger(), 'record', 200));

  assert.throws(() => parseBackup(text.slice(0, text.length / 2)), /valid After Bills JSON/);
  assert.throws(() => parseBackup(''), /valid After Bills JSON/);
  assert.throws(() => parseBackup('[]'), /not supported/);
  assert.throws(() => parseBackup('42'), /not supported/);
  assert.throws(() => parseBackup('"after-bills"'), /not supported/);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'after-bills', version: 0, ledger: {} })), /not supported/);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'after-bills', version: '8', ledger: {} })), /not supported/);
});

test('a backup that names fields this app does not know imports without them', () => {
  const backup = JSON.parse(exportBackup(withEntry(emptyLedger(), 'record', 200)));

  backup.ledger.entries[0].secret = 'x';
  backup.extra = true;

  const merged = mergeBackup(emptyLedger(), parseBackup(JSON.stringify(backup)));

  assert.equal(Object.hasOwn(merged.entries[0], 'secret'), false);
  assert.equal(JSON.parse(exportBackup(merged)).ledger.entries[0].secret, undefined);
});

test('when both devices changed the same entry, this device keeps its own and the import reports nothing added', () => {
  const mine = withEntry(emptyLedger(), 'shared', 250);
  const theirs = withEntry(emptyLedger(), 'shared', 900);
  const merged = mergeBackup(mine, parseBackup(exportBackup(theirs)));

  assert.equal(merged, mine);
  assert.equal(merged.entries[0].amount, 250);
  assert.deepEqual(importCounts(mine, merged), { entries: 0, schedules: 0, charts: 0, openingBalance: false });
});

test('when both devices edited the same schedule, this device keeps its own periods whole', () => {
  const mine = scheduleLedger();
  const edited = changeSchedule(mine, {
    id: 'water', expectedVersion: mine.schedules[0].version, kind: 'expense', amount: 2400,
    description: 'Water', category: '', anchor: '2026-04-01', frequency: 'monthly'
  }, '2026-06-10');

  const merged = mergeBackup(mine, parseBackup(exportBackup(edited)));

  assert.equal(merged, mine);
  assert.equal(findEntry(merged, 'r:water:2026-07-01').amount, 1600);
});

test('a schedule only the other device has arrives with its history and its place in the future', () => {
  const theirs = changeSchedule(emptyLedger(), {
    id: 'gym', expectedVersion: null, kind: 'expense', amount: 3000, description: 'Gym', tags: ['Health'],
    anchor: '2026-04-01', frequency: 'monthly', recordFirst: true
  }, '2026-04-01');

  const merged = mergeBackup(scheduleLedger(), parseBackup(exportBackup(theirs)));

  assert.deepEqual(merged.schedules.map(schedule => schedule.id), ['water', 'gym']);
  assert.equal(findEntry(merged, 'r:gym:2026-04-01').status, 'posted');
  assert.equal(findEntry(merged, 'r:gym:2026-05-01').status, 'pending');
  assert.deepEqual(importCounts(scheduleLedger(), merged), { entries: 1, schedules: 1, charts: 0, openingBalance: false });
});

test('a record the other device deleted comes back when its older backup is imported', () => {
  const before = withEntry(emptyLedger(), 'lunch', 800);
  const backup = parseBackup(exportBackup(before));
  const after = { ...before, entries: [] };

  assert.equal(mergeBackup(after, backup).entries.length, 1);
});
