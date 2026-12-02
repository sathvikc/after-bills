import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, mergeBackup, parseBackup } from '../src/js/domain/backup.js';
import { changeSettings, deriveLedger, reservationWindow, saveEntry } from '../src/js/domain/ledger.js';
import { nextPayday } from '../src/js/domain/payday.js';
import { emptyLedger, settingsDetails } from '../src/js/domain/records.js';

test('weekly, two-week and 30-day paydays keep a fixed calendar interval across years', () => {
  assert.equal(nextPayday('2025-12-26', 'weekly', '2026-01-03'), '2026-01-09');
  assert.equal(nextPayday('2025-12-26', 'biweekly', '2026-01-09'), '2026-01-09');
  assert.equal(nextPayday('2025-12-26', 'biweekly', '2026-01-10'), '2026-01-23');
  assert.equal(nextPayday('2026-01-06', 'every-30-days', '2026-02-06'), '2026-03-07');
  assert.equal(nextPayday('2026-01-06', 'weekly', '2026-01-01'), '2026-01-06');
  assert.equal(nextPayday('9999-12-29', 'weekly', '9999-12-30'), null);
});

test('monthly payroll uses the selected day, clamps short months, then returns to the anchor', () => {
  assert.equal(nextPayday('2026-01-01', 'monthly', '2026-01-02'), '2026-02-01');
  assert.equal(nextPayday('2026-01-06', 'monthly', '2026-02-06'), '2026-02-06');
  assert.equal(nextPayday('2026-01-06', 'monthly', '2026-02-07'), '2026-03-06');
  assert.equal(nextPayday('2024-01-31', 'monthly', '2024-02-27'), '2024-02-29');
  assert.equal(nextPayday('2024-01-31', 'monthly', '2024-03-01'), '2024-03-31');
  assert.equal(nextPayday('9999-11-29', 'monthly', '9999-12-30'), null);
});

test('on payday, reservations cover bills through the following payday', () => {
  let ledger = emptyLedger();
  ledger.settings = { ...ledger.settings, payday: '2026-01-05', paydayCadence: 'biweekly', openingBalance: 1000 };
  for (const [id, date] of [['previous', '2026-01-04'], ['payday', '2026-01-05'], ['later', '2026-01-06']]) {
    ledger = saveEntry(ledger, { id, date, amount: 100, kind: 'expense', category: '', description: '', expectedVersion: null }, '2026-01-01');
  }
  const onPayday = deriveLedger(ledger, '2026-01-05');
  assert.equal(onPayday.through, '2026-01-19');
  assert.equal(onPayday.reserved, 300n);
  assert.equal(onPayday.cash, 1000n);
  assert.equal(deriveLedger(ledger, '2026-01-04').through, '2026-01-05');
  assert.equal(deriveLedger(ledger, '2026-01-04').reserved, 200n);
  assert.equal(deriveLedger(ledger, '2026-01-06').reserved, 300n);
  assert.deepEqual(reservationWindow({ payday: '2026-01-05' }, '2026-01-06'), { through: '2026-02-05', hasPayday: false });
  assert.deepEqual(reservationWindow({ payday: '2026-01-05' }, '2026-01-05'), { through: '2026-02-04', hasPayday: false });
  assert.deepEqual(reservationWindow({ payday: '2026-01-05' }, '2026-01-04'), { through: '2026-01-05', hasPayday: true });
});

test('settings treat a payday and cadence as one rule when another tab makes a change', () => {
  const ledger = emptyLedger();
  const expected = { ...ledger.settings, payday: '2026-01-05' };
  const previous = { ...ledger, settings: expected };
  const changed = changeSettings(previous, { ...expected, paydayCadence: 'weekly' }, expected);
  assert.throws(() => changeSettings(changed, { ...expected, payday: '2026-01-12' }, expected), /changed in another tab/);
  assert.throws(() => settingsDetails({ ...ledger.settings, paydayCadence: 'biweekly' }), /Enter a payday/);
  assert.throws(() => settingsDetails({ ...expected, paydayCadence: 'sometimes' }), /valid payday cadence/);
});

test('v1 backups preserve one-time payday dates, and v2 backups round-trip a recurring rule', () => {
  const ledger = emptyLedger();
  const json = JSON.parse(exportBackup(ledger));
  json.version = 1;
  delete json.ledger.settings.paydayCadence;
  json.ledger.settings.payday = '2026-01-06';
  assert.equal(parseBackup(JSON.stringify(json)).settings.paydayCadence, 'once');
  json.version = 2;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);
  json.ledger.settings.paydayCadence = 'monthly';
  const restored = mergeBackup(ledger, parseBackup(JSON.stringify(json)));
  assert.equal(restored.settings.paydayCadence, 'monthly');
  assert.equal(restored.settings.payday, '2026-01-06');
  const local = { ...ledger, settings: { ...ledger.settings, payday: '2026-01-05' } };
  assert.equal(mergeBackup(local, parseBackup(JSON.stringify(json))), local);
});
