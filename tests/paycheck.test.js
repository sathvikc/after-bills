import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceBook } from '../src/js/domain/backup.js';
import { changeSettings, deriveBook, reservationWindow } from '../src/js/domain/book.js';
import { emptyBook, settingsDetails } from '../src/js/domain/records.js';
import { changeSchedule } from '../src/js/domain/recurrence.js';
import { asVersion } from './legacy-backup.js';

const salary = {
  id: 'salary', kind: 'income', amount: 300000, description: 'Salary', category: '',
  anchor: '2026-01-15', frequency: 'monthly', paycheck: true
};

function schedule(book, input, today) {
  const expectedVersion = book.schedules.find(item => item.id === input.id)?.version ?? null;

  return { ...changeSchedule(book, { ...input, expectedVersion }, today), revision: book.revision + 1 };
}

test('bills are held through the last day of this month, whatever income is scheduled', () => {
  const book = schedule(emptyBook(), salary, '2026-01-01');

  assert.deepEqual(reservationWindow('2026-01-10'), { through: '2026-01-31' });
  assert.deepEqual(reservationWindow('2026-02-01'), { through: '2026-02-28' });
  assert.equal(deriveBook(book, '2026-01-16').through, '2026-01-31');
  assert.equal(deriveBook(emptyBook(), '2024-02-10').through, '2024-02-29');
});

test('only an income schedule can be a paycheck', () => {
  assert.throws(() => schedule(emptyBook(), { ...salary, kind: 'expense', category: 'Housing' }, '2026-01-01'), /Only income/);
  assert.throws(() => schedule(emptyBook(), { ...salary, paycheck: 'yes' }, '2026-01-01'), /Only income/);
});

test('settings no longer carry a payday, and older stored settings drop it on the next change', () => {
  const stored = { ...emptyBook(), settings: { ...emptyBook().settings, payday: '2026-01-05', paydayCadence: 'monthly' } };

  assert.deepEqual(Object.keys(settingsDetails(stored.settings)), ['currency', 'openingBalance', 'theme']);

  const changed = changeSettings(stored, { ...stored.settings, theme: 'dark' }, stored.settings);

  assert.deepEqual(changed.settings, { currency: 'USD', openingBalance: 0, theme: 'dark' });
});

test('backups round-trip the paycheck flag and older backups import without a payday', () => {
  const book = schedule(emptyBook(), salary, '2026-01-01');
  const json = JSON.parse(exportBackup(book));

  assert.equal(json.version, 10);
  assert.equal(json.book.settings.payday, undefined);
  assert.equal(replaceBook(emptyBook(), parseBackup(JSON.stringify(json))).schedules[0].paycheck, true);

  const [saved] = json.book.schedules;

  delete saved.paycheck;
  delete saved.periods[0].paycheck;
  assert.throws(() => parseBackup(JSON.stringify(json)), /invalid records/);

  const old = asVersion(json, 3);

  old.settings = { ...old.settings, payday: '2026-01-05', paydayCadence: 'monthly' };
  const legacy = replaceBook(emptyBook(), parseBackup(JSON.stringify(json)));

  assert.equal(legacy.schedules[0].paycheck, false);
  assert.deepEqual(Object.keys(legacy.settings), ['currency', 'openingBalance', 'theme']);

  asVersion(json, 1);
  delete old.settings.paydayCadence;
  assert.doesNotThrow(() => parseBackup(JSON.stringify(json)));
});
