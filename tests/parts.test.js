import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { deriveBook, saveTransaction, settleTransaction } from '../src/js/domain/book.js';
import { describeChange, partsDetail } from '../src/js/state/view-state.js';
import { recordHistory } from '../src/js/domain/history.js';
import { emptyBook } from '../src/js/domain/records.js';
import { changeSchedule, findTransaction } from '../src/js/domain/recurrence.js';

const today = '2026-12-27';
const order = { id: 'order', kind: 'expense', amount: 10000, description: 'Order', tags: ['Shopping'], date: '2026-12-20', expectedVersion: null };
const parts = [{ amount: 10000, on: '2026-12-20' }, { amount: -3000, on: '2026-12-22' }, { amount: 2000, on: '2026-12-26' }];

test('a transaction made of several amounts counts their total, and keeps each amount with its date', () => {
  const book = saveTransaction(emptyBook(), { ...order, parts }, today);
  const saved = book.transactions[0];

  assert.equal(saved.amount, 9000);
  assert.deepEqual(saved.parts, parts);
  assert.equal(deriveBook(book, today).cash, -9000n);
  assert.equal(partsDetail(saved, 'USD'), '$100.00 − $30.00 + $20.00');
});

test('the first amount follows the transaction date, and saving one amount drops the breakdown', () => {
  let book = saveTransaction(emptyBook(), { ...order, parts }, today);

  book = saveTransaction(book, { ...order, date: '2026-12-21', parts, expectedVersion: book.transactions[0].version }, today);
  assert.equal(book.transactions[0].parts[0].on, '2026-12-21');

  book = saveTransaction(book, { ...order, amount: 7000, expectedVersion: book.transactions[0].version }, today);
  assert.equal(book.transactions[0].amount, 7000);
  assert.equal(book.transactions[0].parts, undefined);
});

test('amounts must start by adding, be filled in and add up to more than zero', () => {
  const save = list => saveTransaction(emptyBook(), { ...order, parts: list }, today);

  assert.throws(() => save([{ amount: -100, on: today }, { amount: 500, on: today }]), /first amount must add/);
  assert.throws(() => save([{ amount: 100, on: today }, { amount: -100, on: today }]), /more than zero/);
  assert.throws(() => save([{ amount: 100, on: today }, { amount: 0, on: today }]), /Enter each amount/);
  assert.throws(() => save([{ amount: 100, on: today }, { amount: 5, on: 'soon' }]), /valid date/);
  assert.equal(save([{ amount: 100, on: today }]).transactions[0].parts, undefined);
});

test('a date of a schedule keeps one amount', () => {
  const book = changeSchedule(emptyBook(), { id: 'rent', kind: 'expense', amount: 1000, description: 'Rent', tags: [], anchor: '2027-01-01', frequency: 'monthly', expectedVersion: null }, today);
  const january = findTransaction(book, 'r:rent:2027-01-01', today);

  assert.throws(() => saveTransaction(book, { ...january, date: january.date, parts, expectedVersion: january.version }, today), /one-time/);
});

test('paying a different amount than the parts add up to keeps a plain amount', () => {
  const book = saveTransaction(emptyBook(), { ...order, date: '2027-01-05', parts: [{ amount: 10000, on: '2027-01-05' }, { amount: -1000, on: '2027-01-05' }] }, today);
  const pending = book.transactions[0];

  assert.deepEqual(settleTransaction(book, { id: 'order', expectedVersion: pending.version, amount: 9000, date: today }, today).transactions[0].parts, pending.parts);
  assert.equal(settleTransaction(book, { id: 'order', expectedVersion: pending.version, amount: 8000, date: today }, today).transactions[0].parts, undefined);
});

test('backups carry the amounts and refuse ones that do not add up', () => {
  const book = saveTransaction(emptyBook(), { ...order, parts }, today);
  const text = exportBackup(book);

  assert.equal(JSON.parse(text).version, 12);
  assert.deepEqual(parseBackup(text).transactions[0].parts, parts);

  const broken = JSON.parse(text);

  broken.book.transactions[0].amount = 10000;
  assert.throws(() => parseBackup(JSON.stringify(broken)), /invalid records/);
});

test('the history says which amounts were added or taken off', () => {
  const context = { today, at: '2026-12-27T10:00:00Z', newId: () => crypto.randomUUID() };
  const first = recordHistory(emptyBook(), saveTransaction(emptyBook(), order, today), context);
  const next = recordHistory(first, saveTransaction(first, { ...order, parts: parts.slice(0, 2), expectedVersion: first.transactions[0].version }, today), context);
  const last = recordHistory(next, saveTransaction(next, { ...order, parts, expectedVersion: next.transactions[0].version }, today), context);

  assert.deepEqual(describeChange(next.changes.at(-1), 'USD', today).lines, ['Amount $100.00 → $70.00', 'Amounts: added −$30.00 on Dec 22']);
  assert.deepEqual(describeChange(last.changes.at(-1), 'USD', today).lines, ['Amount $70.00 → $90.00', 'Amounts: added +$20.00 on Dec 26']);
});
