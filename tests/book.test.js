import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { changeSettings, deleteTransaction, deriveBook, renameTag, saveTransaction, settleTransaction, undoSettle } from '../src/js/domain/book.js';
import { formatMoney, moneyInput, parseMoney, typedMoney } from '../src/js/domain/money.js';
import { emptyBook, upgradeBook } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, deleteScheduleFrom, findTransaction } from '../src/js/domain/recurrence.js';
import { matchesFilter } from '../src/js/domain/filters.js';

const today = '2026-01-10';
const details = { kind: 'expense', description: '', category: '', amount: 100 };

function add(book, id, amount, date, kind = 'expense') {
  return saveTransaction(book, { ...details, id, amount, date, kind, expectedVersion: null }, today);
}

/** Records carrying any of these tags, as one Transactions tag filter keeps them. */
const withTags = (records, tags) => records.filter(matchesFilter({ include: tags, exclude: [], match: 'any' }));

test('cash carries income, holds bills to the end of the month, and exposes a shortfall', () => {
  let book = emptyBook();

  book.settings = { ...book.settings, openingBalance: 500 };

  book = changeSchedule(book, {
    id: 'pay', kind: 'income', amount: 4000, description: '', category: '', anchor: '2026-01-15', frequency: 'monthly', paycheck: true, expectedVersion: null
  }, today);

  book = add(book, 'salary', 500, today, 'income');
  book = add(book, 'coffee', 200, '2026-01-09');
  book = add(book, 'overdue-tomorrow', 600, '2026-01-11');
  book = add(book, 'on-payday', 500, '2026-01-15');
  book = add(book, 'later', 900, '2026-01-16');
  const later = deriveBook(book, '2026-01-12');

  assert.equal(later.cash, 800n);
  assert.equal(later.reserved, 2000n);
  assert.equal(later.available, -1200n);
  assert.deepEqual(later.pending.filter(transaction => !transaction.seriesId).map(transaction => transaction.id), ['overdue-tomorrow', 'on-payday', 'later']);
  assert.equal(deriveBook(book, '2026-01-16').through, '2026-01-31');
});

test('bills are held through the last day of this month', () => {
  let book = emptyBook();

  book = add(book, 'included', 21, '2026-01-31');
  book = add(book, 'excluded', 20, '2026-02-01');
  assert.equal(deriveBook(book, today).available, -21n);
  assert.equal(deriveBook(emptyBook(), today).available, 0n);
});

test('settlement records the actual amount and date once, releasing the entire estimate', () => {
  let book = emptyBook();

  book.settings.openingBalance = 500;
  book = add(book, 'electricity', 200, '2026-01-11');
  const bill = findTransaction(book, 'electricity');
  const input = { id: bill.id, expectedVersion: bill.version, amount: 160, date: today };

  assert.equal(deriveBook(book, today).available, 300n);
  assert.throws(() => settleTransaction(book, { ...input, date: '2026-01-11' }, today), /on or before today/);
  const paid = settleTransaction(book, input, today);

  assert.equal(settleTransaction(paid, { ...input, amount: 250 }, today), paid);
  assert.equal(paid.transactions.length, 1);
  assert.equal(paid.transactions[0].date, '2026-01-11');
  assert.equal(paid.transactions[0].settledOn, today);
  assert.equal(deriveBook(paid, today).available, 340n);
  assert.equal(deriveBook(paid, today).reserved, 0n);
});

test('rescheduling an unpaid bill into the past keeps it unpaid and edits reject a stale version', () => {
  let book = add(emptyBook(), 'due', 200, '2026-01-11');
  const bill = findTransaction(book, 'due');
  const input = { ...bill, expectedVersion: bill.version, date: '2026-01-09' };

  book = saveTransaction({ ...book, revision: 1 }, input, today);
  assert.equal(findTransaction(book, 'due').status, 'pending');
  assert.throws(() => saveTransaction(book, input, today), /changed in another tab/);
});

test('future income counts only after receipt', () => {
  const book = add(emptyBook(), 'salary', 500, '2026-01-11', 'income');
  const salary = findTransaction(book, 'salary');

  assert.equal(deriveBook(book, '2026-01-12').cash, 0n);
  const received = settleTransaction(book, { id: salary.id, expectedVersion: salary.version, amount: 450, date: today }, today);

  assert.equal(deriveBook(received, today).cash, 450n);
});

test('currency settings and exact minor units', () => {
  const book = emptyBook();

  assert.equal(parseMoney('0.29', 'USD'), 29);
  assert.equal(parseMoney('1,201', 'KWD'), 1201);
  assert.equal(parseMoney('-.05', 'USD', { signed: true }), -5);
  assert.equal(moneyInput(-5, 'USD'), '-0.05');
  assert.match(formatMoney(-5n, 'USD'), /-/);
  assert.match(formatMoney(9_007_199_254_740_993n, 'USD'), /\.93$/);
  assert.throws(() => parseMoney('1.5', 'JPY'), /whole amount/);
  assert.throws(() => parseMoney('0', 'USD'), /greater than zero/);
  const changed = changeSettings(book, { ...book.settings, currency: 'JPY' }, book.settings);

  assert.equal(changed.settings.currency, 'JPY');
  const withTransactions = add(book, 'coffee', 100, today);

  assert.throws(() => changeSettings(withTransactions, changed.settings, book.settings), /before recording amounts/);
});

test('an opening balance edit rejects a concurrent change to currency', () => {
  const book = emptyBook();
  const expected = book.settings;
  const changed = changeSettings(book, { ...expected, currency: 'JPY' }, expected);

  assert.throws(() => changeSettings(changed, { ...expected, openingBalance: 500 }, expected), /currency changed/);
});

test('deleting a one-time transaction restores cash or reservations and ignores a committed retry', () => {
  let book = emptyBook();

  book.settings = { ...book.settings, openingBalance: 1000 };
  book = { ...add(book, 'typo', 700, '2026-01-09'), revision: 1 };
  book = { ...add(book, 'bill', 300, '2026-01-20'), revision: 2 };
  assert.equal(deriveBook(book, today).available, 0n);
  const typo = findTransaction(book, 'typo');

  book = { ...deleteTransaction(book, { id: 'typo', expectedVersion: typo.version }), revision: 3 };
  const bill = findTransaction(book, 'bill');

  book = { ...deleteTransaction(book, { id: 'bill', expectedVersion: bill.version }), revision: 4 };
  assert.deepEqual(deriveBook(book, today), { ...deriveBook(emptyBook(), today), cash: 1000n, available: 1000n });
  assert.equal(deleteTransaction(book, { id: 'typo', expectedVersion: typo.version }), book);
});

test('deleting checks the version, and a date of a schedule is skipped so it never comes back unpaid', () => {
  let book = { ...add(emptyBook(), 'lunch', 100, today), revision: 1 };

  book.settings = { ...book.settings, openingBalance: 1000 };
  assert.throws(() => deleteTransaction(book, { id: 'lunch', expectedVersion: 99 }), /changed in another tab/);
  book = { ...changeSchedule(book, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-05', frequency: 'monthly', expectedVersion: null }, '2026-01-05'), revision: 2 };
  const unpaid = findTransaction(book, 'r:gym:2026-02-05');

  book = { ...deleteTransaction(book, { id: unpaid.id, expectedVersion: unpaid.version }, today), revision: 3 };
  assert.equal(findTransaction(book, unpaid.id).status, 'skipped');

  // A recorded payment from a schedule can be deleted too: the money goes back and the date stays settled as skipped.
  const first = findTransaction(book, 'r:gym:2026-01-05');

  book = { ...settleTransaction(book, { id: first.id, expectedVersion: first.version, amount: 50, date: '2026-01-05' }, today), revision: 4 };
  assert.equal(deriveBook(book, today).cash, 850n);
  const paid = findTransaction(book, first.id);

  book = { ...deleteTransaction(book, { id: paid.id, expectedVersion: paid.version }, today), revision: 5 };

  const view = deriveBook(book, today);

  assert.equal(view.cash, 900n);
  assert.deepEqual(view.pending.filter(item => item.seriesId === 'gym').map(item => item.date).slice(0, 2), ['2026-03-05', '2026-04-05']);
  assert.equal(book.schedules[0].anchor, '2026-01-05');
  assert.doesNotThrow(() => parseBackup(exportBackup(book)));
});

test('deleting a schedule from one date ends it the day before, and from its first date deletes it', () => {
  let book = emptyBook();

  book.settings = { ...book.settings, openingBalance: 1000 };
  book = { ...changeSchedule(book, { id: 'pay', kind: 'income', amount: 400, description: 'Pay', category: '', anchor: '2026-01-03', frequency: 'monthly', expectedVersion: null }, '2026-01-03'), revision: 1 };
  const january = findTransaction(book, 'r:pay:2026-01-03');

  book = { ...settleTransaction(book, { id: january.id, expectedVersion: january.version, amount: 410, date: '2026-01-03' }, today), revision: 2 };
  const march = findTransaction(book, 'r:pay:2026-03-03');

  // March was paid early, then the rest of the schedule is deleted from February: March stays as a one-time payment.
  book = { ...settleTransaction(book, { id: march.id, expectedVersion: march.version, amount: 400, date: today }, today), revision: 3 };
  book = { ...deleteScheduleFrom(book, { id: 'pay', expectedVersion: book.schedules[0].version, from: '2026-02-03' }), revision: 4 };

  const view = deriveBook(book, today);

  assert.equal(book.schedules[0].endsOn, '2026-02-02');
  assert.deepEqual(view.pending.filter(item => item.seriesId === 'pay'), []);
  assert.equal(view.cash, 1810n);
  assert.deepEqual(book.transactions.map(item => [item.id, item.seriesId, item.amount]), [['r:pay:2026-01-03', 'pay', 410], ['pay-2026-03-03', null, 400]]);
  assert.doesNotThrow(() => parseBackup(exportBackup(book)));

  // From its first date nothing is left to keep, so the schedule goes, like a duplicate added by mistake.
  let duplicate = { ...changeSchedule(emptyBook(), { id: 'dup', kind: 'income', amount: 400, description: '', category: '', anchor: '2026-01-18', frequency: 'monthly', expectedVersion: null }, today), revision: 1 };

  duplicate = deleteScheduleFrom(duplicate, { id: 'dup', expectedVersion: duplicate.schedules[0].version, from: '2026-01-18' });
  assert.deepEqual(duplicate.schedules, []);
  assert.deepEqual(deriveBook(duplicate, today).pending, []);
  assert.throws(() => deleteScheduleFrom(book, { id: 'pay', expectedVersion: 1, from: '2026-02-03' }), /changed in another tab/);
});

test('deleting a schedule removes unpaid occurrences and keeps recorded payments as one-time transactions', () => {
  let book = emptyBook();

  book.settings = { ...book.settings, openingBalance: 1000 };
  const gym = { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: 'Health', anchor: '2026-01-05', frequency: 'weekly', expectedVersion: null };

  book = { ...changeSchedule(book, gym, '2026-01-05'), revision: 1 };
  const first = findTransaction(book, 'r:gym:2026-01-05');

  book = { ...settleTransaction(book, { id: first.id, expectedVersion: first.version, amount: 50, date: '2026-01-05' }, today), revision: 2 };
  const edited = findTransaction(book, 'r:gym:2026-01-12');

  book = { ...saveTransaction(book, { ...edited, expectedVersion: edited.version, amount: 60 }, today), revision: 3 };
  const schedule = book.schedules[0];

  book = { ...deleteSchedule(book, { id: 'gym', expectedVersion: schedule.version }), revision: 4 };
  assert.deepEqual(book.schedules, []);

  assert.deepEqual(book.transactions.map(({ id, seriesId, occurrenceOn, settledOn, description }) => ({ id, seriesId, occurrenceOn, settledOn, description })),
    [{ id: 'gym-2026-01-05', seriesId: null, occurrenceOn: null, settledOn: '2026-01-05', description: 'Gym' }]);

  const view = deriveBook(book, today);

  assert.equal(view.cash, 950n);
  assert.equal(view.reserved, 0n);
  assert.equal(view.pending.length, 0);
  assert.doesNotThrow(() => parseBackup(exportBackup(book)));
  assert.equal(deleteSchedule(book, { id: 'gym', expectedVersion: schedule.version }), book);
});

test('undoing a payment restores the bill exactly as it was before it was settled', () => {
  let book = emptyBook();

  book.settings = { ...book.settings, openingBalance: 1000 };
  book = { ...changeSchedule(book, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-12', frequency: 'weekly', expectedVersion: null }, today), revision: 1 };
  book = { ...add(book, 'phone', 30, '2026-01-14'), revision: 2 };
  const edited = findTransaction(book, 'r:gym:2026-01-19');

  book = { ...saveTransaction(book, { ...edited, expectedVersion: edited.version, amount: 70 }, today), revision: 3 };
  const before = deriveBook(book, today);

  for (const id of ['r:gym:2026-01-12', 'phone', 'r:gym:2026-01-19']) {
    const previous = findTransaction(book, id);
    const stored = book.transactions.some(transaction => transaction.id === id);
    const paid = { ...settleTransaction(book, { id, expectedVersion: previous.version, amount: previous.amount, date: today }, today), revision: book.revision + 1 };
    const posted = findTransaction(paid, id);

    assert.equal(posted.status, 'posted');
    const undone = { ...undoSettle(paid, { id, expectedVersion: posted.version, previous, stored }), revision: paid.revision + 1 };
    const after = deriveBook(undone, today);

    assert.deepEqual([after.cash, after.reserved], [before.cash, before.reserved]);
    assert.deepEqual({ ...findTransaction(undone, id), version: 0 }, { ...previous, version: 0 });
    assert.equal(undoSettle(undone, { id, expectedVersion: posted.version, previous, stored }), undone);
  }
});

test('undoing a payment refuses a payment that changed in another tab', () => {
  let book = { ...add(emptyBook(), 'phone', 30, '2026-01-14'), revision: 1 };
  const previous = findTransaction(book, 'phone');

  book = { ...settleTransaction(book, { id: 'phone', expectedVersion: previous.version, amount: 30, date: today }, today), revision: 2 };
  const posted = findTransaction(book, 'phone');

  book = { ...saveTransaction(book, { ...posted, expectedVersion: posted.version, amount: 35, date: today }, today), revision: 3 };
  assert.throws(() => undoSettle(book, { id: 'phone', expectedVersion: posted.version, previous, stored: true }), /changed in another tab/);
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
  let book = emptyBook();

  book.settings.openingBalance = 1000;
  book = add(book, 'first', 100, '2026-01-11');
  book = add(book, 'second', 100, '2026-01-12');
  book = add(book, 'third', 100, '2026-01-13');

  const pay = (id, date) => {
    const transaction = findTransaction(book, id);

    book = settleTransaction(book, { id, expectedVersion: transaction.version, amount: 100, date }, today);
    book = { ...book, revision: book.revision + 1 };
  };

  pay('first', '2026-01-08');
  pay('second', '2026-01-09');
  pay('third', '2026-01-08');

  assert.deepEqual(deriveBook(book, today).history.map(transaction => transaction.id), ['second', 'third', 'first']);
});

test('saving settings that match what the form opened with changes nothing, even after another tab edited them', () => {
  const book = emptyBook();
  const same = { ...book.settings };

  assert.equal(changeSettings(book, same, same), book);

  const edited = { ...book, settings: { ...book.settings, theme: 'dark' } };

  assert.equal(changeSettings(edited, same, same), edited);
  assert.throws(() => changeSettings(edited, { ...same, theme: 'light' }, same), /changed in another tab/);
  assert.equal(changeSettings(edited, { ...same, openingBalance: 500 }, same).settings.theme, 'dark');
});

const pay = { id: 'pay', kind: 'income', amount: 200000, description: 'Pay', tags: [], anchor: '2026-01-02', frequency: 'biweekly', paycheck: true, expectedVersion: null };

test('paydays change nothing: bills are held to the end of the month', () => {
  let book = changeSchedule({ ...emptyBook(), settings: { ...emptyBook().settings, openingBalance: 100000 } }, pay, '2026-01-01');

  book = add(book, 'rent', 80000, '2026-01-16');
  book = add(book, 'phone', 3000, '2026-01-30');
  book = add(book, 'dinner', 5000, '2026-01-31');
  const onPayday = deriveBook(book, '2026-01-16');

  assert.equal(onPayday.through, '2026-01-31');
  assert.equal(onPayday.reserved, 88000n);
  assert.equal(onPayday.available, 12000n);
  assert.deepEqual([deriveBook(book, '2026-01-15').through, deriveBook(book, '2026-01-15').reserved], ['2026-01-31', 88000n]);
  assert.equal(deriveBook(book, '2026-01-17').reserved, 88000n);
  assert.equal(deriveBook(book, '2026-01-31').through, '2026-01-31');

  const rent = findTransaction(book, 'rent');
  const settled = settleTransaction(book, { id: 'rent', expectedVersion: rent.version, amount: 80000, date: '2026-01-16' }, '2026-01-16');

  assert.equal(deriveBook(settled, '2026-01-17').reserved, 8000n);
});

test('a book that starts overdrawn reports the shortfall exactly', () => {
  let book = emptyBook();

  book = changeSettings(book, { ...book.settings, openingBalance: -25000 }, book.settings);
  book = add(book, 'rent', 10000, '2026-01-20');
  const view = deriveBook(book, today);

  assert.equal(view.cash, -25000n);
  assert.equal(view.reserved, 10000n);
  assert.equal(view.available, -35000n);
  assert.equal(formatMoney(Number(view.available), 'USD'), '-$350.00');
});

test('totals beyond the safe integer range stay exact', () => {
  const max = 999_999_999_999;
  const transaction = index => ({
    id: `big-${index}`, kind: 'income', amount: max, description: '', tags: [], date: '2026-01-09', status: 'posted',
    settledOn: '2026-01-09', seriesId: null, occurrenceOn: null, version: 1
  });

  const book = { ...emptyBook(), transactions: Array.from({ length: 10_000 }, (_, index) => transaction(index)) };
  const view = deriveBook(book, today);

  assert.equal(view.cash, BigInt(max) * 10_000n);
  assert.ok(view.cash > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(formatMoney(view.cash, 'USD'), '$99,999,999,999,900.00');
});

test('a bill that two tabs edit is saved once and the second save is refused without losing the first', () => {
  const base = add(emptyBook(), 'bill', 200, '2026-01-20');
  const opened = findTransaction(base, 'bill');
  const first = saveTransaction({ ...base, revision: 1 }, { ...opened, expectedVersion: opened.version, amount: 250 }, today);
  const second = { ...opened, expectedVersion: opened.version, amount: 999 };

  assert.throws(() => saveTransaction({ ...first, revision: 2 }, second, today), /changed in another tab/);
  assert.equal(findTransaction(first, 'bill').amount, 250);
  assert.equal(first.transactions.length, 1);
});

test('a bill paid in one tab cannot be edited or paid again from a stale form in another', () => {
  const base = { ...add(emptyBook(), 'bill', 200, '2026-01-12'), revision: 1 };
  const opened = findTransaction(base, 'bill');
  const paid = { ...settleTransaction(base, { id: 'bill', expectedVersion: opened.version, amount: 190, date: today }, today), revision: 2 };

  assert.throws(() => saveTransaction(paid, { ...opened, expectedVersion: opened.version, amount: 300 }, today), /changed in another tab/);
  assert.equal(settleTransaction(paid, { id: 'bill', expectedVersion: opened.version, amount: 300, date: today }, today), paid);
  assert.equal(findTransaction(paid, 'bill').amount, 190);
});

test('settings saved from two stale forms: the second is refused only when it touches what the first changed', () => {
  const book = emptyBook();
  const opened = { ...book.settings };
  const first = changeSettings(book, { ...opened, openingBalance: 5000 }, opened);

  assert.throws(() => changeSettings(first, { ...opened, openingBalance: 9000 }, opened), /changed in another tab/);
  assert.equal(first.settings.openingBalance, 5000);

  const both = changeSettings(first, { ...opened, theme: 'dark' }, opened);

  assert.deepEqual([both.settings.openingBalance, both.settings.theme], [5000, 'dark']);
});

test('the currency cannot change once an amount exists, from a stale form either', () => {
  const opened = { ...emptyBook().settings };
  const book = add(emptyBook(), 'lunch', 1200, today);

  assert.throws(() => changeSettings(book, { ...opened, currency: 'EUR' }, opened), /only before recording amounts/);
  assert.equal(changeSettings(emptyBook(), { ...opened, currency: 'EUR' }, opened).settings.currency, 'EUR');
});

test('a new transaction dated today posts at once, a future one waits, and a posted one cannot move into the future', () => {
  const posted = add(emptyBook(), 'now', 500, today);
  const waiting = add(posted, 'later', 700, '2026-01-11');

  assert.equal(findTransaction(waiting, 'now').status, 'posted');
  assert.equal(findTransaction(waiting, 'later').status, 'pending');
  assert.equal(deriveBook(waiting, today).cash, -500n);

  const transaction = findTransaction(waiting, 'now');

  assert.throws(() => saveTransaction({ ...waiting, revision: 1 }, { ...transaction, expectedVersion: transaction.version, date: '2026-01-11' }, today), /future date/);
  assert.throws(() => saveTransaction({ ...waiting, revision: 1 }, { ...transaction, expectedVersion: transaction.version, kind: 'income' }, today), /type of an existing transaction/);
  assert.throws(() => saveTransaction(waiting, { ...details, id: 'bad', expectedVersion: null, date: '2026-02-30' }, today), /valid date/);
  assert.throws(() => saveTransaction(waiting, { ...details, id: 'now', expectedVersion: null, date: today }, today), /changed in another tab/);
});

test('editing the date of a recorded payment moves it in history but not the day it was due', () => {
  let book = add(emptyBook(), 'bill', 500, '2026-01-12');
  const bill = findTransaction(book, 'bill');

  book = { ...settleTransaction(book, { id: 'bill', expectedVersion: bill.version, amount: 500, date: '2026-01-10' }, today), revision: 1 };
  const paid = findTransaction(book, 'bill');

  book = saveTransaction(book, { ...paid, expectedVersion: paid.version, date: '2026-01-08' }, today);

  assert.deepEqual([findTransaction(book, 'bill').date, findTransaction(book, 'bill').settledOn], ['2026-01-12', '2026-01-08']);
});

test('a payment needs a real positive amount and a date that has come', () => {
  const book = add(emptyBook(), 'bill', 500, '2026-01-12');
  const { version } = findTransaction(book, 'bill');

  for (const amount of [0, -5, 1.5, 1_000_000_000_000, '5']) {
    assert.throws(() => settleTransaction(book, { id: 'bill', expectedVersion: version, amount, date: today }, today), /valid actual amount/, String(amount));
  }

  for (const date of ['2026-01-11', '2026-02-30', '']) {
    assert.throws(() => settleTransaction(book, { id: 'bill', expectedVersion: version, amount: 500, date }, today), /on or before today/, date);
  }

  assert.throws(() => settleTransaction(book, { id: 'ghost', expectedVersion: null, amount: 500, date: today }, today), /no longer available/);
});

test('renaming a tag to exactly the longest allowed name works, and one more character is refused', () => {
  const book = add(emptyBook(), 'a', 100, today);
  const tagged = saveTransaction(book, { ...findTransaction(book, 'a'), expectedVersion: findTransaction(book, 'a').version, tags: ['Car'] }, today);
  const name = 'x'.repeat(24);

  assert.deepEqual(renameTag(tagged, { from: 'car', to: name }).transactions[0].tags, [name]);
  assert.throws(() => renameTag(tagged, { from: 'car', to: `${name}x` }), /at most 24/);
});

test('renaming into a tag a transaction already has leaves it once, and a full ten-tag transaction stays whole', () => {
  const tags = Array.from({ length: 10 }, (_, index) => `t${index}`);
  let book = saveTransaction(emptyBook(), { ...details, id: 'full', expectedVersion: null, date: today, tags }, today);

  book = renameTag(book, { from: 't3', to: 'T7' });
  assert.deepEqual(book.transactions[0].tags, ['t0', 't1', 't2', 't7', 't4', 't5', 't6', 't8', 't9']);

  book = renameTag(book, { from: 't0', to: 'brand-new' });
  assert.equal(book.transactions[0].tags.length, 9);
  assert.equal(book.transactions[0].tags[0], 'brand-new');
});

test('renaming a tag in a chart that lists both tags leaves one row', () => {
  let book = saveTransaction(emptyBook(), { ...details, id: 'a', expectedVersion: null, date: today, tags: ['Dining', 'Takeout'] }, today);

  book = { ...book, charts: [...book.charts, { id: 'eat', name: 'Eating out', tags: ['Dining', 'Takeout', 'Cafe'], rest: 'other' }] };
  book = renameTag(book, { from: 'Takeout', to: 'dining' });

  assert.deepEqual(book.charts.find(chart => chart.id === 'eat').tags, ['Dining', 'Cafe']);
  assert.deepEqual(book.transactions[0].tags, ['Dining']);
});

test('after a rename the Transactions tag filter finds the transactions under the new name and none under the old', () => {
  let book = saveTransaction(emptyBook(), { ...details, id: 'a', expectedVersion: null, date: today, tags: ['Gas'] }, today);

  book = renameTag(book, { from: 'Gas', to: 'Fuel' });

  assert.deepEqual(withTags(book.transactions, ['fuel']).map(transaction => transaction.id), ['a']);
  assert.deepEqual(withTags(book.transactions, ['gas']), []);
});

test('a book stored with entries before 0.54.0 reads them as transactions', () => {
  const { transactions, ...rest } = add(emptyBook(), 'lunch', 100, today);
  const upgraded = upgradeBook({ ...rest, entries: transactions });

  assert.deepEqual(upgraded.transactions, transactions);
  assert.equal(Object.hasOwn(upgraded, 'entries'), false);
});

test('each recorded transaction carries the cash balance right after it, ending at the cash balance', () => {
  let book = { ...emptyBook(), settings: { ...emptyBook().settings, openingBalance: 1000 } };

  // Each save is a new revision, so on one day the later save lists first, as in the app.
  for (const [id, amount, date, kind] of [['rent', 600, '2026-01-02'], ['pay', 2000, '2026-01-05', 'income'], ['lunch', 50, '2026-01-05'], ['future', 300, '2026-01-20']]) {
    book = { ...add(book, id, amount, date, kind), revision: book.revision + 1 };
  }

  const view = deriveBook(book, today);

  assert.deepEqual(view.history.map(item => [item.id, view.balances.get(item.id)]), [['lunch', 2350n], ['pay', 2400n], ['rent', 400n]]);
  assert.equal(view.balances.get(view.history[0].id), view.cash);
  assert.equal(view.balances.has('future'), false);
});
