import assert from 'node:assert/strict';
import test from 'node:test';
import { backupDue, backupFileName, exportBackup, parseBackup, replaceLedger } from '../src/js/domain/backup.js';
import { saveChart } from '../src/js/domain/charts.js';
import { deriveLedger, saveEntry, settleEntry, skipEntry } from '../src/js/domain/ledger.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry } from '../src/js/domain/recurrence.js';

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
  const restored = replaceLedger(emptyLedger(), parseBackup(text));

  assert.equal(exportBackup(restored), text);
  assert.equal(findEntry(restored, occurrence.id).status, 'skipped');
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

  const restored = replaceLedger(emptyLedger(), parseBackup(exportBackup(source)));

  assert.equal(restored.schedules[0].endsOn, '2026-06-01');
  assert.equal(findEntry(restored, 'r:laptop:2026-07-01'), null);

  const json = JSON.parse(exportBackup(source));
  const [schedule] = json.ledger.schedules;

  delete schedule.endsOn;
  delete schedule.periods[0].endsOn;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  json.version = 2;
  schedule.category = schedule.periods[0].category = 'Shopping';
  const legacy = replaceLedger(emptyLedger(), parseBackup(JSON.stringify(json)));

  assert.equal(legacy.schedules[0].endsOn, null);
  assert.equal(findEntry(legacy, 'r:laptop:2026-07-01').status, 'pending');
});

test('backup files are named by local date and time', () => {
  assert.equal(backupFileName(new Date(2026, 11, 3, 9, 5)), 'after-bills-backup-2026-12-03-0905.json');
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

  const restored = replaceLedger(emptyLedger(), parseBackup(JSON.stringify(backup)));

  assert.equal(Object.hasOwn(restored.entries[0], 'secret'), false);
  assert.equal(JSON.parse(exportBackup(restored)).ledger.entries[0].secret, undefined);
});

/** What the store does after each write: one more revision. */
const commit = (ledger, next) => ({ ...next, revision: ledger.revision + 1 });

const schedule = (ledger, input, today) => commit(ledger, changeSchedule(ledger, {
  description: '', tags: [], expectedVersion: ledger.schedules.find(item => item.id === input.id)?.version ?? null, ...input
}, today));

const entry = (ledger, input, today) => commit(ledger, saveEntry(ledger, {
  expectedVersion: ledger.entries.find(item => item.id === input.id)?.version ?? null, kind: 'expense', description: '', tags: [], date: today, ...input
}, today));

/** Device A: a ledger with everything the backup holds. */
function deviceA() {
  let a = emptyLedger();

  a = commit(a, { ...a, settings: { currency: 'EUR', openingBalance: 100_000, theme: 'dark' } });
  a = schedule(a, { id: 'rent', kind: 'expense', amount: 80_000, description: 'Rent', tags: ['Housing'], anchor: '2026-01-01', frequency: 'monthly' }, '2026-01-01');
  a = schedule(a, { id: 'pay', kind: 'income', amount: 200_000, description: 'Pay', paycheck: true, anchor: '2026-01-05', frequency: 'monthly' }, '2026-01-01');
  a = entry(a, { id: 'shared', amount: 450, description: 'Coffee', tags: ['Food'] }, '2026-01-02');
  a = commit(a, saveChart(a, { id: 'food', name: 'Food', tags: ['Food'] }));

  const rent = findEntry(a, 'r:rent:2026-01-01');

  return commit(a, settleEntry(a, { id: rent.id, expectedVersion: rent.version, amount: 80_000, date: '2026-01-03' }, '2026-01-03'));
}

/** Device B: non-empty and different from A in every way, including edits to records with the same ids. */
function deviceB() {
  let b = emptyLedger();

  b = commit(b, { ...b, settings: { currency: 'USD', openingBalance: 5_000, theme: 'light' } });
  b = schedule(b, { id: 'rent', kind: 'expense', amount: 95_000, description: 'Flat', tags: ['Home'], anchor: '2026-01-15', frequency: 'weekly' }, '2026-01-01');
  b = schedule(b, { id: 'gym', kind: 'expense', amount: 3_000, description: 'Gym', anchor: '2026-01-10', frequency: 'monthly' }, '2026-01-01');
  b = entry(b, { id: 'shared', amount: 999, description: 'Tea', tags: ['Drinks'] }, '2026-01-04');
  b = entry(b, { id: 'taxi', amount: 2_500, description: 'Taxi' }, '2026-01-04');
  b = entry(b, { id: 'deleted-on-a', amount: 700, description: 'Lunch' }, '2026-01-04');
  b = commit(b, saveChart(b, { id: 'food', name: 'Eating out', tags: ['Drinks'] }));
  b = commit(b, saveChart(b, { id: 'travel', name: 'Travel', tags: ['Transport'] }));

  return b;
}

const exported = ledger => JSON.parse(exportBackup(ledger));

test('after an import the other device matches the backup exactly, and nothing of its own survives', () => {
  const a = deviceA();
  const b = deviceB();
  const b2 = replaceLedger(b, parseBackup(exportBackup(a)));

  assert.notDeepEqual(exported(b), exported(a));
  assert.deepEqual(exported(b2), exported(a));
  assert.deepEqual(b2.settings, { currency: 'EUR', openingBalance: 100_000, theme: 'dark' });
  assert.equal(b2.entries.some(item => ['taxi', 'deleted-on-a'].includes(item.id)), false);
  assert.equal(b2.schedules.some(item => item.id === 'gym'), false);
  assert.equal(b2.charts.some(chart => chart.id === 'travel'), false);
  assert.equal(findEntry(b2, 'shared').amount, 450);
  assert.equal(b2.revision, b.revision);
});

test('importing the same backup again returns the same ledger', () => {
  const backup = parseBackup(exportBackup(deviceA()));
  const b2 = replaceLedger(deviceB(), backup);

  assert.equal(replaceLedger(b2, backup), b2);
  assert.equal(replaceLedger(replaceLedger(b2, backup), backup), b2);
});

test('every record in the result takes the next revision, so an old form is refused', () => {
  const a = deviceA();
  const b = deviceB();
  const before = findEntry(b, 'shared');
  const b2 = replaceLedger(b, parseBackup(exportBackup(a)));
  const version = b.revision + 1;

  assert.ok(b2.entries.length > 0 && b2.schedules.length > 0);
  assert.ok(b2.entries.every(item => item.version === version));
  assert.ok(b2.schedules.every(item => item.version === version && item.periods.every(period => period.version === version)));
  assert.notEqual(before.version, version);

  assert.throws(() => saveEntry(b2, {
    id: 'shared', expectedVersion: before.version, kind: 'expense', amount: 1, date: '2026-01-04', description: '', tags: []
  }, '2026-01-04'), /changed in another tab/);
});

test('a backup from before charts replaces the device and leaves no charts', () => {
  const json = exported(deviceA());

  json.version = 6;
  delete json.ledger.charts;

  const b2 = replaceLedger(deviceB(), parseBackup(JSON.stringify(json)));

  assert.deepEqual(b2.charts, []);
  assert.deepEqual(b2.schedules.map(item => item.id), ['rent', 'pay']);
  assert.deepEqual(b2.settings, { currency: 'EUR', openingBalance: 100_000, theme: 'dark' });
  assert.equal(b2.entries.some(item => item.id === 'taxi'), false);
});

test('a schedule deleted after some dates were paid does not count those payments twice on the other device', () => {
  let a = deviceA();
  let b = replaceLedger(emptyLedger(), parseBackup(exportBackup(a)));

  const rent = findEntry(a, 'r:rent:2026-02-01');

  a = commit(a, settleEntry(a, { id: rent.id, expectedVersion: rent.version, amount: 80_000, date: '2026-02-02' }, '2026-02-02'));
  a = commit(a, deleteSchedule(a, { id: 'rent', expectedVersion: a.schedules.find(item => item.id === 'rent').version }));

  b = replaceLedger(b, parseBackup(exportBackup(a)));

  const today = '2026-02-10';

  assert.equal(b.schedules.some(item => item.id === 'rent'), false);
  assert.equal(deriveLedger(b, today).cash, deriveLedger(a, today).cash);
  assert.equal(b.entries.filter(item => item.amount === 80_000).length, 2);
  assert.deepEqual(exported(b), exported(a));
});

test('a backup made at a time says when, older readers ignore it, and the same ledger made later still matches', async () => {
  const { backupTime, sameBackup } = await import('../src/js/domain/backup.js');
  const ledger = withEntry(emptyLedger(), 'record', 200);
  const morning = exportBackup(ledger, new Date('2026-12-06T09:00:00Z'));
  const evening = exportBackup(ledger, new Date('2026-12-06T19:43:00Z'));

  assert.equal(JSON.parse(evening).exportedAt, '2026-12-06T19:43:00.000Z');
  assert.equal(backupTime(evening).toISOString(), '2026-12-06T19:43:00.000Z');
  assert.equal(backupTime(exportBackup(ledger)), null);
  assert.equal(backupTime('not json'), null);
  assert.deepEqual(parseBackup(evening), parseBackup(exportBackup(ledger)));
  assert.ok(sameBackup(morning, evening));
  assert.ok(sameBackup(morning, exportBackup(ledger)));
  assert.ok(!sameBackup(evening, exportBackup(withEntry(emptyLedger(), 'record', 300))));
});
