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

test('bills are held through the last day of this month, whatever income is scheduled', () => {
  const ledger = schedule(emptyLedger(), salary, '2026-01-01');

  assert.deepEqual(reservationWindow('2026-01-10'), { through: '2026-01-31' });
  assert.deepEqual(reservationWindow('2026-02-01'), { through: '2026-02-28' });
  assert.equal(deriveLedger(ledger, '2026-01-16').through, '2026-01-31');
  assert.equal(deriveLedger(emptyLedger(), '2024-02-10').through, '2024-02-29');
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
