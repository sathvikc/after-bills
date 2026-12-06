import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, importCounts, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { saveChart } from '../src/js/domain/charts.js';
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
  assert.equal(state.through, nextPayday(ledger, today), `window ends on the next payday on ${today}`);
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

  // Before January: the first payday is the 2nd, so only the rent due on the 1st is held back.
  check('2025-12-31', { cash: 200_000n, reserved: 100_000n, available: 100_000n, through: '2026-01-02' });

  // Rent day: due today and still unpaid, so still held back. Paying it moves money from "reserved" to "spent".
  check('2026-01-01', { cash: 200_000n, reserved: 100_000n, available: 100_000n, through: '2026-01-02' });
  ledger = settle(ledger, 'r:rent:2026-01-01', '2026-01-01');
  check('2026-01-01', { cash: 100_000n, reserved: 0n, available: 100_000n, through: '2026-01-02' });

  // Payday today but not yet received: the window already looks to the next payday, pay is not counted as cash.
  check('2026-01-02', { cash: 100_000n, reserved: 0n, available: 100_000n, through: '2026-01-16' });
  ledger = settle(ledger, 'r:pay:2026-01-02', '2026-01-02');
  check('2026-01-02', { cash: 250_000n, reserved: 0n, available: 250_000n, through: '2026-01-16' });

  check('2026-01-15', { cash: 250_000n, reserved: 0n, available: 250_000n, through: '2026-01-16' });
  ledger = settle(ledger, 'r:pay:2026-01-16', '2026-01-16');
  check('2026-01-16', { cash: 400_000n, reserved: 0n, available: 400_000n, through: '2026-01-30' });

  // The day the card bill (31st) and February rent (1st) both fall before the next payday on Feb 13.
  check('2026-01-30', { cash: 400_000n, reserved: 130_000n, available: 270_000n, through: '2026-02-13' });
  ledger = settle(ledger, 'r:pay:2026-01-30', '2026-01-30');
  check('2026-01-30', { cash: 550_000n, reserved: 130_000n, available: 420_000n, through: '2026-02-13' });

  check('2026-01-31', { cash: 550_000n, reserved: 130_000n, available: 420_000n, through: '2026-02-13' });
  ledger = settle(ledger, 'r:card:2026-01-31', '2026-01-31');
  check('2026-01-31', { cash: 520_000n, reserved: 100_000n, available: 420_000n, through: '2026-02-13' });

  assert.equal(view(ledger, '2026-01-31').next, '2026-02-01');
  ledger = settle(ledger, 'r:rent:2026-02-01', '2026-02-01');
  check('2026-02-01', { cash: 420_000n, reserved: 0n, available: 420_000n, through: '2026-02-13' });

  // February has no 31st: the card bill moves to the 28th, and is not reserved until a payday brings it into range.
  assert.equal(findEntry(ledger, 'r:card:2026-02-31'), null);
  assert.equal(findEntry(ledger, 'r:card:2026-02-28').amount, 30_000);
  check('2026-02-12', { cash: 420_000n, reserved: 0n, available: 420_000n, through: '2026-02-13' });
  ledger = settle(ledger, 'r:pay:2026-02-13', '2026-02-13');
  check('2026-02-13', { cash: 570_000n, reserved: 0n, available: 570_000n, through: '2026-02-27' });

  // Payday on the 27th: the card bill on the 28th and March rent on the 1st now fall before the next payday on March 13.
  check('2026-02-27', { cash: 570_000n, reserved: 130_000n, available: 440_000n, through: '2026-03-13' });
  ledger = settle(ledger, 'r:pay:2026-02-27', '2026-02-27');
  check('2026-02-27', { cash: 720_000n, reserved: 130_000n, available: 590_000n, through: '2026-03-13' });

  check('2026-02-28', { cash: 720_000n, reserved: 130_000n, available: 590_000n, through: '2026-03-13' });
  ledger = settle(ledger, 'r:card:2026-02-28', '2026-02-28');
  check('2026-02-28', { cash: 690_000n, reserved: 100_000n, available: 590_000n, through: '2026-03-13' });

  ledger = settle(ledger, 'r:rent:2026-03-01', '2026-03-01');
  check('2026-03-01', { cash: 590_000n, reserved: 0n, available: 590_000n, through: '2026-03-13' });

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

  // The card bill on the 31st is forgotten. By Feb 2 it is overdue, still held back, and so is February rent.
  assert.deepEqual(view(ledger, '2026-02-02'), {
    cash: 550_000n, reserved: 130_000n, available: 420_000n, through: '2026-02-13', hasPayday: true, next: '2026-01-31'
  });

  ledger = settle(ledger, 'r:rent:2026-02-01', '2026-02-02');
  assertConsistent(ledger, '2026-02-02');
  assert.deepEqual(view(ledger, '2026-02-02').reserved, 30_000n);

  ledger = settle(ledger, 'r:card:2026-01-31', '2026-02-03', 31_250);
  assertConsistent(ledger, '2026-02-03');
  assert.deepEqual(view(ledger, '2026-02-03'), {
    cash: 550_000n - 100_000n - 31_250n, reserved: 0n, available: 418_750n, through: '2026-02-13', hasPayday: true, next: '2026-02-13'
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
  const first = parseBackup(exportBackup(a));
  const b = commit(emptyLedger(), mergeBackup(emptyLedger(), first));

  return { a, b, first };
}

const ids = records => records.map(record => record.id).sort();

test('a second device starts as a copy of the first from its backup, with nothing added or lost', () => {
  const { a, b } = twoDevices();

  assert.equal(exportBackup(b), exportBackup(a));
  assert.deepEqual(importCounts(emptyLedger(), b), { entries: 1, schedules: 1, charts: 1, openingBalance: true });
  assert.deepEqual(b.settings, a.settings);
  assert.equal(view(b, '2026-01-02').available, view(a, '2026-01-02').available);
});

test('two devices that each added records and exchanged backups end up with every record once', () => {
  let { a, b } = twoDevices();

  a = addEntry(a, { id: 'lunch-a', amount: 1200, description: 'Lunch', tags: ['Food'] }, '2026-01-05');
  a = settle(a, 'r:rent:2026-01-01', '2026-01-03');
  a = schedule(a, { id: 'gym', kind: 'expense', amount: 3000, description: 'Gym', tags: ['Health'], anchor: '2026-01-10', frequency: 'monthly' }, '2026-01-05');

  b = addEntry(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['food'] }, '2026-01-06');
  b = addEntry(b, { id: 'taxi-b', amount: 2500, description: 'Taxi', tags: ['Transport'] }, '2026-01-06');
  b = commit(b, saveChart(b, { id: 'travel', name: 'Travel', tags: ['Transport'] }));

  const fromA = parseBackup(exportBackup(a));
  const fromB = parseBackup(exportBackup(b));
  const aBefore = a;
  const bBefore = b;

  b = commit(b, mergeBackup(b, fromA));
  a = commit(a, mergeBackup(a, fromB));

  assert.deepEqual(importCounts(bBefore, b), { entries: 2, schedules: 1, charts: 0, openingBalance: false });
  assert.deepEqual(importCounts(aBefore, a), { entries: 2, schedules: 0, charts: 1, openingBalance: false });
  assert.deepEqual(ids(a.entries), ['coffee', 'lunch-a', 'lunch-b', 'r:rent:2026-01-01', 'taxi-b']);
  assert.deepEqual(ids(b.entries), ids(a.entries));
  assert.deepEqual(ids(a.schedules), ['gym', 'rent']);
  assert.deepEqual(ids(b.schedules), ['gym', 'rent']);
  assert.deepEqual(a.charts.map(chart => chart.id).sort(), ['all-tags', 'food', 'travel']);
  assert.deepEqual(b.charts.map(chart => chart.id).sort(), ['all-tags', 'food', 'travel']);

  // Both now agree on every number, so nothing was counted twice.
  const today = '2026-01-07';

  assert.equal(deriveLedger(a, today).cash, 100_000n - 450n - 1200n - 80_000n - 900n - 2500n);
  assert.deepEqual(view(a, today), view(b, today));

  // The tag typed in another case joined the existing spelling when it was created on B, and survives the exchange.
  assert.deepEqual(a.entries.find(entry => entry.id === 'lunch-b').tags, ['Food']);
});

test('importing the same backup again, on either device, adds nothing', () => {
  let { a, b } = twoDevices();

  b = addEntry(b, { id: 'lunch-b', amount: 900, description: 'Lunch', tags: ['Food'] }, '2026-01-06');
  const fromB = parseBackup(exportBackup(b));

  a = commit(a, mergeBackup(a, fromB));
  const again = mergeBackup(a, fromB);

  assert.equal(again, a);
  assert.deepEqual(importCounts(a, again), { entries: 0, schedules: 0, charts: 0, openingBalance: false });
  assert.equal(mergeBackup(b, parseBackup(exportBackup(a))), b);
});

test('when both devices edited the coffee, each keeps its own amount and neither gains a second coffee', () => {
  let { a, b } = twoDevices();
  const onA = findEntry(a, 'coffee');
  const onB = findEntry(b, 'coffee');

  a = commit(a, saveEntry(a, { ...onA, expectedVersion: onA.version, amount: 500 }, '2026-01-03'));
  b = commit(b, saveEntry(b, { ...onB, expectedVersion: onB.version, amount: 475 }, '2026-01-03'));

  const merged = mergeBackup(b, parseBackup(exportBackup(a)));

  assert.equal(merged, b);
  assert.equal(merged.entries.filter(entry => entry.id === 'coffee').length, 1);
  assert.equal(findEntry(merged, 'coffee').amount, 475);
  assert.equal(findEntry(mergeBackup(a, parseBackup(exportBackup(b))), 'coffee').amount, 500);
});

test('both devices paying the same rent day keep one payment each and still add up after the exchange', () => {
  let { a, b } = twoDevices();

  a = settle(a, 'r:rent:2026-01-01', '2026-01-03', 80_000);
  b = settle(b, 'r:rent:2026-01-01', '2026-01-04', 79_000);

  const mergedB = mergeBackup(b, parseBackup(exportBackup(a)));

  assert.equal(mergedB.entries.filter(entry => entry.id === 'r:rent:2026-01-01').length, 1);
  assert.equal(findEntry(mergedB, 'r:rent:2026-01-01').amount, 79_000);
  assert.equal(deriveLedger(mergedB, '2026-01-10').cash, deriveLedger(b, '2026-01-10').cash);
});

test('a skipped occurrence and a paid one made on different devices both arrive', () => {
  let { a, b } = twoDevices();
  const feb = findEntry(a, 'r:rent:2026-02-01');

  a = commit(a, skipEntry(a, { id: feb.id, expectedVersion: feb.version }));
  b = settle(b, 'r:rent:2026-01-01', '2026-01-03');
  b = commit(b, mergeBackup(b, parseBackup(exportBackup(a))));

  assert.equal(findEntry(b, 'r:rent:2026-02-01').status, 'skipped');
  assert.equal(findEntry(b, 'r:rent:2026-01-01').status, 'posted');
  assert.equal(findEntry(b, 'r:rent:2026-03-01').status, 'pending');
  assert.equal(deriveLedger(b, '2026-01-10').reserved, 0n);
});

test('a ledger with a different currency refuses the other device backup without changing anything', () => {
  const { a } = twoDevices();
  let other = emptyLedger();

  other = commit(other, changeSettings(other, { ...other.settings, currency: 'EUR' }, other.settings));
  other = addEntry(other, { id: 'tea', amount: 300 }, '2026-01-02');

  assert.throws(() => mergeBackup(other, parseBackup(exportBackup(a))), /different currency/);
  assert.equal(other.entries.length, 1);
});

test('after one device deletes a schedule, importing its backup on the other does not count paid occurrences twice', { todo: 'possible bug: deleteSchedule re-ids paid occurrences, so a device that still has the schedule gets each paid date a second time and its cash drops again' }, () => {
  let { a, b } = twoDevices();

  a = settle(a, 'r:rent:2026-01-01', '2026-01-03');
  b = commit(b, mergeBackup(b, parseBackup(exportBackup(a))));
  const cash = deriveLedger(b, '2026-01-10').cash;

  a = commit(a, deleteSchedule(a, { id: 'rent', expectedVersion: a.schedules.find(item => item.id === 'rent').version }));
  b = commit(b, mergeBackup(b, parseBackup(exportBackup(a))));

  assert.equal(deriveLedger(b, '2026-01-10').cash, cash);
});
