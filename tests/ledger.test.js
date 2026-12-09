import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { changeSettings, deleteEntry, deriveLedger, renameTag, saveEntry, settleEntry, undoSettle } from '../src/js/domain/ledger.js';
import { formatMoney, moneyInput, parseMoney, typedMoney } from '../src/js/domain/money.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry } from '../src/js/domain/recurrence.js';
import { withTags } from '../src/js/state/view-state.js';

const today = '2026-01-10';
const details = { kind: 'expense', description: '', category: '', amount: 100 };

function add(ledger, id, amount, date, kind = 'expense') {
  return saveEntry(ledger, { ...details, id, amount, date, kind, expectedVersion: null }, today);
}

test('cash carries income, holds bills to the end of the month whatever the payday, and exposes a shortfall', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 500 };

  ledger = changeSchedule(ledger, {
    id: 'pay', kind: 'income', amount: 4000, description: '', category: '', anchor: '2026-01-15', frequency: 'monthly', paycheck: true, expectedVersion: null
  }, today);

  ledger = add(ledger, 'salary', 500, today, 'income');
  ledger = add(ledger, 'coffee', 200, '2026-01-09');
  ledger = add(ledger, 'overdue-tomorrow', 600, '2026-01-11');
  ledger = add(ledger, 'on-payday', 500, '2026-01-15');
  ledger = add(ledger, 'later', 900, '2026-01-16');
  const later = deriveLedger(ledger, '2026-01-12');

  assert.equal(later.cash, 800n);
  assert.equal(later.reserved, 2000n);
  assert.equal(later.available, -1200n);
  assert.deepEqual(later.pending.filter(entry => !entry.seriesId).map(entry => entry.id), ['overdue-tomorrow', 'on-payday', 'later']);
  assert.equal(deriveLedger(ledger, '2026-01-16').through, '2026-02-15');
});

test('without a payday, bills are held through the last day of this month', () => {
  let ledger = emptyLedger();

  ledger = add(ledger, 'included', 21, '2026-01-31');
  ledger = add(ledger, 'excluded', 20, '2026-02-01');
  assert.equal(deriveLedger(ledger, today).available, -21n);
  assert.equal(deriveLedger(emptyLedger(), today).available, 0n);
});

test('settlement records the actual amount and date once, releasing the entire estimate', () => {
  let ledger = emptyLedger();

  ledger.settings.openingBalance = 500;
  ledger = add(ledger, 'electricity', 200, '2026-01-11');
  const bill = findEntry(ledger, 'electricity');
  const input = { id: bill.id, expectedVersion: bill.version, amount: 160, date: today };

  assert.equal(deriveLedger(ledger, today).available, 300n);
  assert.throws(() => settleEntry(ledger, { ...input, date: '2026-01-11' }, today), /on or before today/);
  const paid = settleEntry(ledger, input, today);

  assert.equal(settleEntry(paid, { ...input, amount: 250 }, today), paid);
  assert.equal(paid.entries.length, 1);
  assert.equal(paid.entries[0].date, '2026-01-11');
  assert.equal(paid.entries[0].settledOn, today);
  assert.equal(deriveLedger(paid, today).available, 340n);
  assert.equal(deriveLedger(paid, today).reserved, 0n);
});

test('rescheduling an unpaid bill into the past keeps it unpaid and edits reject a stale version', () => {
  let ledger = add(emptyLedger(), 'due', 200, '2026-01-11');
  const bill = findEntry(ledger, 'due');
  const input = { ...bill, expectedVersion: bill.version, date: '2026-01-09' };

  ledger = saveEntry({ ...ledger, revision: 1 }, input, today);
  assert.equal(findEntry(ledger, 'due').status, 'pending');
  assert.throws(() => saveEntry(ledger, input, today), /changed in another tab/);
});

test('future income counts only after receipt', () => {
  const ledger = add(emptyLedger(), 'salary', 500, '2026-01-11', 'income');
  const salary = findEntry(ledger, 'salary');

  assert.equal(deriveLedger(ledger, '2026-01-12').cash, 0n);
  const received = settleEntry(ledger, { id: salary.id, expectedVersion: salary.version, amount: 450, date: today }, today);

  assert.equal(deriveLedger(received, today).cash, 450n);
});

test('currency settings and exact minor units', () => {
  const ledger = emptyLedger();

  assert.equal(parseMoney('0.29', 'USD'), 29);
  assert.equal(parseMoney('1,201', 'KWD'), 1201);
  assert.equal(parseMoney('-.05', 'USD', { signed: true }), -5);
  assert.equal(moneyInput(-5, 'USD'), '-0.05');
  assert.match(formatMoney(-5n, 'USD'), /-/);
  assert.match(formatMoney(9_007_199_254_740_993n, 'USD'), /\.93$/);
  assert.throws(() => parseMoney('1.5', 'JPY'), /whole amount/);
  assert.throws(() => parseMoney('0', 'USD'), /greater than zero/);
  const changed = changeSettings(ledger, { ...ledger.settings, currency: 'JPY' }, ledger.settings);

  assert.equal(changed.settings.currency, 'JPY');
  const withEntries = add(ledger, 'coffee', 100, today);

  assert.throws(() => changeSettings(withEntries, changed.settings, ledger.settings), /before recording amounts/);
});

test('an opening balance edit rejects a concurrent change to currency', () => {
  const ledger = emptyLedger();
  const expected = ledger.settings;
  const changed = changeSettings(ledger, { ...expected, currency: 'JPY' }, expected);

  assert.throws(() => changeSettings(changed, { ...expected, openingBalance: 500 }, expected), /currency changed/);
});

test('deleting a one-time entry restores cash or reservations and ignores a committed retry', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  ledger = { ...add(ledger, 'typo', 700, '2026-01-09'), revision: 1 };
  ledger = { ...add(ledger, 'bill', 300, '2026-01-20'), revision: 2 };
  assert.equal(deriveLedger(ledger, today).available, 0n);
  const typo = findEntry(ledger, 'typo');

  ledger = { ...deleteEntry(ledger, { id: 'typo', expectedVersion: typo.version }), revision: 3 };
  const bill = findEntry(ledger, 'bill');

  ledger = { ...deleteEntry(ledger, { id: 'bill', expectedVersion: bill.version }), revision: 4 };
  assert.deepEqual(deriveLedger(ledger, today), { ...deriveLedger(emptyLedger(), today), cash: 1000n, available: 1000n });
  assert.equal(deleteEntry(ledger, { id: 'typo', expectedVersion: typo.version }), ledger);
});

test('deleting checks the version and leaves recurring occurrences to Skip', () => {
  let ledger = { ...add(emptyLedger(), 'lunch', 100, today), revision: 1 };

  assert.throws(() => deleteEntry(ledger, { id: 'lunch', expectedVersion: 99 }), /changed in another tab/);
  ledger = { ...changeSchedule(ledger, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-15', frequency: 'monthly', expectedVersion: null }, today), revision: 2 };
  const gym = findEntry(ledger, 'r:gym:2026-01-15');

  assert.throws(() => deleteEntry(ledger, { id: gym.id, expectedVersion: gym.version }), /recurring/);
});

test('deleting a schedule removes unpaid occurrences and keeps recorded payments as one-time entries', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  const gym = { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: 'Health', anchor: '2026-01-05', frequency: 'weekly', expectedVersion: null };

  ledger = { ...changeSchedule(ledger, gym, '2026-01-05'), revision: 1 };
  const first = findEntry(ledger, 'r:gym:2026-01-05');

  ledger = { ...settleEntry(ledger, { id: first.id, expectedVersion: first.version, amount: 50, date: '2026-01-05' }, today), revision: 2 };
  const edited = findEntry(ledger, 'r:gym:2026-01-12');

  ledger = { ...saveEntry(ledger, { ...edited, expectedVersion: edited.version, amount: 60 }, today), revision: 3 };
  const schedule = ledger.schedules[0];

  ledger = { ...deleteSchedule(ledger, { id: 'gym', expectedVersion: schedule.version }), revision: 4 };
  assert.deepEqual(ledger.schedules, []);

  assert.deepEqual(ledger.entries.map(({ id, seriesId, occurrenceOn, settledOn, description }) => ({ id, seriesId, occurrenceOn, settledOn, description })),
    [{ id: 'gym-2026-01-05', seriesId: null, occurrenceOn: null, settledOn: '2026-01-05', description: 'Gym' }]);

  const view = deriveLedger(ledger, today);

  assert.equal(view.cash, 950n);
  assert.equal(view.reserved, 0n);
  assert.equal(view.pending.length, 0);
  assert.doesNotThrow(() => parseBackup(exportBackup(ledger)));
  assert.equal(deleteSchedule(ledger, { id: 'gym', expectedVersion: schedule.version }), ledger);
});

test('undoing a payment restores the bill exactly as it was before it was settled', () => {
  let ledger = emptyLedger();

  ledger.settings = { ...ledger.settings, openingBalance: 1000 };
  ledger = { ...changeSchedule(ledger, { id: 'gym', kind: 'expense', amount: 50, description: 'Gym', category: '', anchor: '2026-01-12', frequency: 'weekly', expectedVersion: null }, today), revision: 1 };
  ledger = { ...add(ledger, 'phone', 30, '2026-01-14'), revision: 2 };
  const edited = findEntry(ledger, 'r:gym:2026-01-19');

  ledger = { ...saveEntry(ledger, { ...edited, expectedVersion: edited.version, amount: 70 }, today), revision: 3 };
  const before = deriveLedger(ledger, today);

  for (const id of ['r:gym:2026-01-12', 'phone', 'r:gym:2026-01-19']) {
    const previous = findEntry(ledger, id);
    const stored = ledger.entries.some(entry => entry.id === id);
    const paid = { ...settleEntry(ledger, { id, expectedVersion: previous.version, amount: previous.amount, date: today }, today), revision: ledger.revision + 1 };
    const posted = findEntry(paid, id);

    assert.equal(posted.status, 'posted');
    const undone = { ...undoSettle(paid, { id, expectedVersion: posted.version, previous, stored }), revision: paid.revision + 1 };
    const after = deriveLedger(undone, today);

    assert.deepEqual([after.cash, after.reserved], [before.cash, before.reserved]);
    assert.deepEqual({ ...findEntry(undone, id), version: 0 }, { ...previous, version: 0 });
    assert.equal(undoSettle(undone, { id, expectedVersion: posted.version, previous, stored }), undone);
  }
});

test('undoing a payment refuses a payment that changed in another tab', () => {
  let ledger = { ...add(emptyLedger(), 'phone', 30, '2026-01-14'), revision: 1 };
  const previous = findEntry(ledger, 'phone');

  ledger = { ...settleEntry(ledger, { id: 'phone', expectedVersion: previous.version, amount: 30, date: today }, today), revision: 2 };
  const posted = findEntry(ledger, 'phone');

  ledger = { ...saveEntry(ledger, { ...posted, expectedVersion: posted.version, amount: 35, date: today }, today), revision: 3 };
  assert.throws(() => undoSettle(ledger, { id: 'phone', expectedVersion: posted.version, previous, stored: true }), /changed in another tab/);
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
  let ledger = emptyLedger();

  ledger.settings.openingBalance = 1000;
  ledger = add(ledger, 'first', 100, '2026-01-11');
  ledger = add(ledger, 'second', 100, '2026-01-12');
  ledger = add(ledger, 'third', 100, '2026-01-13');

  const pay = (id, date) => {
    const entry = findEntry(ledger, id);

    ledger = settleEntry(ledger, { id, expectedVersion: entry.version, amount: 100, date }, today);
    ledger = { ...ledger, revision: ledger.revision + 1 };
  };

  pay('first', '2026-01-08');
  pay('second', '2026-01-09');
  pay('third', '2026-01-08');

  assert.deepEqual(deriveLedger(ledger, today).history.map(entry => entry.id), ['second', 'third', 'first']);
});

test('saving settings that match what the form opened with changes nothing, even after another tab edited them', () => {
  const ledger = emptyLedger();
  const same = { ...ledger.settings };

  assert.equal(changeSettings(ledger, same, same), ledger);

  const edited = { ...ledger, settings: { ...ledger.settings, theme: 'dark' } };

  assert.equal(changeSettings(edited, same, same), edited);
  assert.throws(() => changeSettings(edited, { ...same, theme: 'light' }, same), /changed in another tab/);
  assert.equal(changeSettings(edited, { ...same, openingBalance: 500 }, same).settings.theme, 'dark');
});

const pay = { id: 'pay', kind: 'income', amount: 200000, description: 'Pay', tags: [], anchor: '2026-01-02', frequency: 'biweekly', paycheck: true, expectedVersion: null };

test('paydays inside the month change nothing, and one after month end extends the hold to it', () => {
  let ledger = changeSchedule({ ...emptyLedger(), settings: { ...emptyLedger().settings, openingBalance: 100000 } }, pay, '2026-01-01');

  ledger = add(ledger, 'rent', 80000, '2026-01-16');
  ledger = add(ledger, 'phone', 3000, '2026-01-30');
  ledger = add(ledger, 'dinner', 5000, '2026-01-31');
  const onPayday = deriveLedger(ledger, '2026-01-16');

  assert.equal(onPayday.through, '2026-01-31');
  assert.equal(onPayday.reserved, 88000n);
  assert.equal(onPayday.available, 12000n);
  assert.deepEqual([deriveLedger(ledger, '2026-01-15').through, deriveLedger(ledger, '2026-01-15').reserved], ['2026-01-31', 88000n]);
  assert.equal(deriveLedger(ledger, '2026-01-17').reserved, 88000n);
  // On the 31st the next payday is Feb 13, after month end, so bills are held through it.
  assert.equal(deriveLedger(ledger, '2026-01-31').through, '2026-02-13');

  const rent = findEntry(ledger, 'rent');
  const settled = settleEntry(ledger, { id: 'rent', expectedVersion: rent.version, amount: 80000, date: '2026-01-16' }, '2026-01-16');

  assert.equal(deriveLedger(settled, '2026-01-17').reserved, 8000n);
});

test('a ledger that starts overdrawn reports the shortfall exactly', () => {
  let ledger = emptyLedger();

  ledger = changeSettings(ledger, { ...ledger.settings, openingBalance: -25000 }, ledger.settings);
  ledger = add(ledger, 'rent', 10000, '2026-01-20');
  const view = deriveLedger(ledger, today);

  assert.equal(view.cash, -25000n);
  assert.equal(view.reserved, 10000n);
  assert.equal(view.available, -35000n);
  assert.equal(formatMoney(Number(view.available), 'USD'), '-$350.00');
});

test('totals beyond the safe integer range stay exact', () => {
  const max = 999_999_999_999;
  const entry = index => ({
    id: `big-${index}`, kind: 'income', amount: max, description: '', tags: [], date: '2026-01-09', status: 'posted',
    settledOn: '2026-01-09', seriesId: null, occurrenceOn: null, version: 1
  });

  const ledger = { ...emptyLedger(), entries: Array.from({ length: 10_000 }, (_, index) => entry(index)) };
  const view = deriveLedger(ledger, today);

  assert.equal(view.cash, BigInt(max) * 10_000n);
  assert.ok(view.cash > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(formatMoney(view.cash, 'USD'), '$99,999,999,999,900.00');
});

test('a bill that two tabs edit is saved once and the second save is refused without losing the first', () => {
  const base = add(emptyLedger(), 'bill', 200, '2026-01-20');
  const opened = findEntry(base, 'bill');
  const first = saveEntry({ ...base, revision: 1 }, { ...opened, expectedVersion: opened.version, amount: 250 }, today);
  const second = { ...opened, expectedVersion: opened.version, amount: 999 };

  assert.throws(() => saveEntry({ ...first, revision: 2 }, second, today), /changed in another tab/);
  assert.equal(findEntry(first, 'bill').amount, 250);
  assert.equal(first.entries.length, 1);
});

test('a bill paid in one tab cannot be edited or paid again from a stale form in another', () => {
  const base = { ...add(emptyLedger(), 'bill', 200, '2026-01-12'), revision: 1 };
  const opened = findEntry(base, 'bill');
  const paid = { ...settleEntry(base, { id: 'bill', expectedVersion: opened.version, amount: 190, date: today }, today), revision: 2 };

  assert.throws(() => saveEntry(paid, { ...opened, expectedVersion: opened.version, amount: 300 }, today), /changed in another tab/);
  assert.equal(settleEntry(paid, { id: 'bill', expectedVersion: opened.version, amount: 300, date: today }, today), paid);
  assert.equal(findEntry(paid, 'bill').amount, 190);
});

test('settings saved from two stale forms: the second is refused only when it touches what the first changed', () => {
  const ledger = emptyLedger();
  const opened = { ...ledger.settings };
  const first = changeSettings(ledger, { ...opened, openingBalance: 5000 }, opened);

  assert.throws(() => changeSettings(first, { ...opened, openingBalance: 9000 }, opened), /changed in another tab/);
  assert.equal(first.settings.openingBalance, 5000);

  const both = changeSettings(first, { ...opened, theme: 'dark' }, opened);

  assert.deepEqual([both.settings.openingBalance, both.settings.theme], [5000, 'dark']);
});

test('the currency cannot change once an amount exists, from a stale form either', () => {
  const opened = { ...emptyLedger().settings };
  const ledger = add(emptyLedger(), 'lunch', 1200, today);

  assert.throws(() => changeSettings(ledger, { ...opened, currency: 'EUR' }, opened), /only before recording amounts/);
  assert.equal(changeSettings(emptyLedger(), { ...opened, currency: 'EUR' }, opened).settings.currency, 'EUR');
});

test('a new entry dated today posts at once, a future one waits, and a posted one cannot move into the future', () => {
  const posted = add(emptyLedger(), 'now', 500, today);
  const waiting = add(posted, 'later', 700, '2026-01-11');

  assert.equal(findEntry(waiting, 'now').status, 'posted');
  assert.equal(findEntry(waiting, 'later').status, 'pending');
  assert.equal(deriveLedger(waiting, today).cash, -500n);

  const entry = findEntry(waiting, 'now');

  assert.throws(() => saveEntry({ ...waiting, revision: 1 }, { ...entry, expectedVersion: entry.version, date: '2026-01-11' }, today), /future date/);
  assert.throws(() => saveEntry({ ...waiting, revision: 1 }, { ...entry, expectedVersion: entry.version, kind: 'income' }, today), /type of an existing entry/);
  assert.throws(() => saveEntry(waiting, { ...details, id: 'bad', expectedVersion: null, date: '2026-02-30' }, today), /valid date/);
  assert.throws(() => saveEntry(waiting, { ...details, id: 'now', expectedVersion: null, date: today }, today), /changed in another tab/);
});

test('editing the date of a recorded payment moves it in history but not the day it was due', () => {
  let ledger = add(emptyLedger(), 'bill', 500, '2026-01-12');
  const bill = findEntry(ledger, 'bill');

  ledger = { ...settleEntry(ledger, { id: 'bill', expectedVersion: bill.version, amount: 500, date: '2026-01-10' }, today), revision: 1 };
  const paid = findEntry(ledger, 'bill');

  ledger = saveEntry(ledger, { ...paid, expectedVersion: paid.version, date: '2026-01-08' }, today);

  assert.deepEqual([findEntry(ledger, 'bill').date, findEntry(ledger, 'bill').settledOn], ['2026-01-12', '2026-01-08']);
});

test('a payment needs a real positive amount and a date that has come', () => {
  const ledger = add(emptyLedger(), 'bill', 500, '2026-01-12');
  const { version } = findEntry(ledger, 'bill');

  for (const amount of [0, -5, 1.5, 1_000_000_000_000, '5']) {
    assert.throws(() => settleEntry(ledger, { id: 'bill', expectedVersion: version, amount, date: today }, today), /valid actual amount/, String(amount));
  }

  for (const date of ['2026-01-11', '2026-02-30', '']) {
    assert.throws(() => settleEntry(ledger, { id: 'bill', expectedVersion: version, amount: 500, date }, today), /on or before today/, date);
  }

  assert.throws(() => settleEntry(ledger, { id: 'ghost', expectedVersion: null, amount: 500, date: today }, today), /no longer available/);
});

test('renaming a tag to exactly the longest allowed name works, and one more character is refused', () => {
  const ledger = add(emptyLedger(), 'a', 100, today);
  const tagged = saveEntry(ledger, { ...findEntry(ledger, 'a'), expectedVersion: findEntry(ledger, 'a').version, tags: ['Car'] }, today);
  const name = 'x'.repeat(24);

  assert.deepEqual(renameTag(tagged, { from: 'car', to: name }).entries[0].tags, [name]);
  assert.throws(() => renameTag(tagged, { from: 'car', to: `${name}x` }), /at most 24/);
});

test('renaming into a tag an entry already has leaves it once, and a full ten-tag entry stays whole', () => {
  const tags = Array.from({ length: 10 }, (_, index) => `t${index}`);
  let ledger = saveEntry(emptyLedger(), { ...details, id: 'full', expectedVersion: null, date: today, tags }, today);

  ledger = renameTag(ledger, { from: 't3', to: 'T7' });
  assert.deepEqual(ledger.entries[0].tags, ['t0', 't1', 't2', 't7', 't4', 't5', 't6', 't8', 't9']);

  ledger = renameTag(ledger, { from: 't0', to: 'brand-new' });
  assert.equal(ledger.entries[0].tags.length, 9);
  assert.equal(ledger.entries[0].tags[0], 'brand-new');
});

test('renaming a tag in a chart that lists both tags leaves one row', () => {
  let ledger = saveEntry(emptyLedger(), { ...details, id: 'a', expectedVersion: null, date: today, tags: ['Dining', 'Takeout'] }, today);

  ledger = { ...ledger, charts: [...ledger.charts, { id: 'eat', name: 'Eating out', tags: ['Dining', 'Takeout', 'Cafe'], rest: 'other' }] };
  ledger = renameTag(ledger, { from: 'Takeout', to: 'dining' });

  assert.deepEqual(ledger.charts.find(chart => chart.id === 'eat').tags, ['Dining', 'Cafe']);
  assert.deepEqual(ledger.entries[0].tags, ['Dining']);
});

test('after a rename the Ledger tag filter finds the entries under the new name and none under the old', () => {
  let ledger = saveEntry(emptyLedger(), { ...details, id: 'a', expectedVersion: null, date: today, tags: ['Gas'] }, today);

  ledger = renameTag(ledger, { from: 'Gas', to: 'Fuel' });

  assert.deepEqual(withTags(ledger.entries, ['fuel']).map(entry => entry.id), ['a']);
  assert.deepEqual(withTags(ledger.entries, ['gas']), []);
});
