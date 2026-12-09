import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceBook } from '../src/js/domain/backup.js';
import { saveChart } from '../src/js/domain/charts.js';
import { periodEnd } from '../src/js/domain/dates.js';
import { changeSettings, deriveBook, saveTransaction, settleTransaction, skipTransaction } from '../src/js/domain/book.js';
import { emptyBook } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findTransaction } from '../src/js/domain/recurrence.js';

/** What the store does after each write: one more revision, so record versions keep moving. */
const commit = (book, next) => ({ ...next, revision: book.revision + 1 });

const schedule = (book, input, today) => {
  const expectedVersion = book.schedules.find(item => item.id === input.id)?.version ?? null;

  return commit(book, changeSchedule(book, { description: '', tags: [], expectedVersion, ...input }, today));
};

const settle = (book, id, date, amount) => {
  const transaction = findTransaction(book, id, date);

  return commit(book, settleTransaction(book, { id, expectedVersion: transaction.version, amount: amount ?? transaction.amount, date }, date));
};

const addTransaction = (book, input, today) => commit(book, saveTransaction(book, {
  expectedVersion: null, kind: 'expense', description: '', tags: [], date: today, ...input
}, today));

const view = (book, today) => {
  const { cash, reserved, available, through, pending } = deriveBook(book, today);

  return { cash, reserved, available, through, next: pending[0]?.date };
};

/** Check the numbers that must hold on every day from the pending list itself, whatever the story says. */
function assertConsistent(book, today) {
  const state = deriveBook(book, today);
  const due = state.pending.filter(transaction => transaction.kind === 'expense' && transaction.date <= state.through).reduce((sum, transaction) => sum + BigInt(transaction.amount), 0n);

  assert.equal(state.reserved, due, `reserved on ${today}`);
  assert.equal(state.available, state.cash - state.reserved, `available on ${today}`);
  assert.equal(state.through, periodEnd('month', today), `bills are held to month end on ${today}`);
  assert.equal(new Set(state.pending.map(transaction => transaction.id)).size, state.pending.length, `no repeated occurrence on ${today}`);
}

function monthStory() {
  let book = emptyBook();
  const setup = '2025-12-31';

  book = commit(book, changeSettings(book, { ...book.settings, openingBalance: 200_000 }, book.settings));
  book = schedule(book, { id: 'pay', kind: 'income', amount: 150_000, description: 'Pay', anchor: '2026-01-02', frequency: 'biweekly', paycheck: true }, setup);
  book = schedule(book, { id: 'rent', kind: 'expense', amount: 100_000, description: 'Rent', tags: ['Housing'], anchor: '2026-01-01', frequency: 'monthly' }, setup);
  book = schedule(book, { id: 'card', kind: 'expense', amount: 30_000, description: 'Card bill', tags: ['Credit'], anchor: '2026-01-31', frequency: 'monthly' }, setup);

  return book;
}

test('a month lived day by day: pay every two weeks, rent on the 1st and the card on the 31st, through February', () => {
  let book = monthStory();
  const check = (today, expected) => {
    const actual = view(book, today);

    assertConsistent(book, today);
    assert.deepEqual(
      { cash: actual.cash, reserved: actual.reserved, available: actual.available, through: actual.through },
      expected, today
    );
  };

  // Before January: December's bills are all settled, and January's rent is not held until January starts.
  check('2025-12-31', { cash: 200_000n, reserved: 0n, available: 200_000n, through: '2025-12-31' });

  // January: every unpaid bill through the 31st is held back, the rent and the card. Paying rent moves it to "spent".
  check('2026-01-01', { cash: 200_000n, reserved: 130_000n, available: 70_000n, through: '2026-01-31' });
  book = settle(book, 'r:rent:2026-01-01', '2026-01-01');
  check('2026-01-01', { cash: 100_000n, reserved: 30_000n, available: 70_000n, through: '2026-01-31' });

  // Payday today but not yet received: pay is not counted as cash until it is marked received.
  check('2026-01-02', { cash: 100_000n, reserved: 30_000n, available: 70_000n, through: '2026-01-31' });
  book = settle(book, 'r:pay:2026-01-02', '2026-01-02');
  check('2026-01-02', { cash: 250_000n, reserved: 30_000n, available: 220_000n, through: '2026-01-31' });

  check('2026-01-15', { cash: 250_000n, reserved: 30_000n, available: 220_000n, through: '2026-01-31' });
  book = settle(book, 'r:pay:2026-01-16', '2026-01-16');
  check('2026-01-16', { cash: 400_000n, reserved: 30_000n, available: 370_000n, through: '2026-01-31' });

  // The last days of January hold only the card bill on the 31st; February rent waits for February.
  check('2026-01-30', { cash: 400_000n, reserved: 30_000n, available: 370_000n, through: '2026-01-31' });
  book = settle(book, 'r:pay:2026-01-30', '2026-01-30');
  check('2026-01-30', { cash: 550_000n, reserved: 30_000n, available: 520_000n, through: '2026-01-31' });

  check('2026-01-31', { cash: 550_000n, reserved: 30_000n, available: 520_000n, through: '2026-01-31' });
  book = settle(book, 'r:card:2026-01-31', '2026-01-31');
  check('2026-01-31', { cash: 520_000n, reserved: 0n, available: 520_000n, through: '2026-01-31' });

  assert.equal(view(book, '2026-01-31').next, '2026-02-01');
  // February: the hold runs to the 28th, where the card bill lands because February has no 31st.
  book = settle(book, 'r:rent:2026-02-01', '2026-02-01');
  check('2026-02-01', { cash: 420_000n, reserved: 30_000n, available: 390_000n, through: '2026-02-28' });

  assert.equal(findTransaction(book, 'r:card:2026-02-31'), null);
  assert.equal(findTransaction(book, 'r:card:2026-02-28').amount, 30_000);
  check('2026-02-12', { cash: 420_000n, reserved: 30_000n, available: 390_000n, through: '2026-02-28' });
  book = settle(book, 'r:pay:2026-02-13', '2026-02-13');
  check('2026-02-13', { cash: 570_000n, reserved: 30_000n, available: 540_000n, through: '2026-02-28' });

  check('2026-02-27', { cash: 570_000n, reserved: 30_000n, available: 540_000n, through: '2026-02-28' });
  book = settle(book, 'r:pay:2026-02-27', '2026-02-27');
  check('2026-02-27', { cash: 720_000n, reserved: 30_000n, available: 690_000n, through: '2026-02-28' });

  check('2026-02-28', { cash: 720_000n, reserved: 30_000n, available: 690_000n, through: '2026-02-28' });
  book = settle(book, 'r:card:2026-02-28', '2026-02-28');
  check('2026-02-28', { cash: 690_000n, reserved: 0n, available: 690_000n, through: '2026-02-28' });

  // March: the card bill on the 31st is back in the hold.
  book = settle(book, 'r:rent:2026-03-01', '2026-03-01');
  check('2026-03-01', { cash: 590_000n, reserved: 30_000n, available: 560_000n, through: '2026-03-31' });

  // The 31st is back in March, with no drift from February.
  assert.equal(view(book, '2026-03-01').next, '2026-03-13');
  assert.equal(findTransaction(book, 'r:card:2026-03-31').status, 'pending');
  assert.equal(deriveBook(book, '2026-03-01').history.length, 10);
});

test('a bill nobody paid on its day keeps cutting what is available until it is paid late', () => {
  let book = monthStory();

  book = settle(book, 'r:rent:2026-01-01', '2026-01-01');
  book = settle(book, 'r:pay:2026-01-02', '2026-01-02');
  book = settle(book, 'r:pay:2026-01-16', '2026-01-16');
  book = settle(book, 'r:pay:2026-01-30', '2026-01-30');

  // The card bill on the 31st is forgotten. By Feb 2 it is overdue, still held back, with February's rent and card.
  assert.deepEqual(view(book, '2026-02-02'), {
    cash: 550_000n, reserved: 160_000n, available: 390_000n, through: '2026-02-28', next: '2026-01-31'
  });

  book = settle(book, 'r:rent:2026-02-01', '2026-02-02');
  assertConsistent(book, '2026-02-02');
  assert.deepEqual(view(book, '2026-02-02').reserved, 60_000n);

  book = settle(book, 'r:card:2026-01-31', '2026-02-03', 31_250);
  assertConsistent(book, '2026-02-03');
  assert.deepEqual(view(book, '2026-02-03'), {
    cash: 550_000n - 100_000n - 31_250n, reserved: 30_000n, available: 388_750n, through: '2026-02-28', next: '2026-02-13'
  });

  // The paid card bill keeps the day it was due and the day it was paid.
  const card = findTransaction(book, 'r:card:2026-01-31');

  assert.deepEqual([card.date, card.settledOn, card.amount], ['2026-01-31', '2026-02-03', 31_250]);
});

test('a skipped card bill is not reserved and the month after it is unaffected', () => {
  let book = monthStory();
  const card = findTransaction(book, 'r:card:2026-01-31');

  book = commit(book, skipTransaction(book, { id: card.id, expectedVersion: card.version }));
  book = settle(book, 'r:rent:2026-01-01', '2026-01-01');

  // With the card skipped and rent paid, nothing is left to hold in January.
  assert.equal(view(book, '2026-01-30').reserved, 0n);
  assert.equal(findTransaction(book, 'r:card:2026-02-28').status, 'pending');
});

function twoDevices() {
  const setup = '2026-01-01';
  let a = emptyBook();

  a = commit(a, changeSettings(a, { ...a.settings, openingBalance: 100_000, theme: 'dark' }, a.settings));
  a = schedule(a, { id: 'rent', kind: 'expense', amount: 80_000, description: 'Rent', tags: ['Housing'], anchor: '2026-01-01', frequency: 'monthly' }, setup);
  a = addTransaction(a, { id: 'coffee', amount: 450, description: 'Coffee', tags: ['Food'] }, '2026-01-02');
  a = commit(a, saveChart(a, { id: 'food', name: 'Food', tags: ['Food'] }));

  // B starts empty and takes A's first backup, as on a new phone.
  const b = commit(emptyBook(), replaceBook(emptyBook(), parseBackup(exportBackup(a))));

  return { a, b };
}

const ids = records => records.map(record => record.id).sort();
const importInto = (book, from) => commit(book, replaceBook(book, parseBackup(exportBackup(from))));

test('a second device starts as a copy of the first from its backup', () => {
  const { a, b } = twoDevices();

  assert.equal(exportBackup(b), exportBackup(a));
  assert.deepEqual(b.settings, a.settings);
  assert.equal(view(b, '2026-01-02').available, view(a, '2026-01-02').available);
});

test('after each import the receiving device equals the sender, and what only it had is gone', () => {
  let { a, b } = twoDevices();

  a = addTransaction(a, { id: 'lunch-a', amount: 1200, description: 'Lunch', tags: ['Food'] }, '2026-01-05');
  a = settle(a, 'r:rent:2026-01-01', '2026-01-03');
  a = schedule(a, { id: 'gym', kind: 'expense', amount: 3000, description: 'Gym', tags: ['Health'], anchor: '2026-01-10', frequency: 'monthly' }, '2026-01-05');

  b = addTransaction(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['Food'] }, '2026-01-06');
  b = addTransaction(b, { id: 'taxi-b', amount: 2500, description: 'Taxi', tags: ['Transport'] }, '2026-01-06');
  b = commit(b, saveChart(b, { id: 'travel', name: 'Travel', tags: ['Transport'] }));

  b = importInto(b, a);

  assert.equal(exportBackup(b), exportBackup(a));
  assert.deepEqual(ids(b.transactions), ['coffee', 'lunch-a', 'r:rent:2026-01-01']);
  assert.deepEqual(ids(b.schedules), ['gym', 'rent']);
  assert.deepEqual(ids(b.charts), ['all-tags', 'food']);

  const today = '2026-01-07';

  assert.equal(deriveBook(b, today).cash, 100_000n - 450n - 1200n - 80_000n);
  assert.deepEqual(view(b, today), view(a, today));

  // Going the other way, A takes B's state and loses its own records the same way.
  a = importInto(a, b);

  assert.equal(exportBackup(a), exportBackup(b));
  assert.equal(a.transactions.some(transaction => transaction.id === 'taxi-b'), false);
});

test('importing the same backup again, on either device, changes nothing', () => {
  let { a, b } = twoDevices();

  b = addTransaction(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['Food'] }, '2026-01-06');
  const fromB = parseBackup(exportBackup(b));

  a = commit(a, replaceBook(a, fromB));

  assert.equal(replaceBook(a, fromB), a);
  assert.equal(replaceBook(b, parseBackup(exportBackup(a))), b);
});

test('when both devices edited the coffee, the importing device takes the sender amount and keeps one coffee', () => {
  let { a, b } = twoDevices();
  const onA = findTransaction(a, 'coffee');
  const onB = findTransaction(b, 'coffee');

  a = commit(a, saveTransaction(a, { ...onA, expectedVersion: onA.version, amount: 500 }, '2026-01-03'));
  b = commit(b, saveTransaction(b, { ...onB, expectedVersion: onB.version, amount: 475 }, '2026-01-03'));

  const imported = replaceBook(b, parseBackup(exportBackup(a)));

  assert.equal(imported.transactions.filter(transaction => transaction.id === 'coffee').length, 1);
  assert.equal(findTransaction(imported, 'coffee').amount, 500);
  assert.equal(findTransaction(replaceBook(a, parseBackup(exportBackup(b))), 'coffee').amount, 475);
});

test('both devices paying the same rent day end up with the sender payment only, so cash matches', () => {
  let { a, b } = twoDevices();

  a = settle(a, 'r:rent:2026-01-01', '2026-01-03', 80_000);
  b = settle(b, 'r:rent:2026-01-01', '2026-01-04', 79_000);

  const imported = replaceBook(b, parseBackup(exportBackup(a)));

  assert.equal(imported.transactions.filter(transaction => transaction.id === 'r:rent:2026-01-01').length, 1);
  assert.equal(findTransaction(imported, 'r:rent:2026-01-01').amount, 80_000);
  assert.equal(deriveBook(imported, '2026-01-10').cash, deriveBook(a, '2026-01-10').cash);
});

test('a skip made on one device replaces a payment made on the other, and the sender state wins whole', () => {
  let { a, b } = twoDevices();
  const feb = findTransaction(a, 'r:rent:2026-02-01');

  a = commit(a, skipTransaction(a, { id: feb.id, expectedVersion: feb.version }));
  b = settle(b, 'r:rent:2026-01-01', '2026-01-03');
  b = importInto(b, a);

  assert.equal(findTransaction(b, 'r:rent:2026-02-01').status, 'skipped');
  assert.equal(findTransaction(b, 'r:rent:2026-01-01').status, 'pending');
  assert.equal(deriveBook(b, '2026-01-10').cash, deriveBook(a, '2026-01-10').cash);
});

test('a book with another currency and its own records becomes the sender book, currency included', () => {
  const { a } = twoDevices();
  let other = emptyBook();

  other = commit(other, changeSettings(other, { ...other.settings, currency: 'EUR' }, other.settings));
  other = addTransaction(other, { id: 'tea', amount: 300 }, '2026-01-02');
  other = importInto(other, a);

  assert.equal(other.settings.currency, a.settings.currency);
  assert.equal(exportBackup(other), exportBackup(a));
  assert.equal(other.transactions.some(transaction => transaction.id === 'tea'), false);
});
