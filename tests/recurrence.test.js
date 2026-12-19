import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { addDays, isDate, localToday } from '../src/js/domain/dates.js';
import { changeFromOccurrence, changeRecordAndSchedule, deriveBook, repeatTransaction, saveTransaction, settleTransaction, skipTransaction } from '../src/js/domain/book.js';
import { emptyBook } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findTransaction, occurrenceDates, scheduledTransactions } from '../src/js/domain/recurrence.js';

const details = { id: 'rent', kind: 'expense', amount: 100, description: 'Rent', category: 'Housing', anchor: '2024-01-31', frequency: 'monthly' };

function change(book, input, date) {
  const expectedVersion = book.schedules.find(series => series.id === input.id)?.version ?? null;

  return { ...changeSchedule(book, { ...input, expectedVersion }, date), revision: book.revision + 1 };
}

test('calendar arithmetic preserves the 31st and handles leap years and local dates', () => {
  const book = change(emptyBook(), details, '2024-01-10');

  assert.deepEqual(scheduledTransactions(book, '2024-04-30').map(transaction => transaction.date), [
    '2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31'
  ]);

  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('0001-01-01'), true);
  assert.equal(addDays('2026-03-07', 3), '2026-03-10');
  assert.equal(localToday(new Date(2026, 2, 9, 23, 59)), '2026-03-09');
});

test('weekly catches up after time away and retains stable edited and skipped identities', () => {
  let book = change(emptyBook(), { ...details, anchor: '2026-01-01', frequency: 'weekly' }, '2026-01-01');
  const today = '2026-01-20';
  const first = findTransaction(book, 'r:rent:2026-01-01');
  const second = findTransaction(book, 'r:rent:2026-01-08');

  book = { ...saveTransaction(book, { ...first, expectedVersion: first.version, date: '2026-01-02', amount: 120 }, today), revision: 2 };
  book = { ...skipTransaction(book, { id: second.id, expectedVersion: second.version }), revision: 3 };
  const pending = deriveBook(book, today).pending;

  assert.equal(pending[0].id, first.id);
  assert.equal(pending[0].date, '2026-01-02');
  assert.equal(pending[0].amount, 120);
  assert.equal(pending[1].date, '2026-01-15');
  assert.equal(pending.some(transaction => transaction.id === second.id), false);
  assert.equal(skipTransaction(book, { id: second.id, expectedVersion: second.version }), book);
  assert.equal(new Set(pending.map(transaction => transaction.id)).size, pending.length);
});

test('schedule edits preserve paid history and overdue bills, and pause/resume preserves cadence', () => {
  let book = change(emptyBook(), details, '2024-01-10');
  const paidId = 'r:rent:2024-01-31';
  const next = findTransaction(book, paidId);

  book = { ...settleTransaction(book, { id: paidId, expectedVersion: next.version, amount: 90, date: '2024-01-31' }, '2024-01-31'), revision: 2 };
  book = change(book, { ...details, amount: 130 }, '2024-03-15');
  assert.equal(findTransaction(book, paidId).amount, 90);
  assert.equal(findTransaction(book, 'r:rent:2024-02-29').amount, 100);
  assert.equal(findTransaction(book, 'r:rent:2024-03-31').amount, 130);
  book = change(book, { ...details, paused: true, amount: 130 }, '2024-03-20');
  book = change(book, { ...details, amount: 130 }, '2024-05-10');
  assert.equal(findTransaction(book, 'r:rent:2024-04-30'), null);
  assert.equal(findTransaction(book, 'r:rent:2024-05-31').amount, 130);
  assert.equal(findTransaction(book, 'r:rent:2024-02-30'), null);
});

test('far-future schedules still expose their next occurrence', () => {
  const book = change(emptyBook(), { ...details, anchor: '2028-01-31' }, '2026-01-01');

  assert.deepEqual(deriveBook(book, '2026-01-01').pending.map(transaction => transaction.date), ['2028-01-31']);
  assert.equal(deriveBook(book, '2026-01-01').cash, 0n);
});

test('skipping a far-future occurrence exposes the next one', () => {
  const today = '2026-01-01';
  const book = change(emptyBook(), { ...details, anchor: '2028-01-31' }, today);
  const first = findTransaction(book, 'r:rent:2028-01-31');
  const afterSkip = skipTransaction(book, { id: first.id, expectedVersion: first.version });

  assert.deepEqual(deriveBook(afterSkip, today).pending.map(transaction => transaction.date), ['2028-02-29']);
});

test('an installment reserves through its inclusive end date and a subscription keeps repeating', () => {
  const today = '2024-01-10';
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-03-31' };
  let book = change(emptyBook(), installment, today);

  book = change(book, { ...details, id: 'membership', category: 'Subscriptions' }, today);

  assert.deepEqual(scheduledTransactions(book, '2024-04-30')
    .filter(transaction => transaction.seriesId === installment.id).map(transaction => transaction.date),
  ['2024-01-31', '2024-02-29', '2024-03-31']);

  assert.deepEqual(findTransaction(book, 'r:rent:2024-03-31').tags, ['EMI']);
  assert.equal(findTransaction(book, 'r:rent:2024-04-30'), null);
  assert.deepEqual(findTransaction(book, 'r:membership:2024-04-30').tags, ['Subscriptions']);
  assert.equal(deriveBook(book, '2024-04-15').reserved, 700n);
  assert.throws(() => change(book, { ...installment, endsOn: '2024-01-01' }, today), /on or after the first date/);
});

test('shortening an installment preserves a posted payment and keeps older unpaid dates', () => {
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-05-31' };
  let book = change(emptyBook(), installment, '2024-01-10');
  const first = findTransaction(book, 'r:rent:2024-01-31');

  book = { ...settleTransaction(book, {
    id: first.id, expectedVersion: first.version, amount: 90, date: '2024-01-31'
  }, '2024-01-31'), revision: 2 };

  book = change(book, { ...installment, endsOn: '2024-03-31' }, '2024-03-12');
  assert.equal(findTransaction(book, first.id).status, 'posted');
  assert.equal(findTransaction(book, 'r:rent:2024-02-29').status, 'pending');
  assert.equal(findTransaction(book, 'r:rent:2024-03-31').status, 'pending');
  assert.equal(findTransaction(book, 'r:rent:2024-04-30'), null);
});

test('a new schedule with a past first date starts generating today and keeps its day of the month', () => {
  const book = change(emptyBook(), { ...details, anchor: '2024-01-31' }, '2026-03-10');
  const view = deriveBook(book, '2026-03-10');

  assert.deepEqual(view.pending.map(transaction => transaction.date).slice(0, 2), ['2026-03-31', '2026-04-30']);
  assert.equal(view.reserved, 100n);
  assert.equal(findTransaction(book, 'r:rent:2026-02-28'), null);
});

test('an every-2-weeks schedule matches a biweekly paycheck', () => {
  const paycheck = { ...details, id: 'pay', kind: 'income', category: '', anchor: '2026-01-02', frequency: 'biweekly' };
  let book = change(emptyBook(), paycheck, '2026-01-01');

  assert.deepEqual(scheduledTransactions(book, '2026-02-13').map(transaction => transaction.date), ['2026-01-02', '2026-01-16', '2026-01-30', '2026-02-13', '2026-02-27']);
  assert.equal(findTransaction(book, 'r:pay:2026-01-09'), null);
  assert.equal(findTransaction(book, 'r:pay:2026-01-16').kind, 'income');
  book = change(book, { ...paycheck, amount: 200 }, '2026-01-20');

  assert.deepEqual(deriveBook(book, '2026-01-20').pending.map(transaction => [transaction.date, transaction.amount]).slice(0, 3),
    [['2026-01-02', 100], ['2026-01-16', 100], ['2026-01-30', 200]]);

  assert.equal(parseBackup(exportBackup(book)).schedules[0].frequency, 'biweekly');
});

test('a new schedule can record its first date as paid, once, without a pending copy', () => {
  const base = { id: 'rent', expectedVersion: null, kind: 'expense', amount: 1500, description: 'Rent', category: 'Housing', frequency: 'monthly', tags: ['Home'] };
  const past = changeSchedule(emptyBook(), { ...base, anchor: '2026-04-01', recordFirst: true }, '2026-04-10');
  const [first] = past.transactions;

  assert.deepEqual([first.id, first.status, first.settledOn, first.seriesId, first.tags], ['r:rent:2026-04-01', 'posted', '2026-04-01', 'rent', ['Housing', 'Home']]);
  assert.equal(deriveBook(past, '2026-04-10').cash, -1500n);
  assert.equal(findTransaction(past, 'r:rent:2026-05-01').status, 'pending');

  const today = changeSchedule(emptyBook(), { ...base, anchor: '2026-04-10', recordFirst: true }, '2026-04-10');

  assert.equal(scheduledTransactions(today, '2026-04-30').filter(transaction => transaction.occurrenceOn === '2026-04-10').length, 1);
  assert.equal(findTransaction(today, 'r:rent:2026-04-10').status, 'posted');

  const edited = changeSchedule(past, { ...base, amount: 1600, anchor: '2026-04-01', recordFirst: true, expectedVersion: past.schedules[0].version }, '2026-04-12');

  assert.equal(edited.transactions.length, 1);
  assert.throws(() => changeSchedule(emptyBook(), { ...base, anchor: '2026-05-01', recordFirst: true }, '2026-04-10'), /on or before today/);
  assert.equal(deleteSchedule(past, { id: 'rent', expectedVersion: past.schedules[0].version }).transactions[0].status, 'posted');
});

test('a one-time transaction becomes a schedule in one change, recording its first date when asked', () => {
  const today = '2026-12-04';
  const paid = saveTransaction(emptyBook(), { id: 'gas', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], date: '2026-12-01' }, today);
  const transaction = paid.transactions[0];
  const schedule = { id: 'gas-monthly', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], anchor: '2026-12-01', frequency: 'monthly', endsOn: null };

  const recorded = repeatTransaction(paid, { id: 'gas', expectedVersion: transaction.version }, { ...schedule, recordFirst: true }, today);

  assert.equal(recorded.transactions.some(item => item.id === 'gas'), false);
  assert.deepEqual(recorded.transactions.map(item => [item.date, item.status, item.seriesId]), [['2026-12-01', 'posted', 'gas-monthly']]);
  assert.equal(deriveBook(recorded, today).cash, deriveBook(paid, today).cash);

  const unpaid = repeatTransaction(paid, { id: 'gas', expectedVersion: transaction.version }, { ...schedule, anchor: '2026-12-20' }, today);

  assert.deepEqual(unpaid.transactions, []);
  assert.equal(scheduledTransactions(unpaid, today)[0].date, '2026-12-20');
  assert.throws(() => repeatTransaction(paid, { id: 'gone', expectedVersion: 1 }, schedule, today), /deleted in another tab/);
  assert.throws(() => repeatTransaction(paid, { id: 'gas', expectedVersion: transaction.version + 1 }, schedule, today));
});

test('autopay occurrences read as paid from their date, and turning it off keeps earlier dates paid', () => {
  const netflix = { id: 'tv', kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Subscriptions'], anchor: '2026-10-06', frequency: 'monthly', autopay: true };
  let book = change(emptyBook(), netflix, '2026-10-01');

  assert.equal(findTransaction(book, 'r:tv:2026-11-06', '2026-12-05').status, 'posted');
  assert.equal(findTransaction(book, 'r:tv:2026-11-06', '2026-12-05').settledOn, '2026-11-06');
  assert.equal(findTransaction(book, 'r:tv:2026-12-06', '2026-12-05').status, 'pending');
  // Without today (the old behavior) nothing is paid automatically.
  assert.equal(findTransaction(book, 'r:tv:2026-11-06').status, 'pending');

  const view = deriveBook(book, '2026-12-05');

  assert.deepEqual(view.history.map(transaction => transaction.date), ['2026-11-06', '2026-10-06']);
  assert.equal(view.pending[0].date, '2026-12-06');
  // Settling a paid autopay occurrence again changes nothing.
  assert.equal(settleTransaction(book, { id: 'r:tv:2026-11-06', expectedVersion: 1, amount: 1549, date: '2026-12-05' }, '2026-12-05'), book);

  book = change(book, { ...netflix, autopay: false }, '2026-12-05');
  assert.equal(findTransaction(book, 'r:tv:2026-11-06', '2027-01-10').status, 'posted');
  assert.equal(findTransaction(book, 'r:tv:2027-01-06', '2027-01-10').status, 'pending');
  assert.equal(Object.hasOwn(book.schedules[0], 'autopay'), false);
});

test('deleting an autopay schedule keeps the dates it already paid, even ones never stored', () => {
  const solar = { id: 'solar', kind: 'expense', amount: 65000, description: 'Solar', tags: ['EMI'], anchor: '2026-10-08', frequency: 'monthly', autopay: true };
  let book = change(emptyBook(), solar, '2026-10-01');

  // October was settled by hand, so it is stored; November and December read as paid without being stored.
  book = { ...settleTransaction(book, { id: 'r:solar:2026-10-08', expectedVersion: 1, amount: 65000, date: '2026-10-08' }, '2026-10-08'), revision: 2 };
  // Turning autopay off then on again splits the schedule into periods; both keep their paid dates.
  book = change(book, { ...solar, autopay: false }, '2026-11-20');
  book = change(book, { ...solar, autopay: true }, '2026-11-25');
  const before = deriveBook(book, '2026-12-19');

  assert.deepEqual(before.history.map(transaction => transaction.date), ['2026-12-08', '2026-11-08', '2026-10-08']);

  const deleted = { ...deleteSchedule(book, { id: 'solar', expectedVersion: book.schedules[0].version }, '2026-12-19'), revision: book.revision + 1 };
  const after = deriveBook(deleted, '2026-12-19');

  assert.deepEqual(deleted.schedules, []);
  assert.deepEqual(after.history.map(transaction => [transaction.id, transaction.seriesId, transaction.settledOn, transaction.amount]), [
    ['solar-2026-12-08', null, '2026-12-08', 65000], ['solar-2026-11-08', null, '2026-11-08', 65000], ['solar-2026-10-08', null, '2026-10-08', 65000]
  ]);
  assert.equal(after.cash, before.cash);
  assert.deepEqual(after.pending, []);
  assert.doesNotThrow(() => parseBackup(exportBackup(deleted)));
});

test('a paid date can change with its schedule from today, and a paused schedule can start again from one of its dates', () => {
  const pay = { id: 'pay', kind: 'income', amount: 480000, description: 'Salary', tags: ['Salary'], anchor: '2026-12-03', frequency: 'monthly' };
  let book = change(emptyBook(), pay, '2026-12-01');
  const today = '2026-12-19';
  const dec = findTransaction(book, 'r:pay:2026-12-03', today);

  book = { ...settleTransaction(book, { id: dec.id, expectedVersion: dec.version, amount: 482246, date: '2026-12-03' }, today), revision: book.revision + 1 };
  const paid = findTransaction(book, dec.id, today);
  const base = { id: paid.id, expectedVersion: paid.version, scheduleVersion: book.schedules[0].version, kind: 'income', amount: 490000,
    description: 'Salary', tags: ['Salary'], date: '2026-12-03', frequency: 'monthly', endsOn: null, autopay: false, paused: false };
  const raised = { ...changeRecordAndSchedule(book, base, today), revision: book.revision + 1 };
  const view = deriveBook(raised, today);

  // The payment takes the new amount; January on comes at it too, and the schedule still lands on the 3rd.
  assert.deepEqual(view.history.map(transaction => [transaction.id, transaction.amount]), [['r:pay:2026-12-03', 490000]]);
  assert.deepEqual(view.pending.slice(0, 2).map(transaction => [transaction.date, transaction.amount]), [['2027-01-03', 490000], ['2027-02-03', 490000]]);

  // Every 2 weeks from the paid date: the next dates count from Dec 3.
  const biweekly = changeRecordAndSchedule(book, { ...base, frequency: 'biweekly' }, today);

  assert.deepEqual(deriveBook({ ...biweekly, revision: 9 }, today).pending.slice(0, 2).map(transaction => transaction.date), ['2026-12-31', '2027-01-14']);

  // Paused, then started again from the paid date's sheet.
  const paused = { ...changeRecordAndSchedule(book, { ...base, paused: true }, today), revision: book.revision + 1 };

  assert.deepEqual(deriveBook(paused, today).pending, []);
  const again = findTransaction(paused, dec.id, today);
  const resumed = changeRecordAndSchedule(paused, { ...base, expectedVersion: again.version, scheduleVersion: paused.schedules[0].version, paused: false }, today);

  assert.equal(resumed.schedules[0].paused, false);
  assert.equal(deriveBook({ ...resumed, revision: 9 }, today).pending[0].date, '2027-01-03');
  assert.throws(() => changeRecordAndSchedule(book, { ...base, kind: 'expense' }, today), /type of an existing transaction/);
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

test('deleting a schedule leaves unrelated one-time transactions and other schedules alone', () => {
  const today = '2026-01-10';
  let book = saveTransaction(emptyBook(), { id: 'lunch', expectedVersion: null, kind: 'expense', amount: 100, date: '2026-01-20', description: '', category: '' }, today);

  book = change(book, { ...details, id: 'rent', anchor: '2026-01-15' }, today);
  book = change(book, { ...details, id: 'gym', anchor: '2026-01-16' }, today);

  const transactions = scheduledTransactions(book, '2026-03-01', today);
  const rent = book.schedules.find(schedule => schedule.id === 'rent');
  const result = deleteSchedule({ ...book, transactions }, { id: 'rent', expectedVersion: rent.version });

  assert.ok(result.transactions.some(transaction => transaction.id === 'lunch'));
  assert.ok(result.transactions.some(transaction => transaction.seriesId === 'gym'));
  assert.ok(!result.transactions.some(transaction => transaction.seriesId === 'rent'));
  assert.deepEqual(result.schedules.map(schedule => schedule.id), ['gym']);
  assert.equal(deleteSchedule(result, { id: 'rent', expectedVersion: rent.version }), result);
  assert.throws(() => deleteSchedule(book, { id: 'gym', expectedVersion: 99 }), /changed in another tab/);
});

const dates = (book, through, id) => scheduledTransactions(book, through).filter(transaction => transaction.seriesId === id).map(transaction => transaction.date);

test('a weekly schedule runs straight through New Year and keeps its weekday', () => {
  const book = change(emptyBook(), { ...details, id: 'bin', anchor: '2026-12-18', frequency: 'weekly' }, '2026-12-18');

  assert.deepEqual(dates(book, '2027-01-15', 'bin').slice(0, 5), ['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15']);
  assert.equal(findTransaction(book, 'r:bin:2027-01-01').status, 'pending');
  assert.equal(findTransaction(book, 'r:bin:2026-12-31'), null);
});

test('an every-2-weeks schedule keeps its rhythm across both daylight-saving changes', () => {
  const spring = change(emptyBook(), { ...details, id: 'pay', anchor: '2026-03-01', frequency: 'biweekly' }, '2026-03-01');
  const autumn = change(emptyBook(), { ...details, id: 'pay', anchor: '2026-10-25', frequency: 'biweekly' }, '2026-10-25');

  assert.deepEqual(dates(spring, '2026-04-12', 'pay').slice(0, 4), ['2026-03-01', '2026-03-15', '2026-03-29', '2026-04-12']);
  assert.deepEqual(dates(autumn, '2026-11-22', 'pay').slice(0, 3), ['2026-10-25', '2026-11-08', '2026-11-22']);
  assert.equal(findTransaction(autumn, 'r:pay:2026-11-01'), null);
});

test('a bill on the 31st, 30th or 29th lands on the last day of short months for a whole year and never drifts', () => {
  const walk = (anchor, id) => dates(change(emptyBook(), { ...details, id, anchor }, anchor), '2027-01-31', id).slice(0, 13).map(date => date.slice(5));

  assert.deepEqual(walk('2026-01-31', 'a'), ['01-31', '02-28', '03-31', '04-30', '05-31', '06-30', '07-31', '08-31', '09-30', '10-31', '11-30', '12-31', '01-31']);
  assert.deepEqual(walk('2026-01-30', 'b'), ['01-30', '02-28', '03-30', '04-30', '05-30', '06-30', '07-30', '08-30', '09-30', '10-30', '11-30', '12-30', '01-30']);
  assert.deepEqual(walk('2026-01-29', 'c'), ['01-29', '02-28', '03-29', '04-29', '05-29', '06-29', '07-29', '08-29', '09-29', '10-29', '11-29', '12-29', '01-29']);
});

test('a bill on the 29th pays on February 29 in a leap year and on the 28th otherwise', () => {
  const book = change(emptyBook(), { ...details, id: 'ins', anchor: '2027-01-29' }, '2027-01-29');
  const feb = dates(book, '2028-03-31', 'ins').filter(date => date.slice(5, 7) === '02');

  assert.deepEqual(feb, ['2027-02-28', '2028-02-29']);
});

test('an end date on an occurrence includes it, and the day before leaves it out', () => {
  const rent = { ...details, id: 'emi', anchor: '2026-01-15' };
  const on = change(emptyBook(), { ...rent, endsOn: '2026-03-15' }, '2026-01-01');
  const before = change(emptyBook(), { ...rent, endsOn: '2026-03-14' }, '2026-01-01');

  assert.deepEqual(dates(on, '2026-12-31', 'emi'), ['2026-01-15', '2026-02-15', '2026-03-15']);
  assert.deepEqual(dates(before, '2026-12-31', 'emi'), ['2026-01-15', '2026-02-15']);
  assert.equal(findTransaction(on, 'r:emi:2026-04-15'), null);
});

test('paying a bill early, on its day or late each leave the next date untouched', () => {
  const bill = { ...details, id: 'phone', amount: 4000, anchor: '2026-01-10' };
  const book = change(emptyBook(), bill, '2026-01-01');
  const pay = (id, date, today) => {
    const transaction = findTransaction(book, id, today);

    return { ...settleTransaction(book, { id, expectedVersion: transaction.version, amount: 4000, date }, today), revision: 1 };
  };

  for (const [paid, today] of [['2026-01-05', '2026-01-05'], ['2026-01-10', '2026-01-10'], ['2026-01-14', '2026-01-14']]) {
    const next = pay('r:phone:2026-01-10', paid, today);
    const view = deriveBook(next, today);
    const transaction = findTransaction(next, 'r:phone:2026-01-10');

    assert.deepEqual([transaction.status, transaction.date, transaction.settledOn], ['posted', '2026-01-10', paid], paid);
    assert.equal(view.cash, -4000n, paid);
    assert.equal(view.pending[0].date, '2026-02-10', paid);
    assert.equal(view.pending.filter(item => item.date === '2026-01-10').length, 0, paid);
  }
});

test('an unpaid bill stays overdue and reserved until it is paid late, then the next date takes over', () => {
  const book = change(emptyBook(), { ...details, id: 'phone', amount: 4000, anchor: '2026-01-10' }, '2026-01-01');
  const open = deriveBook(book, '2026-01-25');

  assert.deepEqual(open.pending.map(transaction => transaction.date).slice(0, 2), ['2026-01-10', '2026-02-10']);
  // Only the overdue January date falls in this month; February's is not held yet.
  assert.equal(open.reserved, 4000n);
  assert.equal(open.available, -4000n);

  const transaction = findTransaction(book, 'r:phone:2026-01-10');
  const late = { ...settleTransaction(book, { id: transaction.id, expectedVersion: transaction.version, amount: 4000, date: '2026-01-25' }, '2026-01-25'), revision: 1 };
  const after = deriveBook(late, '2026-01-25');

  assert.equal(after.pending[0].date, '2026-02-10');
  assert.equal(after.cash, -4000n);
  assert.equal(after.reserved, 0n);
  assert.equal(after.history[0].settledOn, '2026-01-25');
});

test('a bill paid before an edit to its schedule amount keeps its price and later dates take the new one', () => {
  let book = change(emptyBook(), { ...details, id: 'net', amount: 1000, anchor: '2026-01-05' }, '2026-01-01');
  const first = findTransaction(book, 'r:net:2026-01-05');

  book = { ...settleTransaction(book, { id: first.id, expectedVersion: first.version, amount: 1000, date: '2026-01-05' }, '2026-01-05'), revision: 2 };
  book = change(book, { ...details, id: 'net', amount: 1200, anchor: '2026-01-05' }, '2026-02-01');

  assert.equal(findTransaction(book, 'r:net:2026-01-05').amount, 1000);
  assert.equal(findTransaction(book, 'r:net:2026-02-05').amount, 1200);
  assert.equal(findTransaction(book, 'r:net:2026-03-05').amount, 1200);
  assert.equal(deriveBook(book, '2026-02-01').cash, -1000n);
});

test('raising an autopay amount leaves the payments already made at the old amount', () => {
  const sub = { ...details, id: 'sub', amount: 1000, anchor: '2026-01-05', autopay: true };
  let book = change(emptyBook(), sub, '2026-01-01');

  book = change(book, { ...sub, amount: 1500 }, '2026-03-10');
  const view = deriveBook(book, '2026-04-10');

  assert.deepEqual(view.history.map(transaction => [transaction.date, transaction.amount]), [['2026-04-05', 1500], ['2026-03-05', 1000], ['2026-02-05', 1000], ['2026-01-05', 1000]]);
  assert.equal(view.cash, -4500n);
});

test('editing a schedule on the day one of its dates falls applies the new amount to that date', () => {
  let book = change(emptyBook(), { ...details, id: 'gym', amount: 3000, anchor: '2026-01-15' }, '2026-01-01');

  book = change(book, { ...details, id: 'gym', amount: 3500, anchor: '2026-01-15' }, '2026-01-15');

  assert.equal(findTransaction(book, 'r:gym:2026-01-15').amount, 3500);
  assert.equal(findTransaction(book, 'r:gym:2026-02-15').amount, 3500);
});

test('skipping one date leaves the dates around it alone and the skipped one can no longer be edited or paid', () => {
  let book = change(emptyBook(), { ...details, id: 'gym', anchor: '2026-01-15', frequency: 'monthly' }, '2026-01-01');
  const feb = findTransaction(book, 'r:gym:2026-02-15');

  book = { ...skipTransaction(book, { id: feb.id, expectedVersion: feb.version }), revision: 1 };

  assert.deepEqual(deriveBook(book, '2026-01-20').pending.map(transaction => transaction.date).slice(0, 3), ['2026-01-15', '2026-03-15', '2026-04-15']);
  assert.equal(findTransaction(book, feb.id).status, 'skipped');
  assert.equal(findTransaction(book, 'r:gym:2026-03-15').status, 'pending');

  const { version } = findTransaction(book, feb.id);

  assert.throws(() => saveTransaction(book, { ...feb, expectedVersion: version, date: '2026-02-16' }, '2026-01-20'), /has been skipped/);
  assert.throws(() => settleTransaction(book, { id: feb.id, expectedVersion: version, amount: 100, date: '2026-01-20' }, '2026-01-20'), /no longer available/);
});

test('a paid bill cannot be skipped, and a one-time bill cannot be skipped at all', () => {
  let book = change(emptyBook(), { ...details, id: 'gym', anchor: '2026-01-15' }, '2026-01-01');
  const jan = findTransaction(book, 'r:gym:2026-01-15');

  book = { ...settleTransaction(book, { id: jan.id, expectedVersion: jan.version, amount: 100, date: '2026-01-15' }, '2026-01-15'), revision: 1 };
  assert.throws(() => skipTransaction(book, { id: jan.id, expectedVersion: findTransaction(book, jan.id).version }), /Only an unpaid/);

  const once = saveTransaction(book, { id: 'once', expectedVersion: null, kind: 'expense', amount: 100, date: '2026-02-01', description: '', tags: [] }, '2026-01-15');

  assert.throws(() => skipTransaction(once, { id: 'once', expectedVersion: once.transactions.find(transaction => transaction.id === 'once').version }), /Only an unpaid/);
});

test('deleting a schedule on a day after payments keeps those payments in history and stops new dates', () => {
  let book = change(emptyBook(), { ...details, id: 'gym', amount: 2500, anchor: '2026-01-15' }, '2026-01-01');
  const jan = findTransaction(book, 'r:gym:2026-01-15');

  book = { ...settleTransaction(book, { id: jan.id, expectedVersion: jan.version, amount: 2500, date: '2026-01-15' }, '2026-01-20'), revision: 1 };
  book = { ...deleteSchedule(book, { id: 'gym', expectedVersion: book.schedules[0].version }), revision: 2 };
  const view = deriveBook(book, '2026-03-01');

  assert.deepEqual(view.history.map(transaction => [transaction.id, transaction.seriesId, transaction.amount]), [['gym-2026-01-15', null, 2500]]);
  assert.deepEqual(view.pending, []);
  assert.equal(view.cash, -2500n);
});

test('a change from one upcoming date applies to it and every later date, and leaves earlier dates alone', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const book = change(emptyBook(), gym, '2026-11-20');
  const today = '2026-12-07';
  const jan = findTransaction(book, 'r:gym:2027-01-01', today);
  const edit = { id: jan.id, expectedVersion: jan.version, scheduleVersion: book.schedules[0].version, kind: 'expense', amount: 6500, description: 'Gym plus', tags: ['Health'], date: jan.date };
  const changed = { ...changeFromOccurrence(book, edit, today), revision: book.revision + 1 };
  const amounts = deriveBook(changed, today).pending.filter(transaction => transaction.seriesId === 'gym').slice(0, 3).map(transaction => [transaction.date, transaction.amount, transaction.description]);

  assert.deepEqual(amounts, [['2026-12-01', 5000, 'Gym'], ['2027-01-01', 6500, 'Gym plus'], ['2027-02-01', 6500, 'Gym plus']]);
  assert.equal(changed.transactions.length, 0);
  assert.deepEqual(changed.schedules[0].tags, ['Health']);
  assert.equal(changed.schedules[0].anchor, '2026-12-01');
  assert.throws(() => changeFromOccurrence(changed, edit, today), /another tab/);
});

test('a change from an overdue or moved date saves that date too and changes the schedule from today', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const book = change(emptyBook(), gym, '2026-11-20');
  const today = '2026-12-07';
  const late = findTransaction(book, 'r:gym:2026-12-01', today);
  const base = { id: late.id, expectedVersion: late.version, scheduleVersion: book.schedules[0].version, kind: 'expense', amount: 7000, description: 'Gym', tags: [] };
  const overdue = { ...changeFromOccurrence(book, { ...base, date: late.date }, today), revision: book.revision + 1 };
  const view = deriveBook(overdue, today).pending.filter(transaction => transaction.seriesId === 'gym').slice(0, 2);

  assert.deepEqual(view.map(transaction => [transaction.date, transaction.amount]), [['2026-12-01', 7000], ['2027-01-01', 7000]]);
  assert.equal(overdue.schedules[0].periods.at(-1).from, today);

  // A new date moves this and every later date, like a calendar series; the old date goes.
  const jan = findTransaction(book, 'r:gym:2027-01-01', today);
  const moved = { ...changeFromOccurrence(book, { ...base, id: jan.id, expectedVersion: jan.version, date: '2027-01-05' }, today), revision: book.revision + 1 };
  const dates = deriveBook(moved, today).pending.filter(transaction => transaction.seriesId === 'gym').slice(0, 4).map(transaction => [transaction.date, transaction.amount]);

  assert.deepEqual(dates, [['2026-12-01', 5000], ['2027-01-05', 7000], ['2027-02-05', 7000], ['2027-03-05', 7000]]);
  assert.deepEqual(moved.transactions, []);
  assert.equal(moved.schedules[0].anchor, '2027-01-05');

  // An overdue date moved to today or later goes from Overdue, and the series follows the new day.
  const shifted = { ...changeFromOccurrence(book, { ...base, date: '2026-12-10' }, today), revision: book.revision + 1 };
  const after = deriveBook(shifted, today).pending.filter(transaction => transaction.seriesId === 'gym').slice(0, 2).map(transaction => [transaction.date, transaction.status]);

  assert.deepEqual(after, [['2026-12-10', 'pending'], ['2027-01-10', 'pending']]);
  assert.deepEqual(shifted.transactions.map(transaction => [transaction.id, transaction.status]), [['r:gym:2026-12-01', 'skipped']]);
  assert.throws(() => changeFromOccurrence(book, { ...base, date: '2026-12-05' }, today), /today or a later date/);
});

test('this and later dates can take a new repeat, end date and autopay, or pause, from one date', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const book = change(emptyBook(), gym, '2026-11-20');
  const today = '2026-12-07';
  const jan = findTransaction(book, 'r:gym:2027-01-01', today);
  const base = { id: jan.id, expectedVersion: jan.version, scheduleVersion: book.schedules[0].version, kind: 'expense', amount: 5000, description: 'Gym', tags: [], date: jan.date };
  const pending = changed => deriveBook({ ...changed, revision: book.revision + 1 }, today).pending.filter(transaction => transaction.seriesId === 'gym').map(transaction => transaction.date);

  // Every 2 weeks from Jan 1; December stays monthly.
  const biweekly = changeFromOccurrence(book, { ...base, frequency: 'biweekly' }, today);

  assert.deepEqual(pending(biweekly).slice(0, 4), ['2026-12-01', '2027-01-01', '2027-01-15', '2027-01-29']);

  // Ends in March, paid automatically.
  const ending = changeFromOccurrence(book, { ...base, endsOn: '2027-03-01', autopay: true }, today);

  assert.deepEqual(pending(ending), ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01']);
  assert.equal(ending.schedules[0].autopay, true);
  assert.equal(ending.schedules[0].anchor, '2026-12-01');

  // Paused from January: December is still due, January and later are gone.
  const paused = changeFromOccurrence(book, { ...base, paused: true }, today);

  assert.deepEqual(pending(paused), ['2026-12-01']);
  assert.equal(paused.schedules[0].paused, true);
  assert.throws(() => changeFromOccurrence(book, { ...base, paused: true, date: '2027-01-09' }, today), /not both/);
});

test('a change from one date is refused for a paused schedule and for a date already paid', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const book = change(emptyBook(), gym, '2026-11-20');
  const today = '2026-12-07';
  const dec = findTransaction(book, 'r:gym:2026-12-01', today);
  const edit = { id: dec.id, expectedVersion: dec.version, kind: 'expense', amount: 1, description: '', tags: [], date: dec.date };
  const paused = change(book, { ...gym, paused: true }, today);
  const paid = { ...settleTransaction(book, { id: dec.id, expectedVersion: dec.version, amount: 5000, date: today }, today), revision: book.revision + 1 };

  assert.throws(() => changeFromOccurrence(paused, { ...edit, scheduleVersion: paused.schedules[0].version }, today), /running schedule/);
  assert.throws(() => changeFromOccurrence(paid, { ...edit, expectedVersion: dec.version, scheduleVersion: paid.schedules[0].version }, today), /another tab|no longer unpaid/);
  assert.throws(() => changeSchedule(book, { ...gym, expectedVersion: book.schedules[0].version, from: '2026-12-06' }, today), /today at the earliest/);
});

test('a change from a date already edited on its own saves that date too, and keeps the type and a running schedule', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const book = change(emptyBook(), gym, '2026-11-20');
  const today = '2026-12-07';
  const jan = findTransaction(book, 'r:gym:2027-01-01', today);
  // January was changed on its own before, to 55.00.
  const edited = { ...saveTransaction(book, { id: jan.id, expectedVersion: jan.version, kind: 'expense', amount: 5500, description: 'Gym', tags: [], date: jan.date }, today), revision: book.revision + 1 };
  const stored = edited.transactions.find(transaction => transaction.id === jan.id);
  const input = { id: jan.id, expectedVersion: stored.version, scheduleVersion: edited.schedules[0].version, kind: 'expense', amount: 6000, description: 'Gym', tags: [], date: jan.date };
  const changed = { ...changeFromOccurrence(edited, input, today), revision: edited.revision + 1 };
  const dates = deriveBook(changed, today).pending.filter(transaction => transaction.seriesId === 'gym').slice(0, 3).map(transaction => [transaction.date, transaction.amount]);

  assert.deepEqual(dates, [['2026-12-01', 5000], ['2027-01-01', 6000], ['2027-02-01', 6000]]);
  assert.throws(() => changeFromOccurrence(edited, { ...input, kind: 'income' }, today), /type of an existing transaction/);

  // Ended on Dec 1: that date is still unpaid, but the schedule no longer runs, so only this date can change.
  const ended = change(book, { ...gym, endsOn: '2026-12-01' }, today);
  const dec = findTransaction(ended, 'r:gym:2026-12-01', today);

  assert.equal(dec.status, 'pending');
  assert.throws(() => changeFromOccurrence(ended, { ...input, id: dec.id, expectedVersion: dec.version, scheduleVersion: ended.schedules[0].version, date: dec.date }, today), /running schedule/);
});

test('a custom repeat lands every N days from its first date and survives a backup', () => {
  const pay = { id: 'pay', kind: 'income', amount: 240000, description: 'Pay', tags: [], anchor: '2026-01-06', frequency: 'days', every: 15 };
  const book = change(emptyBook(), pay, '2026-01-01');

  assert.equal(book.schedules[0].every, 15);
  assert.deepEqual(scheduledTransactions(book, '2026-03-01').filter(transaction => transaction.date <= '2026-03-01').map(transaction => transaction.date), [
    '2026-01-06', '2026-01-21', '2026-02-05', '2026-02-20'
  ]);
  assert.equal(findTransaction(book, 'r:pay:2026-02-20').amount, 240000);
  assert.equal(findTransaction(book, 'r:pay:2026-02-21'), null);

  // Changing the count from today keeps the dates already passed.
  const weekly = change(book, { ...pay, every: 7 }, '2026-02-06');

  assert.deepEqual(scheduledTransactions(weekly, '2026-02-21').filter(transaction => transaction.date <= '2026-02-21').map(transaction => transaction.date), [
    '2026-01-06', '2026-01-21', '2026-02-05', '2026-02-10', '2026-02-17'
  ]);

  const restored = parseBackup(exportBackup(book));

  assert.equal(restored.schedules[0].every, 15);
  assert.equal(restored.schedules[0].periods[0].every, 15);
});

test('a custom repeat needs a whole number of days from 1 to 365, and other repeats store none', () => {
  const base = { id: 'x', kind: 'expense', amount: 100, description: '', tags: [], anchor: '2026-01-01', frequency: 'days' };

  for (const every of [undefined, 0, 1.5, 366, '15']) {
    assert.throws(() => change(emptyBook(), { ...base, every }, '2026-01-01'), /from 1 to 365/);
  }

  assert.equal(change(emptyBook(), { ...base, every: 1 }, '2026-01-01').schedules[0].every, 1);
  assert.equal(Object.hasOwn(change(emptyBook(), { ...base, frequency: 'monthly', every: 15 }, '2026-01-01').schedules[0], 'every'), false);
});

test('every 3 months and yearly keep the day of the month, clamping the 31st and the 29th of February', () => {
  const card = { id: 'card', kind: 'expense', amount: 9900, description: 'Annual fee', tags: [], anchor: '2026-01-31', frequency: 'months', every: 3 };
  const quarterly = change(emptyBook(), card, '2026-01-01');

  assert.deepEqual(scheduledTransactions(quarterly, '2027-02-01').filter(transaction => transaction.date <= '2027-02-01').map(transaction => transaction.date), [
    '2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31', '2027-01-31'
  ]);

  // Edited in the middle of the year, the schedule keeps its quarters rather than restarting from the edit.
  const edited = change(quarterly, { ...card, amount: 12000 }, '2026-06-15');

  assert.equal(findTransaction(edited, 'r:card:2026-07-31').amount, 12000);
  assert.equal(findTransaction(edited, 'r:card:2026-06-30'), null);

  const yearly = change(emptyBook(), { ...card, id: 'leap', anchor: '2024-02-29', every: 12 }, '2024-01-01');

  assert.deepEqual(scheduledTransactions(yearly, '2028-03-01').filter(transaction => transaction.date <= '2028-03-01').map(transaction => transaction.date), [
    '2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29'
  ]);
});

test('every 1 or 2 weeks and every month are stored as the weekly, biweekly and monthly repeats, and counts are checked per unit', () => {
  const base = { id: 'x', kind: 'expense', amount: 100, description: '', tags: [], anchor: '2026-01-01' };
  const stored = input => change(emptyBook(), { ...base, ...input }, '2026-01-01').schedules[0];

  assert.deepEqual([stored({ frequency: 'weeks', every: 1 }).frequency, Object.hasOwn(stored({ frequency: 'weeks', every: 1 }), 'every')], ['weekly', false]);
  assert.equal(stored({ frequency: 'weeks', every: 2 }).frequency, 'biweekly');
  assert.equal(stored({ frequency: 'months', every: 1 }).frequency, 'monthly');
  assert.deepEqual([stored({ frequency: 'weeks', every: 4 }).frequency, stored({ frequency: 'weeks', every: 4 }).every], ['weeks', 4]);
  assert.throws(() => stored({ frequency: 'weeks', every: 53 }), /from 1 to 52 weeks/);
  assert.throws(() => stored({ frequency: 'months', every: 121 }), /from 1 to 120 months/);
  assert.throws(() => stored({ frequency: 'yearly' }), /how often/);
});
