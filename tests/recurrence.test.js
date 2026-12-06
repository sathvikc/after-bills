import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { addDays, isDate, localToday } from '../src/js/domain/dates.js';
import { deriveLedger, repeatEntry, saveEntry, settleEntry, skipEntry } from '../src/js/domain/ledger.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry, occurrenceDates, scheduledEntries } from '../src/js/domain/recurrence.js';

const details = { id: 'rent', kind: 'expense', amount: 100, description: 'Rent', category: 'Housing', anchor: '2024-01-31', frequency: 'monthly' };

function change(ledger, input, date) {
  const expectedVersion = ledger.schedules.find(series => series.id === input.id)?.version ?? null;

  return { ...changeSchedule(ledger, { ...input, expectedVersion }, date), revision: ledger.revision + 1 };
}

test('calendar arithmetic preserves the 31st and handles leap years and local dates', () => {
  const ledger = change(emptyLedger(), details, '2024-01-10');

  assert.deepEqual(scheduledEntries(ledger, '2024-04-30').map(entry => entry.date), [
    '2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31'
  ]);

  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('0001-01-01'), true);
  assert.equal(addDays('2026-03-07', 3), '2026-03-10');
  assert.equal(localToday(new Date(2026, 2, 9, 23, 59)), '2026-03-09');
});

test('weekly catches up after time away and retains stable edited and skipped identities', () => {
  let ledger = change(emptyLedger(), { ...details, anchor: '2026-01-01', frequency: 'weekly' }, '2026-01-01');
  const today = '2026-01-20';
  const first = findEntry(ledger, 'r:rent:2026-01-01');
  const second = findEntry(ledger, 'r:rent:2026-01-08');

  ledger = { ...saveEntry(ledger, { ...first, expectedVersion: first.version, date: '2026-01-02', amount: 120 }, today), revision: 2 };
  ledger = { ...skipEntry(ledger, { id: second.id, expectedVersion: second.version }), revision: 3 };
  const pending = deriveLedger(ledger, today).pending;

  assert.equal(pending[0].id, first.id);
  assert.equal(pending[0].date, '2026-01-02');
  assert.equal(pending[0].amount, 120);
  assert.equal(pending[1].date, '2026-01-15');
  assert.equal(pending.some(entry => entry.id === second.id), false);
  assert.equal(skipEntry(ledger, { id: second.id, expectedVersion: second.version }), ledger);
  assert.equal(new Set(pending.map(entry => entry.id)).size, pending.length);
});

test('schedule edits preserve paid history and overdue bills, and pause/resume preserves cadence', () => {
  let ledger = change(emptyLedger(), details, '2024-01-10');
  const paidId = 'r:rent:2024-01-31';
  const next = findEntry(ledger, paidId);

  ledger = { ...settleEntry(ledger, { id: paidId, expectedVersion: next.version, amount: 90, date: '2024-01-31' }, '2024-01-31'), revision: 2 };
  ledger = change(ledger, { ...details, amount: 130 }, '2024-03-15');
  assert.equal(findEntry(ledger, paidId).amount, 90);
  assert.equal(findEntry(ledger, 'r:rent:2024-02-29').amount, 100);
  assert.equal(findEntry(ledger, 'r:rent:2024-03-31').amount, 130);
  ledger = change(ledger, { ...details, paused: true, amount: 130 }, '2024-03-20');
  ledger = change(ledger, { ...details, amount: 130 }, '2024-05-10');
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
  assert.equal(findEntry(ledger, 'r:rent:2024-05-31').amount, 130);
  assert.equal(findEntry(ledger, 'r:rent:2024-02-30'), null);
});

test('far-future schedules still expose their next occurrence', () => {
  const ledger = change(emptyLedger(), { ...details, anchor: '2028-01-31' }, '2026-01-01');

  assert.deepEqual(deriveLedger(ledger, '2026-01-01').pending.map(entry => entry.date), ['2028-01-31']);
  assert.equal(deriveLedger(ledger, '2026-01-01').cash, 0n);
});

test('skipping a far-future occurrence exposes the next one', () => {
  const today = '2026-01-01';
  const ledger = change(emptyLedger(), { ...details, anchor: '2028-01-31' }, today);
  const first = findEntry(ledger, 'r:rent:2028-01-31');
  const afterSkip = skipEntry(ledger, { id: first.id, expectedVersion: first.version });

  assert.deepEqual(deriveLedger(afterSkip, today).pending.map(entry => entry.date), ['2028-02-29']);
});

test('an installment reserves through its inclusive end date and a subscription keeps repeating', () => {
  const today = '2024-01-10';
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-03-31' };
  let ledger = change(emptyLedger(), installment, today);

  ledger = change(ledger, { ...details, id: 'membership', category: 'Subscriptions' }, today);

  assert.deepEqual(scheduledEntries(ledger, '2024-04-30')
    .filter(entry => entry.seriesId === installment.id).map(entry => entry.date),
  ['2024-01-31', '2024-02-29', '2024-03-31']);

  assert.deepEqual(findEntry(ledger, 'r:rent:2024-03-31').tags, ['EMI']);
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
  assert.deepEqual(findEntry(ledger, 'r:membership:2024-04-30').tags, ['Subscriptions']);
  assert.equal(deriveLedger(ledger, '2024-04-15').reserved, 700n);
  assert.throws(() => change(ledger, { ...installment, endsOn: '2024-01-01' }, today), /on or after the first date/);
});

test('shortening an installment preserves a posted payment and keeps older unpaid dates', () => {
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-05-31' };
  let ledger = change(emptyLedger(), installment, '2024-01-10');
  const first = findEntry(ledger, 'r:rent:2024-01-31');

  ledger = { ...settleEntry(ledger, {
    id: first.id, expectedVersion: first.version, amount: 90, date: '2024-01-31'
  }, '2024-01-31'), revision: 2 };

  ledger = change(ledger, { ...installment, endsOn: '2024-03-31' }, '2024-03-12');
  assert.equal(findEntry(ledger, first.id).status, 'posted');
  assert.equal(findEntry(ledger, 'r:rent:2024-02-29').status, 'pending');
  assert.equal(findEntry(ledger, 'r:rent:2024-03-31').status, 'pending');
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
});

test('a new schedule with a past first date starts generating today and keeps its day of the month', () => {
  const ledger = change(emptyLedger(), { ...details, anchor: '2024-01-31' }, '2026-03-10');
  const view = deriveLedger(ledger, '2026-03-10');

  assert.deepEqual(view.pending.map(entry => entry.date).slice(0, 2), ['2026-03-31', '2026-04-30']);
  assert.equal(view.reserved, 100n);
  assert.equal(findEntry(ledger, 'r:rent:2026-02-28'), null);
});

test('an every-2-weeks schedule matches a biweekly paycheck', () => {
  const paycheck = { ...details, id: 'pay', kind: 'income', category: '', anchor: '2026-01-02', frequency: 'biweekly' };
  let ledger = change(emptyLedger(), paycheck, '2026-01-01');

  assert.deepEqual(scheduledEntries(ledger, '2026-02-13').map(entry => entry.date), ['2026-01-02', '2026-01-16', '2026-01-30', '2026-02-13', '2026-02-27']);
  assert.equal(findEntry(ledger, 'r:pay:2026-01-09'), null);
  assert.equal(findEntry(ledger, 'r:pay:2026-01-16').kind, 'income');
  ledger = change(ledger, { ...paycheck, amount: 200 }, '2026-01-20');

  assert.deepEqual(deriveLedger(ledger, '2026-01-20').pending.map(entry => [entry.date, entry.amount]).slice(0, 3),
    [['2026-01-02', 100], ['2026-01-16', 100], ['2026-01-30', 200]]);

  assert.equal(parseBackup(exportBackup(ledger)).schedules[0].frequency, 'biweekly');
});

test('a new schedule can record its first date as paid, once, without a pending copy', () => {
  const base = { id: 'rent', expectedVersion: null, kind: 'expense', amount: 1500, description: 'Rent', category: 'Housing', frequency: 'monthly', tags: ['Home'] };
  const past = changeSchedule(emptyLedger(), { ...base, anchor: '2026-04-01', recordFirst: true }, '2026-04-10');
  const [first] = past.entries;

  assert.deepEqual([first.id, first.status, first.settledOn, first.seriesId, first.tags], ['r:rent:2026-04-01', 'posted', '2026-04-01', 'rent', ['Housing', 'Home']]);
  assert.equal(deriveLedger(past, '2026-04-10').cash, -1500n);
  assert.equal(findEntry(past, 'r:rent:2026-05-01').status, 'pending');

  const today = changeSchedule(emptyLedger(), { ...base, anchor: '2026-04-10', recordFirst: true }, '2026-04-10');

  assert.equal(scheduledEntries(today, '2026-04-30').filter(entry => entry.occurrenceOn === '2026-04-10').length, 1);
  assert.equal(findEntry(today, 'r:rent:2026-04-10').status, 'posted');

  const edited = changeSchedule(past, { ...base, amount: 1600, anchor: '2026-04-01', recordFirst: true, expectedVersion: past.schedules[0].version }, '2026-04-12');

  assert.equal(edited.entries.length, 1);
  assert.throws(() => changeSchedule(emptyLedger(), { ...base, anchor: '2026-05-01', recordFirst: true }, '2026-04-10'), /on or before today/);
  assert.equal(deleteSchedule(past, { id: 'rent', expectedVersion: past.schedules[0].version }).entries[0].status, 'posted');
});

test('a one-time entry becomes a schedule in one change, recording its first date when asked', () => {
  const today = '2026-12-04';
  const paid = saveEntry(emptyLedger(), { id: 'gas', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], date: '2026-12-01' }, today);
  const entry = paid.entries[0];
  const schedule = { id: 'gas-monthly', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], anchor: '2026-12-01', frequency: 'monthly', endsOn: null };

  const recorded = repeatEntry(paid, { id: 'gas', expectedVersion: entry.version }, { ...schedule, recordFirst: true }, today);

  assert.equal(recorded.entries.some(item => item.id === 'gas'), false);
  assert.deepEqual(recorded.entries.map(item => [item.date, item.status, item.seriesId]), [['2026-12-01', 'posted', 'gas-monthly']]);
  assert.equal(deriveLedger(recorded, today).cash, deriveLedger(paid, today).cash);

  const unpaid = repeatEntry(paid, { id: 'gas', expectedVersion: entry.version }, { ...schedule, anchor: '2026-12-20' }, today);

  assert.deepEqual(unpaid.entries, []);
  assert.equal(scheduledEntries(unpaid, today)[0].date, '2026-12-20');
  assert.throws(() => repeatEntry(paid, { id: 'gone', expectedVersion: 1 }, schedule, today), /deleted in another tab/);
  assert.throws(() => repeatEntry(paid, { id: 'gas', expectedVersion: entry.version + 1 }, schedule, today));
});

test('autopay occurrences read as paid from their date, and turning it off keeps earlier dates paid', () => {
  const netflix = { id: 'tv', kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Subscriptions'], anchor: '2026-10-06', frequency: 'monthly', autopay: true };
  let ledger = change(emptyLedger(), netflix, '2026-10-01');

  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2026-12-05').status, 'posted');
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2026-12-05').settledOn, '2026-11-06');
  assert.equal(findEntry(ledger, 'r:tv:2026-12-06', '2026-12-05').status, 'pending');
  // Without today (the old behavior) nothing is paid automatically.
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06').status, 'pending');

  const view = deriveLedger(ledger, '2026-12-05');

  assert.deepEqual(view.history.map(entry => entry.date), ['2026-11-06', '2026-10-06']);
  assert.equal(view.pending[0].date, '2026-12-06');
  // Settling a paid autopay occurrence again changes nothing.
  assert.equal(settleEntry(ledger, { id: 'r:tv:2026-11-06', expectedVersion: 1, amount: 1549, date: '2026-12-05' }, '2026-12-05'), ledger);

  ledger = change(ledger, { ...netflix, autopay: false }, '2026-12-05');
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2027-01-10').status, 'posted');
  assert.equal(findEntry(ledger, 'r:tv:2027-01-06', '2027-01-10').status, 'pending');
  assert.equal(Object.hasOwn(ledger.schedules[0], 'autopay'), false);
});

test('a weekly schedule near the year 9999 stops at the last date that exists', () => {
  const period = { anchor: '9999-12-20', frequency: 'weekly', from: '9999-12-20', until: null, endsOn: null };

  assert.deepEqual([...occurrenceDates(period)], ['9999-12-20', '9999-12-27']);
  assert.deepEqual([...occurrenceDates({ ...period, frequency: 'biweekly' })], ['9999-12-20']);
  assert.deepEqual([...occurrenceDates({ ...period, anchor: '9999-12-31', from: '9999-12-31' })], ['9999-12-31']);
});

test('occurrences keep to the through date, the inclusive end date and the exclusive until date', () => {
  const period = { anchor: '2026-01-31', frequency: 'monthly', from: '2026-01-31', until: null, endsOn: null };

  assert.deepEqual([...occurrenceDates(period, '2026-03-31')], ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepEqual([...occurrenceDates({ ...period, endsOn: '2026-02-28' }, '2026-12-31')], ['2026-01-31', '2026-02-28']);
  assert.deepEqual([...occurrenceDates({ ...period, until: '2026-02-28' }, '2026-12-31')], ['2026-01-31']);
  assert.deepEqual([...occurrenceDates({ ...period, from: '2026-02-01' }, '2026-04-30')], ['2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual([...occurrenceDates({ ...period, from: '2026-02-01', until: '2026-02-01' })], []);
  assert.deepEqual([...occurrenceDates({ ...period, anchor: '9999-11-30', from: '9999-11-30' })], ['9999-11-30', '9999-12-30']);
});

test('deleting a schedule leaves unrelated one-time entries and other schedules alone', () => {
  const today = '2026-01-10';
  let ledger = saveEntry(emptyLedger(), { id: 'lunch', expectedVersion: null, kind: 'expense', amount: 100, date: '2026-01-20', description: '', category: '' }, today);

  ledger = change(ledger, { ...details, id: 'rent', anchor: '2026-01-15' }, today);
  ledger = change(ledger, { ...details, id: 'gym', anchor: '2026-01-16' }, today);

  const entries = scheduledEntries(ledger, '2026-03-01', today);
  const rent = ledger.schedules.find(schedule => schedule.id === 'rent');
  const result = deleteSchedule({ ...ledger, entries }, { id: 'rent', expectedVersion: rent.version });

  assert.ok(result.entries.some(entry => entry.id === 'lunch'));
  assert.ok(result.entries.some(entry => entry.seriesId === 'gym'));
  assert.ok(!result.entries.some(entry => entry.seriesId === 'rent'));
  assert.deepEqual(result.schedules.map(schedule => schedule.id), ['gym']);
  assert.equal(deleteSchedule(result, { id: 'rent', expectedVersion: rent.version }), result);
  assert.throws(() => deleteSchedule(ledger, { id: 'gym', expectedVersion: 99 }), /changed in another tab/);
});
