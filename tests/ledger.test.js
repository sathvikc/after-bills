import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { changeSettings, deleteEntry, deriveLedger, saveEntry, settleEntry, undoSettle } from '../src/js/domain/ledger.js';
import { formatMoney, moneyInput, parseMoney, typedMoney } from '../src/js/domain/money.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry } from '../src/js/domain/recurrence.js';

const today = '2026-01-10';
const details = { kind: 'expense', description: '', category: '', amount: 100 };

function add(ledger, id, amount, date, kind = 'expense') {
  return saveEntry(ledger, { ...details, id, amount, date, kind, expectedVersion: null }, today);
}

test('cash carries income, reserves bills through payday inclusive, and exposes a shortfall', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 500 };

  ledger = changeSchedule(ledger, {
    id: 'pay', kind: 'income', amount: 4000, description: '', category: '', anchor: '2026-01-15', frequency: 'monthly', paycheck: true, expectedVersion: null
  }, today);

  ledger = add(ledger, 'salary', 500, today, 'income');
  ledger = add(ledger, 'coffee', 200, '2026-01-09');
  ledger = add(ledger, 'overdue-tomorrow', 600, '2026-01-11');
  ledger = add(ledger, 'on-payday', 500, '2026-01-15');
  ledger = add(ledger, 'later', 900, '2026-01-16');
  const later = deriveLedger(ledger, '2026-01-12');

  assert.equal(later.cash, 800n);
  assert.equal(later.reserved, 1100n);
  assert.equal(later.available, -300n);
  assert.deepEqual(later.pending.filter(entry => !entry.seriesId).map(entry => entry.id), ['overdue-tomorrow', 'on-payday', 'later']);
  assert.equal(deriveLedger(ledger, '2026-01-16').through, '2026-02-15');
});

test('a rolling window covers the next 30 calendar days', () => {
  let ledger = emptyLedger();

  ledger = add(ledger, 'included', 21, '2026-02-09');
  ledger = add(ledger, 'excluded', 20, '2026-02-10');
  assert.equal(deriveLedger(ledger, today).available, -21n);
  assert.equal(deriveLedger(emptyLedger(), today).available, 0n);
});

test('settlement records the actual amount and date once, releasing the entire estimate', () => {
  let ledger = emptyLedger();

  ledger.settings.openingBalance = 500;
  ledger = add(ledger, 'electricity', 200, '2026-01-11');
  const bill = findEntry(ledger, 'electricity');
  const input = { id: bill.id, expectedVersion: bill.version, amount: 160, date: today };

  assert.equal(deriveLedger(ledger, today).available, 300n);
  assert.throws(() => settleEntry(ledger, { ...input, date: '2026-01-11' }, today), /on or before today/);
  const paid = settleEntry(ledger, input, today);

  assert.equal(settleEntry(paid, { ...input, amount: 250 }, today), paid);
  assert.equal(paid.entries.length, 1);
  assert.equal(paid.entries[0].date, '2026-01-11');
  assert.equal(paid.entries[0].settledOn, today);
  assert.equal(deriveLedger(paid, today).available, 340n);
  assert.equal(deriveLedger(paid, today).reserved, 0n);
});

test('rescheduling an unpaid bill into the past keeps it unpaid and edits reject a stale version', () => {
  let ledger = add(emptyLedger(), 'due', 200, '2026-01-11');
  const bill = findEntry(ledger, 'due');
  const input = { ...bill, expectedVersion: bill.version, date: '2026-01-09' };

  ledger = saveEntry({ ...ledger, revision: 1 }, input, today);
  assert.equal(findEntry(ledger, 'due').status, 'pending');
  assert.throws(() => saveEntry(ledger, input, today), /changed in another tab/);
});

test('future income counts only after receipt', () => {
  const ledger = add(emptyLedger(), 'salary', 500, '2026-01-11', 'income');
  const salary = findEntry(ledger, 'salary');

  assert.equal(deriveLedger(ledger, '2026-01-12').cash, 0n);
  const received = settleEntry(ledger, { id: salary.id, expectedVersion: salary.version, amount: 450, date: today }, today);

  assert.equal(deriveLedger(received, today).cash, 450n);
});

test('currency settings and exact minor units', () => {
  const ledger = emptyLedger();

  assert.equal(parseMoney('0.29', 'USD'), 29);
  assert.equal(parseMoney('1,201', 'KWD'), 1201);
  assert.equal(parseMoney('-.05', 'USD', { signed: true }), -5);
  assert.equal(moneyInput(-5, 'USD'), '-0.05');
  assert.match(formatMoney(-5n, 'USD'), /-/);
  assert.match(formatMoney(9_007_199_254_740_993n, 'USD'), /\.93$/);
  assert.throws(() => parseMoney('1.5', 'JPY'), /whole amount/);
  assert.throws(() => parseMoney('0', 'USD'), /greater than zero/);
  const changed = changeSettings(ledger, { ...ledger.settings, currency: 'JPY' }, ledger.settings);

  assert.equal(changed.settings.currency, 'JPY');
  const withEntries = add(ledger, 'coffee', 100, today);

  assert.throws(() => changeSettings(withEntries, changed.settings, ledger.settings), /before recording amounts/);
});

test('an opening balance edit rejects a concurrent change to currency', () => {
  const ledger = emptyLedger();
  const expected = ledger.settings;
  const changed = changeSettings(ledger, { ...expected, currency: 'JPY' }, expected);

  assert.throws(() => changeSettings(changed, { ...expected, openingBalance: 500 }, expected), /currency changed/);
});

test('deleting a one-time entry restores cash or reservations and ignores a committed retry', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  ledger = { ...add(ledger, 'typo', 700, '2026-01-09'), revision: 1 };
  ledger = { ...add(ledger, 'bill', 300, '2026-01-20'), revision: 2 };
  assert.equal(deriveLedger(ledger, today).available, 0n);
  const typo = findEntry(ledger, 'typo');

  ledger = { ...deleteEntry(ledger, { id: 'typo', expectedVersion: typo.version }), revision: 3 };
  const bill = findEntry(ledger, 'bill');

  ledger = { ...deleteEntry(ledger, { id: 'bill', expectedVersion: bill.version }), revision: 4 };
  assert.deepEqual(deriveLedger(ledger, today), { ...deriveLedger(emptyLedger(), today), cash: 1000n, available: 1000n });
  assert.equal(deleteEntry(ledger, { id: 'typo', expectedVersion: typo.version }), ledger);
});

test('deleting checks the version and leaves recurring occurrences to Skip', () => {
  let ledger = { ...add(emptyLedger(), 'lunch', 100, today), revision: 1 };

  assert.throws(() => deleteEntry(ledger, { id: 'lunch', expectedVersion: 99 }), /changed in another tab/);
  ledger = { ...changeSchedule(ledger, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-15', frequency: 'monthly', expectedVersion: null }, today), revision: 2 };
  const gym = findEntry(ledger, 'r:gym:2026-01-15');

  assert.throws(() => deleteEntry(ledger, { id: gym.id, expectedVersion: gym.version }), /recurring/);
});

test('deleting a schedule removes unpaid occurrences and keeps recorded payments as one-time entries', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  const gym = { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: 'Health', anchor: '2026-01-05', frequency: 'weekly', expectedVersion: null };

  ledger = { ...changeSchedule(ledger, gym, '2026-01-05'), revision: 1 };
  const first = findEntry(ledger, 'r:gym:2026-01-05');

  ledger = { ...settleEntry(ledger, { id: first.id, expectedVersion: first.version, amount: 50, date: '2026-01-05' }, today), revision: 2 };
  const edited = findEntry(ledger, 'r:gym:2026-01-12');

  ledger = { ...saveEntry(ledger, { ...edited, expectedVersion: edited.version, amount: 60 }, today), revision: 3 };
  const schedule = ledger.schedules[0];

  ledger = { ...deleteSchedule(ledger, { id: 'gym', expectedVersion: schedule.version }), revision: 4 };
  assert.deepEqual(ledger.schedules, []);

  assert.deepEqual(ledger.entries.map(({ id, seriesId, occurrenceOn, settledOn, description }) => ({ id, seriesId, occurrenceOn, settledOn, description })),
    [{ id: 'gym-2026-01-05', seriesId: null, occurrenceOn: null, settledOn: '2026-01-05', description: 'Gym' }]);

  const view = deriveLedger(ledger, today);

  assert.equal(view.cash, 950n);
  assert.equal(view.reserved, 0n);
  assert.equal(view.pending.length, 0);
  assert.doesNotThrow(() => parseBackup(exportBackup(ledger)));
  assert.equal(deleteSchedule(ledger, { id: 'gym', expectedVersion: schedule.version }), ledger);
});

test('undoing a payment restores the bill exactly as it was before it was settled', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  ledger = { ...changeSchedule(ledger, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-12', frequency: 'weekly', expectedVersion: null }, today), revision: 1 };
  ledger = { ...add(ledger, 'phone', 30, '2026-01-14'), revision: 2 };
  const edited = findEntry(ledger, 'r:gym:2026-01-19');

  ledger = { ...saveEntry(ledger, { ...edited, expectedVersion: edited.version, amount: 70 }, today), revision: 3 };
  const before = deriveLedger(ledger, today);

  for (const id of ['r:gym:2026-01-12', 'phone', 'r:gym:2026-01-19']) {
    const previous = findEntry(ledger, id);
    const stored = ledger.entries.some(entry => entry.id === id);
    const paid = { ...settleEntry(ledger, { id, expectedVersion: previous.version, amount: previous.amount, date: today }, today), revision: ledger.revision + 1 };
    const posted = findEntry(paid, id);

    assert.equal(posted.status, 'posted');
    const undone = { ...undoSettle(paid, { id, expectedVersion: posted.version, previous, stored }), revision: paid.revision + 1 };
    const after = deriveLedger(undone, today);

    assert.deepEqual([after.cash, after.reserved], [before.cash, before.reserved]);
    assert.deepEqual({ ...findEntry(undone, id), version: 0 }, { ...previous, version: 0 });
    assert.equal(undoSettle(undone, { id, expectedVersion: posted.version, previous, stored }), undone);
  }
});

test('undoing a payment refuses a payment that changed in another tab', () => {
  let ledger = { ...add(emptyLedger(), 'phone', 30, '2026-01-14'), revision: 1 };
  const previous = findEntry(ledger, 'phone');

  ledger = { ...settleEntry(ledger, { id: 'phone', expectedVersion: previous.version, amount: 30, date: today }, today), revision: 2 };
  const posted = findEntry(ledger, 'phone');

  ledger = { ...saveEntry(ledger, { ...posted, expectedVersion: posted.version, amount: 35, date: today }, today), revision: 3 };
  assert.throws(() => undoSettle(ledger, { id: 'phone', expectedVersion: posted.version, previous, stored: true }), /changed in another tab/);
});

test('amount fields fill from the right like banking apps, with no decimal point to type', () => {
  assert.equal(typedMoney('1', 'USD'), '0.01');
  assert.equal(typedMoney('0.012', 'USD'), '0.12');
  assert.equal(typedMoney('1.234', 'USD'), '12.34');
  assert.equal(typedMoney('12.3', 'USD'), '1.23');
  assert.equal(typedMoney('0.0', 'USD'), '');
  assert.equal(typedMoney('$1,250.00', 'USD'), '1250.00');
  assert.equal(typedMoney('-5', 'USD'), '0.05');
  assert.equal(typedMoney('-5', 'USD', { signed: true }), '-0.05');
  assert.equal(typedMoney('-', 'USD', { signed: true }), '-');
  assert.equal(typedMoney('1234', 'JPY'), '1234');
  assert.equal(typedMoney('1234', 'KWD'), '1.234');
  assert.equal(parseMoney(typedMoney('9'.repeat(20), 'USD'), 'USD'), 999999999999);
});

test('history lists the latest settlement first and the later saved payment first within a day', () => {
  let ledger = emptyLedger();

  ledger.settings.openingBalance = 1000;
  ledger = add(ledger, 'first', 100, '2026-01-11');
  ledger = add(ledger, 'second', 100, '2026-01-12');
  ledger = add(ledger, 'third', 100, '2026-01-13');

  const pay = (id, date) => {
    const entry = findEntry(ledger, id);

    ledger = settleEntry(ledger, { id, expectedVersion: entry.version, amount: 100, date }, today);
    ledger = { ...ledger, revision: ledger.revision + 1 };
  };

  pay('first', '2026-01-08');
  pay('second', '2026-01-09');
  pay('third', '2026-01-08');

  assert.deepEqual(deriveLedger(ledger, today).history.map(entry => entry.id), ['second', 'third', 'first']);
});

test('saving settings that match what the form opened with changes nothing, even after another tab edited them', () => {
  const ledger = emptyLedger();
  const same = { ...ledger.settings };

  assert.equal(changeSettings(ledger, same, same), ledger);

  const edited = { ...ledger, settings: { ...ledger.settings, theme: 'dark' } };

  assert.equal(changeSettings(edited, same, same), edited);
  assert.throws(() => changeSettings(edited, { ...same, theme: 'light' }, same), /changed in another tab/);
  assert.equal(changeSettings(edited, { ...same, openingBalance: 500 }, same).settings.theme, 'dark');
});
