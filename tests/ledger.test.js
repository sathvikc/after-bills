import assert from 'node:assert/strict';
import test from 'node:test';
import { changeSettings, deriveLedger, saveEntry, settleEntry } from '../src/js/domain/ledger.js';
import { formatMoney, moneyInput, parseMoney } from '../src/js/domain/money.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { findEntry } from '../src/js/domain/recurrence.js';

const today = '2026-01-10';
const details = { kind: 'expense', description: '', category: '', amount: 100 };

function add(ledger, id, amount, date, kind = 'expense') {
  return saveEntry(ledger, { ...details, id, amount, date, kind, expectedVersion: null }, today);
}

test('cash carries income, reserves bills through payday inclusive, and exposes a shortfall', () => {
  let ledger = emptyLedger();
  ledger.settings = { ...ledger.settings, openingBalance: 500, payday: '2026-01-15' };
  ledger = add(ledger, 'salary', 500, today, 'income');
  ledger = add(ledger, 'coffee', 200, '2026-01-09');
  ledger = add(ledger, 'overdue-tomorrow', 600, '2026-01-11');
  ledger = add(ledger, 'on-payday', 500, '2026-01-15');
  ledger = add(ledger, 'later', 900, '2026-01-16');
  ledger = add(ledger, 'expected-salary', 4000, '2026-01-15', 'income');
  const later = deriveLedger(ledger, '2026-01-12');
  assert.equal(later.cash, 800n);
  assert.equal(later.reserved, 1100n);
  assert.equal(later.available, -300n);
  assert.deepEqual(later.pending.map(entry => entry.id), ['overdue-tomorrow', 'expected-salary', 'on-payday', 'later']);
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
