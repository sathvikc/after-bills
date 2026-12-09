import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceLedger } from '../src/js/domain/backup.js';
import { saveChart } from '../src/js/domain/charts.js';
import { laterDate, periodEnd } from '../src/js/domain/dates.js';
import { changeSettings, deriveLedger, saveEntry, settleEntry, skipEntry } from '../src/js/domain/ledger.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry, nextPayday } from '../src/js/domain/recurrence.js';

/** What the store does after each write: one more revision, so record versions keep moving. */
const commit = (ledger, next) => ({ ...next, revision: ledger.revision + 1 });

const schedule = (ledger, input, today) => {
  const expectedVersion = ledger.schedules.find(item => item.id === input.id)?.version ?? null;

  return commit(ledger, changeSchedule(ledger, { description: '', tags: [], expectedVersion, ...input }, today));
};

const settle = (ledger, id, date, amount) => {
  const entry = findEntry(ledger, id, date);

  return commit(ledger, settleEntry(ledger, { id, expectedVersion: entry.version, amount: amount ?? entry.amount, date }, date));
};

const addEntry = (ledger, input, today) => commit(ledger, saveEntry(ledger, {
  expectedVersion: null, kind: 'expense', description: '', tags: [], date: today, ...input
}, today));

const view = (ledger, today) => {
  const { cash, reserved, available, through, hasPayday, pending } = deriveLedger(ledger, today);

  return { cash, reserved, available, through, hasPayday, next: pending[0]?.date };
};

/** Check the numbers that must hold on every day from the pending list itself, whatever the story says. */
function assertConsistent(ledger, today) {
  const state = deriveLedger(ledger, today);
  const due = state.pending.filter(entry => entry.kind === 'expense' && entry.date <= state.through).reduce((sum, entry) => sum + BigInt(entry.amount), 0n);

  assert.equal(state.reserved, due, `reserved on ${today}`);
  assert.equal(state.available, state.cash - state.reserved, `available on ${today}`);
  assert.equal(state.through, laterDate(periodEnd('month', today), nextPayday(ledger, today) ?? today), `hold ends at month end or a later payday on ${today}`);
  assert.equal(new Set(state.pending.map(entry => entry.id)).size, state.pending.length, `no repeated occurrence on ${today}`);
}

function monthStory() {
  let ledger = emptyLedger();
  const setup = '2025-12-31';

  ledger = commit(ledger, changeSettings(ledger, { ...ledger.settings, openingBalance: 200_000 }, ledger.settings));
  ledger = schedule(ledger, { id: 'pay', kind: 'income', amount: 150_000, description: 'Pay', anchor: '2026-01-02', frequency: 'biweekly', paycheck: true }, setup);
  ledger = schedule(ledger, { id: 'rent', kind: 'expense', amount: 100_000, description: 'Rent', tags: ['Housing'], anchor: '2026-01-01', frequency: 'monthly' }, setup);
  ledger = schedule(ledger, { id: 'card', kind: 'expense', amount: 30_000, description: 'Card bill', tags: ['Credit'], anchor: '2026-01-31', frequency: 'monthly' }, setup);

  return ledger;
}

test('a month lived day by day: pay every two weeks, rent on the 1st and the card on the 31st, through February', () => {
  let ledger = monthStory();
  const check = (today, expected) => {
    const actual = view(ledger, today);

    assertConsistent(ledger, today);
    assert.deepEqual(
      { cash: actual.cash, reserved: actual.reserved, available: actual.available, through: actual.through },
      expected, today
    );
  };

  // Before January: December ends today, and the first payday (the 2nd) is after it, so the rent on the 1st is held back.
  check('2025-12-31', { cash: 200_000n, reserved: 100_000n, available: 100_000n, through: '2026-01-02' });

  // January: every unpaid bill through the 31st is held back, the rent and the card. Paying rent moves it to "spent".
  check('2026-01-01', { cash: 200_000n, reserved: 130_000n, available: 70_000n, through: '2026-01-31' });
  ledger = settle(ledger, 'r:rent:2026-01-01', '2026-01-01');
  check('2026-01-01', { cash: 100_000n, reserved: 30_000n, available: 70_000n, through: '2026-01-31' });

  // Payday today but not yet received: pay is not counted as cash until it is marked received.
  check('2026-01-02', { cash: 100_000n, reserved: 30_000n, available: 70_000n, through: '2026-01-31' });
  ledger = settle(ledger, 'r:pay:2026-01-02', '2026-01-02');
  check('2026-01-02', { cash: 250_000n, reserved: 30_000n, available: 220_000n, through: '2026-01-31' });

  check('2026-01-15', { cash: 250_000n, reserved: 30_000n, available: 220_000n, through: '2026-01-31' });
  ledger = settle(ledger, 'r:pay:2026-01-16', '2026-01-16');
  check('2026-01-16', { cash: 400_000n, reserved: 30_000n, available: 370_000n, through: '2026-01-31' });

  // From the 30th the next payday is Feb 13, after month end: February rent on the 1st is held back too.
  check('2026-01-30', { cash: 400_000n, reserved: 130_000n, available: 270_000n, through: '2026-02-13' });
  ledger = settle(ledger, 'r:pay:2026-01-30', '2026-01-30');
  check('2026-01-30', { cash: 550_000n, reserved: 130_000n, available: 420_000n, through: '2026-02-13' });

  check('2026-01-31', { cash: 550_000n, reserved: 130_000n, available: 420_000n, through: '2026-02-13' });
  ledger = settle(ledger, 'r:card:2026-01-31', '2026-01-31');
  check('2026-01-31', { cash: 520_000n, reserved: 100_000n, available: 420_000n, through: '2026-02-13' });

  assert.equal(view(ledger, '2026-01-31').next, '2026-02-01');
  // February: the hold runs to the 28th, where the card bill lands because February has no 31st.
  ledger = settle(ledger, 'r:rent:2026-02-01', '2026-02-01');
  check('2026-02-01', { cash: 420_000n, reserved: 30_000n, available: 390_000n, through: '2026-02-28' });

  assert.equal(findEntry(ledger, 'r:card:2026-02-31'), null);
  assert.equal(findEntry(ledger, 'r:card:2026-02-28').amount, 30_000);
  check('2026-02-12', { cash: 420_000n, reserved: 30_000n, available: 390_000n, through: '2026-02-28' });
  ledger = settle(ledger, 'r:pay:2026-02-13', '2026-02-13');
  check('2026-02-13', { cash: 570_000n, reserved: 30_000n, available: 540_000n, through: '2026-02-28' });

  // Payday on the 27th: the next one is March 13, so March rent on the 1st joins the card bill on the 28th.
  check('2026-02-27', { cash: 570_000n, reserved: 130_000n, available: 440_000n, through: '2026-03-13' });
  ledger = settle(ledger, 'r:pay:2026-02-27', '2026-02-27');
  check('2026-02-27', { cash: 720_000n, reserved: 130_000n, available: 590_000n, through: '2026-03-13' });

  check('2026-02-28', { cash: 720_000n, reserved: 130_000n, available: 590_000n, through: '2026-03-13' });
  ledger = settle(ledger, 'r:card:2026-02-28', '2026-02-28');
  check('2026-02-28', { cash: 690_000n, reserved: 100_000n, available: 590_000n, through: '2026-03-13' });

  // March: the card bill on the 31st is back in the hold.
  ledger = settle(ledger, 'r:rent:2026-03-01', '2026-03-01');
  check('2026-03-01', { cash: 590_000n, reserved: 30_000n, available: 560_000n, through: '2026-03-31' });

  // The 31st is back in March, with no drift from February.
  assert.equal(view(ledger, '2026-03-01').next, '2026-03-13');
  assert.equal(findEntry(ledger, 'r:card:2026-03-31').status, 'pending');
  assert.equal(deriveLedger(ledger, '2026-03-01').history.length, 10);
});

test('a bill nobody paid on its day keeps cutting what is available until it is paid late', () => {
  let ledger = monthStory();

  ledger = settle(ledger, 'r:rent:2026-01-01', '2026-01-01');
  ledger = settle(ledger, 'r:pay:2026-01-02', '2026-01-02');
  ledger = settle(ledger, 'r:pay:2026-01-16', '2026-01-16');
  ledger = settle(ledger, 'r:pay:2026-01-30', '2026-01-30');

  // The card bill on the 31st is forgotten. By Feb 2 it is overdue, still held back, with February's rent and card.
  assert.deepEqual(view(ledger, '2026-02-02'), {
    cash: 550_000n, reserved: 160_000n, available: 390_000n, through: '2026-02-28', hasPayday: true, next: '2026-01-31'
  });

  ledger = settle(ledger, 'r:rent:2026-02-01', '2026-02-02');
  assertConsistent(ledger, '2026-02-02');
  assert.deepEqual(view(ledger, '2026-02-02').reserved, 60_000n);

  ledger = settle(ledger, 'r:card:2026-01-31', '2026-02-03', 31_250);
  assertConsistent(ledger, '2026-02-03');
  assert.deepEqual(view(ledger, '2026-02-03'), {
    cash: 550_000n - 100_000n - 31_250n, reserved: 30_000n, available: 388_750n, through: '2026-02-28', hasPayday: true, next: '2026-02-13'
  });

  // The paid card bill keeps the day it was due and the day it was paid.
  const card = findEntry(ledger, 'r:card:2026-01-31');

  assert.deepEqual([card.date, card.settledOn, card.amount], ['2026-01-31', '2026-02-03', 31_250]);
});

test('a skipped card bill is not reserved and the month after it is unaffected', () => {
  let ledger = monthStory();
  const card = findEntry(ledger, 'r:card:2026-01-31');

  ledger = commit(ledger, skipEntry(ledger, { id: card.id, expectedVersion: card.version }));
  ledger = settle(ledger, 'r:rent:2026-01-01', '2026-01-01');

  assert.equal(view(ledger, '2026-01-30').reserved, 100_000n);
  assert.equal(findEntry(ledger, 'r:card:2026-02-28').status, 'pending');
});

function twoDevices() {
  const setup = '2026-01-01';
  let a = emptyLedger();

  a = commit(a, changeSettings(a, { ...a.settings, openingBalance: 100_000, theme: 'dark' }, a.settings));
  a = schedule(a, { id: 'rent', kind: 'expense', amount: 80_000, description: 'Rent', tags: ['Housing'], anchor: '2026-01-01', frequency: 'monthly' }, setup);
  a = addEntry(a, { id: 'coffee', amount: 450, description: 'Coffee', tags: ['Food'] }, '2026-01-02');
  a = commit(a, saveChart(a, { id: 'food', name: 'Food', tags: ['Food'] }));

  // B starts empty and takes A's first backup, as on a new phone.
  const b = commit(emptyLedger(), replaceLedger(emptyLedger(), parseBackup(exportBackup(a))));

  return { a, b };
}

const ids = records => records.map(record => record.id).sort();
const importInto = (ledger, from) => commit(ledger, replaceLedger(ledger, parseBackup(exportBackup(from))));

test('a second device starts as a copy of the first from its backup', () => {
  const { a, b } = twoDevices();

  assert.equal(exportBackup(b), exportBackup(a));
  assert.deepEqual(b.settings, a.settings);
  assert.equal(view(b, '2026-01-02').available, view(a, '2026-01-02').available);
});

test('after each import the receiving device equals the sender, and what only it had is gone', () => {
  let { a, b } = twoDevices();

  a = addEntry(a, { id: 'lunch-a', amount: 1200, description: 'Lunch', tags: ['Food'] }, '2026-01-05');
  a = settle(a, 'r:rent:2026-01-01', '2026-01-03');
  a = schedule(a, { id: 'gym', kind: 'expense', amount: 3000, description: 'Gym', tags: ['Health'], anchor: '2026-01-10', frequency: 'monthly' }, '2026-01-05');

  b = addEntry(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['Food'] }, '2026-01-06');
  b = addEntry(b, { id: 'taxi-b', amount: 2500, description: 'Taxi', tags: ['Transport'] }, '2026-01-06');
  b = commit(b, saveChart(b, { id: 'travel', name: 'Travel', tags: ['Transport'] }));

  b = importInto(b, a);

  assert.equal(exportBackup(b), exportBackup(a));
  assert.deepEqual(ids(b.entries), ['coffee', 'lunch-a', 'r:rent:2026-01-01']);
  assert.deepEqual(ids(b.schedules), ['gym', 'rent']);
  assert.deepEqual(ids(b.charts), ['all-tags', 'food']);

  const today = '2026-01-07';

  assert.equal(deriveLedger(b, today).cash, 100_000n - 450n - 1200n - 80_000n);
  assert.deepEqual(view(b, today), view(a, today));

  // Going the other way, A takes B's state and loses its own records the same way.
  a = importInto(a, b);

  assert.equal(exportBackup(a), exportBackup(b));
  assert.equal(a.entries.some(entry => entry.id === 'taxi-b'), false);
});

test('importing the same backup again, on either device, changes nothing', () => {
  let { a, b } = twoDevices();

  b = addEntry(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['Food'] }, '2026-01-06');
  const fromB = parseBackup(exportBackup(b));

  a = commit(a, replaceLedger(a, fromB));

  assert.equal(replaceLedger(a, fromB), a);
  assert.equal(replaceLedger(b, parseBackup(exportBackup(a))), b);
});

test('when both devices edited the coffee, the importing device takes the sender amount and keeps one coffee', () => {
  let { a, b } = twoDevices();
  const onA = findEntry(a, 'coffee');
  const onB = findEntry(b, 'coffee');

  a = commit(a, saveEntry(a, { ...onA, expectedVersion: onA.version, amount: 500 }, '2026-01-03'));
  b = commit(b, saveEntry(b, { ...onB, expectedVersion: onB.version, amount: 475 }, '2026-01-03'));

  const imported = replaceLedger(b, parseBackup(exportBackup(a)));

  assert.equal(imported.entries.filter(entry => entry.id === 'coffee').length, 1);
  assert.equal(findEntry(imported, 'coffee').amount, 500);
  assert.equal(findEntry(replaceLedger(a, parseBackup(exportBackup(b))), 'coffee').amount, 475);
});

test('both devices paying the same rent day end up with the sender payment only, so cash matches', () => {
  let { a, b } = twoDevices();

  a = settle(a, 'r:rent:2026-01-01', '2026-01-03', 80_000);
  b = settle(b, 'r:rent:2026-01-01', '2026-01-04', 79_000);

  const imported = replaceLedger(b, parseBackup(exportBackup(a)));

  assert.equal(imported.entries.filter(entry => entry.id === 'r:rent:2026-01-01').length, 1);
  assert.equal(findEntry(imported, 'r:rent:2026-01-01').amount, 80_000);
  assert.equal(deriveLedger(imported, '2026-01-10').cash, deriveLedger(a, '2026-01-10').cash);
});

test('a skip made on one device replaces a payment made on the other, and the sender state wins whole', () => {
  let { a, b } = twoDevices();
  const feb = findEntry(a, 'r:rent:2026-02-01');

  a = commit(a, skipEntry(a, { id: feb.id, expectedVersion: feb.version }));
  b = settle(b, 'r:rent:2026-01-01', '2026-01-03');
  b = importInto(b, a);

  assert.equal(findEntry(b, 'r:rent:2026-02-01').status, 'skipped');
  assert.equal(findEntry(b, 'r:rent:2026-01-01').status, 'pending');
  assert.equal(deriveLedger(b, '2026-01-10').cash, deriveLedger(a, '2026-01-10').cash);
});

test('a ledger with another currency and its own records becomes the sender ledger, currency included', () => {
  const { a } = twoDevices();
  let other = emptyLedger();

  other = commit(other, changeSettings(other, { ...other.settings, currency: 'EUR' }, other.settings));
  other = addEntry(other, { id: 'tea', amount: 300 }, '2026-01-02');
  other = importInto(other, a);

  assert.equal(other.settings.currency, a.settings.currency);
  assert.equal(exportBackup(other), exportBackup(a));
  assert.equal(other.entries.some(entry => entry.id === 'tea'), false);
});
