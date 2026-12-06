import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceLedger } from '../src/js/domain/backup.js';
import { changeSettings, deriveLedger, reservationWindow } from '../src/js/domain/ledger.js';
import { emptyLedger, settingsDetails } from '../src/js/domain/records.js';
import { changeSchedule } from '../src/js/domain/recurrence.js';

const salary = {
  id: 'salary', kind: 'income', amount: 300000, description: 'Salary', category: '',
  anchor: '2026-01-15', frequency: 'monthly', paycheck: true
};

function schedule(ledger, input, today) {
  const expectedVersion = ledger.schedules.find(item => item.id === input.id)?.version ?? null;

  return { ...changeSchedule(ledger, { ...input, expectedVersion }, today), revision: ledger.revision + 1 };
}

test('without repeating income, bills are reserved for the next 30 days', () => {
  assert.deepEqual(reservationWindow(emptyLedger(), '2026-01-10'), { through: '2026-02-09', hasPayday: false });

  const rent = schedule(emptyLedger(), { ...salary, kind: 'expense', category: 'Housing', paycheck: false }, '2026-01-10');

  assert.deepEqual(reservationWindow(rent, '2026-01-10'), { through: '2026-02-09', hasPayday: false });
});

test('the next repeating income date ends the window, and on payday the window runs to the following one', () => {
  const ledger = schedule(emptyLedger(), salary, '2026-01-01');

  assert.deepEqual(reservationWindow(ledger, '2026-01-10'), { through: '2026-01-15', hasPayday: true });
  assert.deepEqual(reservationWindow(ledger, '2026-01-15'), { through: '2026-02-15', hasPayday: true });
  assert.deepEqual(reservationWindow(ledger, '2026-01-16'), { through: '2026-02-15', hasPayday: true });
});

test('the window ignores unreceived paychecks and uses the schedule dates after today', () => {
  const ledger = schedule(emptyLedger(), salary, '2026-01-01');
  const view = deriveLedger(ledger, '2026-03-02');

  assert.equal(view.pending.filter(entry => entry.date < '2026-03-02').length, 2);
  assert.equal(view.through, '2026-03-15');
});

test('the earliest active repeating income wins, with or without the old paycheck flag, and paused or ended ones fall back', () => {
  let ledger = schedule(emptyLedger(), salary, '2026-01-01');

  ledger = schedule(ledger, { ...salary, id: 'contract', anchor: '2026-01-05', frequency: 'biweekly' }, '2026-01-01');

  assert.equal(reservationWindow(ledger, '2026-01-06').through, '2026-01-15');
  assert.equal(reservationWindow(ledger, '2026-01-16').through, '2026-01-19');

  ledger = schedule(ledger, { ...salary, id: 'contract', anchor: '2026-01-05', frequency: 'biweekly', paused: true }, '2026-01-16');
  assert.equal(reservationWindow(ledger, '2026-01-16').through, '2026-02-15');

  ledger = schedule(ledger, { ...salary, endsOn: '2026-01-31' }, '2026-01-16');
  assert.deepEqual(reservationWindow(ledger, '2026-01-16'), { through: '2026-02-15', hasPayday: false });

  ledger = schedule(emptyLedger(), { ...salary, paycheck: false }, '2026-01-01');
  assert.deepEqual(reservationWindow(ledger, '2026-01-20'), { through: '2026-02-15', hasPayday: true });
});

test('only an income schedule can be a paycheck', () => {
  assert.throws(() => schedule(emptyLedger(), { ...salary, kind: 'expense', category: 'Housing' }, '2026-01-01'), /Only income/);
  assert.throws(() => schedule(emptyLedger(), { ...salary, paycheck: 'yes' }, '2026-01-01'), /Only income/);
});

test('settings no longer carry a payday, and older stored settings drop it on the next change', () => {
  const stored = { ...emptyLedger(), settings: { ...emptyLedger().settings, payday: '2026-01-05', paydayCadence: 'monthly' } };

  assert.deepEqual(Object.keys(settingsDetails(stored.settings)), ['currency', 'openingBalance', 'theme']);

  const changed = changeSettings(stored, { ...stored.settings, theme: 'dark' }, stored.settings);

  assert.deepEqual(changed.settings, { currency: 'USD', openingBalance: 0, theme: 'dark' });
});

test('backups round-trip the paycheck flag and older backups import without a payday', () => {
  const ledger = schedule(emptyLedger(), salary, '2026-01-01');
  const json = JSON.parse(exportBackup(ledger));

  assert.equal(json.version, 8);
  assert.equal(json.ledger.settings.payday, undefined);
  assert.equal(replaceLedger(emptyLedger(), parseBackup(JSON.stringify(json))).schedules[0].paycheck, true);

  const [saved] = json.ledger.schedules;

  delete saved.paycheck;
  delete saved.periods[0].paycheck;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);

  json.version = 3;
  json.ledger.settings = { ...json.ledger.settings, payday: '2026-01-05', paydayCadence: 'monthly' };
  const legacy = replaceLedger(emptyLedger(), parseBackup(JSON.stringify(json)));

  assert.equal(legacy.schedules[0].paycheck, false);
  assert.deepEqual(Object.keys(legacy.settings), ['currency', 'openingBalance', 'theme']);

  json.version = 1;
  delete json.ledger.settings.paydayCadence;
  assert.doesNotThrow(() => parseBackup(JSON.stringify(json)));
});
