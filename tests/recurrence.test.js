import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup } from '../src/js/domain/backup.js';
import { addDays, isDate, localToday } from '../src/js/domain/dates.js';
import { changeFromOccurrence, deriveLedger, repeatEntry, saveEntry, settleEntry, skipEntry } from '../src/js/domain/ledger.js';
import { emptyLedger } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findEntry, nextPayday, occurrenceDates, scheduledEntries } from '../src/js/domain/recurrence.js';

const details = { id: 'rent', kind: 'expense', amount: 100, description: 'Rent', category: 'Housing', anchor: '2024-01-31', frequency: 'monthly' };

function change(ledger, input, date) {
  const expectedVersion = ledger.schedules.find(series => series.id === input.id)?.version ?? null;

  return { ...changeSchedule(ledger, { ...input, expectedVersion }, date), revision: ledger.revision + 1 };
}

test('calendar arithmetic preserves the 31st and handles leap years and local dates', () => {
  const ledger = change(emptyLedger(), details, '2024-01-10');

  assert.deepEqual(scheduledEntries(ledger, '2024-04-30').map(entry => entry.date), [
    '2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31'
  ]);

  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('0001-01-01'), true);
  assert.equal(addDays('2026-03-07', 3), '2026-03-10');
  assert.equal(localToday(new Date(2026, 2, 9, 23, 59)), '2026-03-09');
});

test('weekly catches up after time away and retains stable edited and skipped identities', () => {
  let ledger = change(emptyLedger(), { ...details, anchor: '2026-01-01', frequency: 'weekly' }, '2026-01-01');
  const today = '2026-01-20';
  const first = findEntry(ledger, 'r:rent:2026-01-01');
  const second = findEntry(ledger, 'r:rent:2026-01-08');

  ledger = { ...saveEntry(ledger, { ...first, expectedVersion: first.version, date: '2026-01-02', amount: 120 }, today), revision: 2 };
  ledger = { ...skipEntry(ledger, { id: second.id, expectedVersion: second.version }), revision: 3 };
  const pending = deriveLedger(ledger, today).pending;

  assert.equal(pending[0].id, first.id);
  assert.equal(pending[0].date, '2026-01-02');
  assert.equal(pending[0].amount, 120);
  assert.equal(pending[1].date, '2026-01-15');
  assert.equal(pending.some(entry => entry.id === second.id), false);
  assert.equal(skipEntry(ledger, { id: second.id, expectedVersion: second.version }), ledger);
  assert.equal(new Set(pending.map(entry => entry.id)).size, pending.length);
});

test('schedule edits preserve paid history and overdue bills, and pause/resume preserves cadence', () => {
  let ledger = change(emptyLedger(), details, '2024-01-10');
  const paidId = 'r:rent:2024-01-31';
  const next = findEntry(ledger, paidId);

  ledger = { ...settleEntry(ledger, { id: paidId, expectedVersion: next.version, amount: 90, date: '2024-01-31' }, '2024-01-31'), revision: 2 };
  ledger = change(ledger, { ...details, amount: 130 }, '2024-03-15');
  assert.equal(findEntry(ledger, paidId).amount, 90);
  assert.equal(findEntry(ledger, 'r:rent:2024-02-29').amount, 100);
  assert.equal(findEntry(ledger, 'r:rent:2024-03-31').amount, 130);
  ledger = change(ledger, { ...details, paused: true, amount: 130 }, '2024-03-20');
  ledger = change(ledger, { ...details, amount: 130 }, '2024-05-10');
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
  assert.equal(findEntry(ledger, 'r:rent:2024-05-31').amount, 130);
  assert.equal(findEntry(ledger, 'r:rent:2024-02-30'), null);
});

test('far-future schedules still expose their next occurrence', () => {
  const ledger = change(emptyLedger(), { ...details, anchor: '2028-01-31' }, '2026-01-01');

  assert.deepEqual(deriveLedger(ledger, '2026-01-01').pending.map(entry => entry.date), ['2028-01-31']);
  assert.equal(deriveLedger(ledger, '2026-01-01').cash, 0n);
});

test('skipping a far-future occurrence exposes the next one', () => {
  const today = '2026-01-01';
  const ledger = change(emptyLedger(), { ...details, anchor: '2028-01-31' }, today);
  const first = findEntry(ledger, 'r:rent:2028-01-31');
  const afterSkip = skipEntry(ledger, { id: first.id, expectedVersion: first.version });

  assert.deepEqual(deriveLedger(afterSkip, today).pending.map(entry => entry.date), ['2028-02-29']);
});

test('an installment reserves through its inclusive end date and a subscription keeps repeating', () => {
  const today = '2024-01-10';
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-03-31' };
  let ledger = change(emptyLedger(), installment, today);

  ledger = change(ledger, { ...details, id: 'membership', category: 'Subscriptions' }, today);

  assert.deepEqual(scheduledEntries(ledger, '2024-04-30')
    .filter(entry => entry.seriesId === installment.id).map(entry => entry.date),
  ['2024-01-31', '2024-02-29', '2024-03-31']);

  assert.deepEqual(findEntry(ledger, 'r:rent:2024-03-31').tags, ['EMI']);
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
  assert.deepEqual(findEntry(ledger, 'r:membership:2024-04-30').tags, ['Subscriptions']);
  assert.equal(deriveLedger(ledger, '2024-04-15').reserved, 700n);
  assert.throws(() => change(ledger, { ...installment, endsOn: '2024-01-01' }, today), /on or after the first date/);
});

test('shortening an installment preserves a posted payment and keeps older unpaid dates', () => {
  const installment = { ...details, category: 'Installments (EMI)', endsOn: '2024-05-31' };
  let ledger = change(emptyLedger(), installment, '2024-01-10');
  const first = findEntry(ledger, 'r:rent:2024-01-31');

  ledger = { ...settleEntry(ledger, {
    id: first.id, expectedVersion: first.version, amount: 90, date: '2024-01-31'
  }, '2024-01-31'), revision: 2 };

  ledger = change(ledger, { ...installment, endsOn: '2024-03-31' }, '2024-03-12');
  assert.equal(findEntry(ledger, first.id).status, 'posted');
  assert.equal(findEntry(ledger, 'r:rent:2024-02-29').status, 'pending');
  assert.equal(findEntry(ledger, 'r:rent:2024-03-31').status, 'pending');
  assert.equal(findEntry(ledger, 'r:rent:2024-04-30'), null);
});

test('a new schedule with a past first date starts generating today and keeps its day of the month', () => {
  const ledger = change(emptyLedger(), { ...details, anchor: '2024-01-31' }, '2026-03-10');
  const view = deriveLedger(ledger, '2026-03-10');

  assert.deepEqual(view.pending.map(entry => entry.date).slice(0, 2), ['2026-03-31', '2026-04-30']);
  assert.equal(view.reserved, 100n);
  assert.equal(findEntry(ledger, 'r:rent:2026-02-28'), null);
});

test('an every-2-weeks schedule matches a biweekly paycheck', () => {
  const paycheck = { ...details, id: 'pay', kind: 'income', category: '', anchor: '2026-01-02', frequency: 'biweekly' };
  let ledger = change(emptyLedger(), paycheck, '2026-01-01');

  assert.deepEqual(scheduledEntries(ledger, '2026-02-13').map(entry => entry.date), ['2026-01-02', '2026-01-16', '2026-01-30', '2026-02-13', '2026-02-27']);
  assert.equal(findEntry(ledger, 'r:pay:2026-01-09'), null);
  assert.equal(findEntry(ledger, 'r:pay:2026-01-16').kind, 'income');
  ledger = change(ledger, { ...paycheck, amount: 200 }, '2026-01-20');

  assert.deepEqual(deriveLedger(ledger, '2026-01-20').pending.map(entry => [entry.date, entry.amount]).slice(0, 3),
    [['2026-01-02', 100], ['2026-01-16', 100], ['2026-01-30', 200]]);

  assert.equal(parseBackup(exportBackup(ledger)).schedules[0].frequency, 'biweekly');
});

test('a new schedule can record its first date as paid, once, without a pending copy', () => {
  const base = { id: 'rent', expectedVersion: null, kind: 'expense', amount: 1500, description: 'Rent', category: 'Housing', frequency: 'monthly', tags: ['Home'] };
  const past = changeSchedule(emptyLedger(), { ...base, anchor: '2026-04-01', recordFirst: true }, '2026-04-10');
  const [first] = past.entries;

  assert.deepEqual([first.id, first.status, first.settledOn, first.seriesId, first.tags], ['r:rent:2026-04-01', 'posted', '2026-04-01', 'rent', ['Housing', 'Home']]);
  assert.equal(deriveLedger(past, '2026-04-10').cash, -1500n);
  assert.equal(findEntry(past, 'r:rent:2026-05-01').status, 'pending');

  const today = changeSchedule(emptyLedger(), { ...base, anchor: '2026-04-10', recordFirst: true }, '2026-04-10');

  assert.equal(scheduledEntries(today, '2026-04-30').filter(entry => entry.occurrenceOn === '2026-04-10').length, 1);
  assert.equal(findEntry(today, 'r:rent:2026-04-10').status, 'posted');

  const edited = changeSchedule(past, { ...base, amount: 1600, anchor: '2026-04-01', recordFirst: true, expectedVersion: past.schedules[0].version }, '2026-04-12');

  assert.equal(edited.entries.length, 1);
  assert.throws(() => changeSchedule(emptyLedger(), { ...base, anchor: '2026-05-01', recordFirst: true }, '2026-04-10'), /on or before today/);
  assert.equal(deleteSchedule(past, { id: 'rent', expectedVersion: past.schedules[0].version }).entries[0].status, 'posted');
});

test('a one-time entry becomes a schedule in one change, recording its first date when asked', () => {
  const today = '2026-12-04';
  const paid = saveEntry(emptyLedger(), { id: 'gas', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], date: '2026-12-01' }, today);
  const entry = paid.entries[0];
  const schedule = { id: 'gas-monthly', expectedVersion: null, kind: 'expense', amount: 4200, description: 'Gas', tags: ['Utilities'], anchor: '2026-12-01', frequency: 'monthly', endsOn: null };

  const recorded = repeatEntry(paid, { id: 'gas', expectedVersion: entry.version }, { ...schedule, recordFirst: true }, today);

  assert.equal(recorded.entries.some(item => item.id === 'gas'), false);
  assert.deepEqual(recorded.entries.map(item => [item.date, item.status, item.seriesId]), [['2026-12-01', 'posted', 'gas-monthly']]);
  assert.equal(deriveLedger(recorded, today).cash, deriveLedger(paid, today).cash);

  const unpaid = repeatEntry(paid, { id: 'gas', expectedVersion: entry.version }, { ...schedule, anchor: '2026-12-20' }, today);

  assert.deepEqual(unpaid.entries, []);
  assert.equal(scheduledEntries(unpaid, today)[0].date, '2026-12-20');
  assert.throws(() => repeatEntry(paid, { id: 'gone', expectedVersion: 1 }, schedule, today), /deleted in another tab/);
  assert.throws(() => repeatEntry(paid, { id: 'gas', expectedVersion: entry.version + 1 }, schedule, today));
});

test('autopay occurrences read as paid from their date, and turning it off keeps earlier dates paid', () => {
  const netflix = { id: 'tv', kind: 'expense', amount: 1549, description: 'Netflix', tags: ['Subscriptions'], anchor: '2026-10-06', frequency: 'monthly', autopay: true };
  let ledger = change(emptyLedger(), netflix, '2026-10-01');

  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2026-12-05').status, 'posted');
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2026-12-05').settledOn, '2026-11-06');
  assert.equal(findEntry(ledger, 'r:tv:2026-12-06', '2026-12-05').status, 'pending');
  // Without today (the old behavior) nothing is paid automatically.
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06').status, 'pending');

  const view = deriveLedger(ledger, '2026-12-05');

  assert.deepEqual(view.history.map(entry => entry.date), ['2026-11-06', '2026-10-06']);
  assert.equal(view.pending[0].date, '2026-12-06');
  // Settling a paid autopay occurrence again changes nothing.
  assert.equal(settleEntry(ledger, { id: 'r:tv:2026-11-06', expectedVersion: 1, amount: 1549, date: '2026-12-05' }, '2026-12-05'), ledger);

  ledger = change(ledger, { ...netflix, autopay: false }, '2026-12-05');
  assert.equal(findEntry(ledger, 'r:tv:2026-11-06', '2027-01-10').status, 'posted');
  assert.equal(findEntry(ledger, 'r:tv:2027-01-06', '2027-01-10').status, 'pending');
  assert.equal(Object.hasOwn(ledger.schedules[0], 'autopay'), false);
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

test('deleting a schedule leaves unrelated one-time entries and other schedules alone', () => {
  const today = '2026-01-10';
  let ledger = saveEntry(emptyLedger(), { id: 'lunch', expectedVersion: null, kind: 'expense', amount: 100, date: '2026-01-20', description: '', category: '' }, today);

  ledger = change(ledger, { ...details, id: 'rent', anchor: '2026-01-15' }, today);
  ledger = change(ledger, { ...details, id: 'gym', anchor: '2026-01-16' }, today);

  const entries = scheduledEntries(ledger, '2026-03-01', today);
  const rent = ledger.schedules.find(schedule => schedule.id === 'rent');
  const result = deleteSchedule({ ...ledger, entries }, { id: 'rent', expectedVersion: rent.version });

  assert.ok(result.entries.some(entry => entry.id === 'lunch'));
  assert.ok(result.entries.some(entry => entry.seriesId === 'gym'));
  assert.ok(!result.entries.some(entry => entry.seriesId === 'rent'));
  assert.deepEqual(result.schedules.map(schedule => schedule.id), ['gym']);
  assert.equal(deleteSchedule(result, { id: 'rent', expectedVersion: rent.version }), result);
  assert.throws(() => deleteSchedule(ledger, { id: 'gym', expectedVersion: 99 }), /changed in another tab/);
});

const dates = (ledger, through, id) => scheduledEntries(ledger, through).filter(entry => entry.seriesId === id).map(entry => entry.date);

test('a weekly schedule runs straight through New Year and keeps its weekday', () => {
  const ledger = change(emptyLedger(), { ...details, id: 'bin', anchor: '2026-12-18', frequency: 'weekly' }, '2026-12-18');

  assert.deepEqual(dates(ledger, '2027-01-15', 'bin').slice(0, 5), ['2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15']);
  assert.equal(findEntry(ledger, 'r:bin:2027-01-01').status, 'pending');
  assert.equal(findEntry(ledger, 'r:bin:2026-12-31'), null);
});

test('an every-2-weeks schedule keeps its rhythm across both daylight-saving changes', () => {
  const spring = change(emptyLedger(), { ...details, id: 'pay', anchor: '2026-03-01', frequency: 'biweekly' }, '2026-03-01');
  const autumn = change(emptyLedger(), { ...details, id: 'pay', anchor: '2026-10-25', frequency: 'biweekly' }, '2026-10-25');

  assert.deepEqual(dates(spring, '2026-04-12', 'pay').slice(0, 4), ['2026-03-01', '2026-03-15', '2026-03-29', '2026-04-12']);
  assert.deepEqual(dates(autumn, '2026-11-22', 'pay').slice(0, 3), ['2026-10-25', '2026-11-08', '2026-11-22']);
  assert.equal(findEntry(autumn, 'r:pay:2026-11-01'), null);
});

test('a bill on the 31st, 30th or 29th lands on the last day of short months for a whole year and never drifts', () => {
  const walk = (anchor, id) => dates(change(emptyLedger(), { ...details, id, anchor }, anchor), '2027-01-31', id).slice(0, 13).map(date => date.slice(5));

  assert.deepEqual(walk('2026-01-31', 'a'), ['01-31', '02-28', '03-31', '04-30', '05-31', '06-30', '07-31', '08-31', '09-30', '10-31', '11-30', '12-31', '01-31']);
  assert.deepEqual(walk('2026-01-30', 'b'), ['01-30', '02-28', '03-30', '04-30', '05-30', '06-30', '07-30', '08-30', '09-30', '10-30', '11-30', '12-30', '01-30']);
  assert.deepEqual(walk('2026-01-29', 'c'), ['01-29', '02-28', '03-29', '04-29', '05-29', '06-29', '07-29', '08-29', '09-29', '10-29', '11-29', '12-29', '01-29']);
});

test('a bill on the 29th pays on February 29 in a leap year and on the 28th otherwise', () => {
  const ledger = change(emptyLedger(), { ...details, id: 'ins', anchor: '2027-01-29' }, '2027-01-29');
  const feb = dates(ledger, '2028-03-31', 'ins').filter(date => date.slice(5, 7) === '02');

  assert.deepEqual(feb, ['2027-02-28', '2028-02-29']);
});

test('an end date on an occurrence includes it, and the day before leaves it out', () => {
  const rent = { ...details, id: 'emi', anchor: '2026-01-15' };
  const on = change(emptyLedger(), { ...rent, endsOn: '2026-03-15' }, '2026-01-01');
  const before = change(emptyLedger(), { ...rent, endsOn: '2026-03-14' }, '2026-01-01');

  assert.deepEqual(dates(on, '2026-12-31', 'emi'), ['2026-01-15', '2026-02-15', '2026-03-15']);
  assert.deepEqual(dates(before, '2026-12-31', 'emi'), ['2026-01-15', '2026-02-15']);
  assert.equal(findEntry(on, 'r:emi:2026-04-15'), null);
});

test('paying a bill early, on its day or late each leave the next date untouched', () => {
  const bill = { ...details, id: 'phone', amount: 4000, anchor: '2026-01-10' };
  const ledger = change(emptyLedger(), bill, '2026-01-01');
  const pay = (id, date, today) => {
    const entry = findEntry(ledger, id, today);

    return { ...settleEntry(ledger, { id, expectedVersion: entry.version, amount: 4000, date }, today), revision: 1 };
  };

  for (const [paid, today] of [['2026-01-05', '2026-01-05'], ['2026-01-10', '2026-01-10'], ['2026-01-14', '2026-01-14']]) {
    const next = pay('r:phone:2026-01-10', paid, today);
    const view = deriveLedger(next, today);
    const entry = findEntry(next, 'r:phone:2026-01-10');

    assert.deepEqual([entry.status, entry.date, entry.settledOn], ['posted', '2026-01-10', paid], paid);
    assert.equal(view.cash, -4000n, paid);
    assert.equal(view.pending[0].date, '2026-02-10', paid);
    assert.equal(view.pending.filter(item => item.date === '2026-01-10').length, 0, paid);
  }
});

test('an unpaid bill stays overdue and reserved until it is paid late, then the next date takes over', () => {
  const ledger = change(emptyLedger(), { ...details, id: 'phone', amount: 4000, anchor: '2026-01-10' }, '2026-01-01');
  const open = deriveLedger(ledger, '2026-01-25');

  assert.deepEqual(open.pending.map(entry => entry.date).slice(0, 2), ['2026-01-10', '2026-02-10']);
  // Only the overdue January date falls in this month; February's is not held yet.
  assert.equal(open.reserved, 4000n);
  assert.equal(open.available, -4000n);

  const entry = findEntry(ledger, 'r:phone:2026-01-10');
  const late = { ...settleEntry(ledger, { id: entry.id, expectedVersion: entry.version, amount: 4000, date: '2026-01-25' }, '2026-01-25'), revision: 1 };
  const after = deriveLedger(late, '2026-01-25');

  assert.equal(after.pending[0].date, '2026-02-10');
  assert.equal(after.cash, -4000n);
  assert.equal(after.reserved, 0n);
  assert.equal(after.history[0].settledOn, '2026-01-25');
});

test('a bill paid before an edit to its schedule amount keeps its price and later dates take the new one', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'net', amount: 1000, anchor: '2026-01-05' }, '2026-01-01');
  const first = findEntry(ledger, 'r:net:2026-01-05');

  ledger = { ...settleEntry(ledger, { id: first.id, expectedVersion: first.version, amount: 1000, date: '2026-01-05' }, '2026-01-05'), revision: 2 };
  ledger = change(ledger, { ...details, id: 'net', amount: 1200, anchor: '2026-01-05' }, '2026-02-01');

  assert.equal(findEntry(ledger, 'r:net:2026-01-05').amount, 1000);
  assert.equal(findEntry(ledger, 'r:net:2026-02-05').amount, 1200);
  assert.equal(findEntry(ledger, 'r:net:2026-03-05').amount, 1200);
  assert.equal(deriveLedger(ledger, '2026-02-01').cash, -1000n);
});

test('raising an autopay amount leaves the payments already made at the old amount', () => {
  const sub = { ...details, id: 'sub', amount: 1000, anchor: '2026-01-05', autopay: true };
  let ledger = change(emptyLedger(), sub, '2026-01-01');

  ledger = change(ledger, { ...sub, amount: 1500 }, '2026-03-10');
  const view = deriveLedger(ledger, '2026-04-10');

  assert.deepEqual(view.history.map(entry => [entry.date, entry.amount]), [['2026-04-05', 1500], ['2026-03-05', 1000], ['2026-02-05', 1000], ['2026-01-05', 1000]]);
  assert.equal(view.cash, -4500n);
});

test('editing a schedule on the day one of its dates falls applies the new amount to that date', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'gym', amount: 3000, anchor: '2026-01-15' }, '2026-01-01');

  ledger = change(ledger, { ...details, id: 'gym', amount: 3500, anchor: '2026-01-15' }, '2026-01-15');

  assert.equal(findEntry(ledger, 'r:gym:2026-01-15').amount, 3500);
  assert.equal(findEntry(ledger, 'r:gym:2026-02-15').amount, 3500);
});

test('skipping one date leaves the dates around it alone and the skipped one can no longer be edited or paid', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'gym', anchor: '2026-01-15', frequency: 'monthly' }, '2026-01-01');
  const feb = findEntry(ledger, 'r:gym:2026-02-15');

  ledger = { ...skipEntry(ledger, { id: feb.id, expectedVersion: feb.version }), revision: 1 };

  assert.deepEqual(deriveLedger(ledger, '2026-01-20').pending.map(entry => entry.date).slice(0, 3), ['2026-01-15', '2026-03-15', '2026-04-15']);
  assert.equal(findEntry(ledger, feb.id).status, 'skipped');
  assert.equal(findEntry(ledger, 'r:gym:2026-03-15').status, 'pending');

  const { version } = findEntry(ledger, feb.id);

  assert.throws(() => saveEntry(ledger, { ...feb, expectedVersion: version, date: '2026-02-16' }, '2026-01-20'), /has been skipped/);
  assert.throws(() => settleEntry(ledger, { id: feb.id, expectedVersion: version, amount: 100, date: '2026-01-20' }, '2026-01-20'), /no longer available/);
});

test('a paid bill cannot be skipped, and a one-time bill cannot be skipped at all', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'gym', anchor: '2026-01-15' }, '2026-01-01');
  const jan = findEntry(ledger, 'r:gym:2026-01-15');

  ledger = { ...settleEntry(ledger, { id: jan.id, expectedVersion: jan.version, amount: 100, date: '2026-01-15' }, '2026-01-15'), revision: 1 };
  assert.throws(() => skipEntry(ledger, { id: jan.id, expectedVersion: findEntry(ledger, jan.id).version }), /Only an unpaid/);

  const once = saveEntry(ledger, { id: 'once', expectedVersion: null, kind: 'expense', amount: 100, date: '2026-02-01', description: '', tags: [] }, '2026-01-15');

  assert.throws(() => skipEntry(once, { id: 'once', expectedVersion: once.entries.find(entry => entry.id === 'once').version }), /Only an unpaid/);
});

test('income added one payment at a time never sets a payday', () => {
  const ledger = saveEntry(emptyLedger(), { id: 'gift', expectedVersion: null, kind: 'income', amount: 5000, date: '2026-02-01', description: 'Gift', tags: [] }, '2026-01-10');

  assert.equal(nextPayday(ledger, '2026-01-10'), null);
});

test('payday is the next date after today, so a payday today points to the following one', () => {
  const ledger = change(emptyLedger(), { ...details, id: 'pay', kind: 'income', anchor: '2026-01-15', frequency: 'biweekly' }, '2026-01-01');

  assert.equal(nextPayday(ledger, '2026-01-14'), '2026-01-15');
  assert.equal(nextPayday(ledger, '2026-01-15'), '2026-01-29');
  assert.equal(nextPayday(ledger, '2026-01-29'), '2026-02-12');
});

test('with a paycheck and a side income, payday is whichever comes first and moves as each is passed', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'pay', kind: 'income', anchor: '2026-01-15', frequency: 'monthly' }, '2026-01-01');

  ledger = change(ledger, { ...details, id: 'side', kind: 'income', anchor: '2026-01-05', frequency: 'weekly' }, '2026-01-01');

  assert.equal(nextPayday(ledger, '2026-01-01'), '2026-01-05');
  assert.equal(nextPayday(ledger, '2026-01-12'), '2026-01-15');
  assert.equal(nextPayday(ledger, '2026-01-15'), '2026-01-19');
});

test('a payday whose income was skipped does not end the reservation window', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'pay', kind: 'income', anchor: '2026-01-15', frequency: 'monthly' }, '2026-01-01');
  const payday = findEntry(ledger, 'r:pay:2026-01-15');

  ledger = { ...skipEntry(ledger, { id: payday.id, expectedVersion: payday.version }), revision: 1 };

  assert.equal(nextPayday(ledger, '2026-01-10'), '2026-02-15');
});

test('deleting a schedule on a day after payments keeps those payments in history and stops new dates', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'gym', amount: 2500, anchor: '2026-01-15' }, '2026-01-01');
  const jan = findEntry(ledger, 'r:gym:2026-01-15');

  ledger = { ...settleEntry(ledger, { id: jan.id, expectedVersion: jan.version, amount: 2500, date: '2026-01-15' }, '2026-01-20'), revision: 1 };
  ledger = { ...deleteSchedule(ledger, { id: 'gym', expectedVersion: ledger.schedules[0].version }), revision: 2 };
  const view = deriveLedger(ledger, '2026-03-01');

  assert.deepEqual(view.history.map(entry => [entry.id, entry.seriesId, entry.amount]), [['gym-2026-01-15', null, 2500]]);
  assert.deepEqual(view.pending, []);
  assert.equal(view.cash, -2500n);
});

test('pay already received early, or moved, sets the window by when pay is still expected', () => {
  let ledger = change(emptyLedger(), { ...details, id: 'pay', kind: 'income', anchor: '2026-01-15', frequency: 'monthly' }, '2026-01-01');
  const january = findEntry(ledger, 'r:pay:2026-01-15');
  const received = { ...settleEntry(ledger, { id: january.id, expectedVersion: january.version, amount: january.amount, date: '2026-01-09' }, '2026-01-09'), revision: 1 };

  // January's pay arrived on the 9th, so February's is the next one to wait for.
  assert.equal(nextPayday(received, '2026-01-10'), '2026-02-15');

  const moved = { ...saveEntry(ledger, { ...january, expectedVersion: january.version, date: '2026-01-13' }, '2026-01-10'), revision: 1 };

  assert.equal(nextPayday(moved, '2026-01-10'), '2026-01-13');

  // Moved earlier than tomorrow, it is overdue pay, not the next payday.
  const late = { ...saveEntry(ledger, { ...january, expectedVersion: january.version, date: '2026-01-08' }, '2026-01-07'), revision: 1 };

  assert.equal(nextPayday(late, '2026-01-10'), '2026-02-15');
});

test('a change from one upcoming date applies to it and every later date, and leaves earlier dates alone', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const ledger = change(emptyLedger(), gym, '2026-11-20');
  const today = '2026-12-07';
  const jan = findEntry(ledger, 'r:gym:2027-01-01', today);
  const edit = { id: jan.id, expectedVersion: jan.version, scheduleVersion: ledger.schedules[0].version, kind: 'expense', amount: 6500, description: 'Gym plus', tags: ['Health'], date: jan.date };
  const changed = { ...changeFromOccurrence(ledger, edit, today), revision: ledger.revision + 1 };
  const amounts = deriveLedger(changed, today).pending.filter(entry => entry.seriesId === 'gym').slice(0, 3).map(entry => [entry.date, entry.amount, entry.description]);

  assert.deepEqual(amounts, [['2026-12-01', 5000, 'Gym'], ['2027-01-01', 6500, 'Gym plus'], ['2027-02-01', 6500, 'Gym plus']]);
  assert.equal(changed.entries.length, 0);
  assert.deepEqual(changed.schedules[0].tags, ['Health']);
  assert.equal(changed.schedules[0].anchor, '2026-12-01');
  assert.throws(() => changeFromOccurrence(changed, edit, today), /another tab/);
});

test('a change from an overdue or moved date saves that date too and changes the schedule from today', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const ledger = change(emptyLedger(), gym, '2026-11-20');
  const today = '2026-12-07';
  const late = findEntry(ledger, 'r:gym:2026-12-01', today);
  const base = { id: late.id, expectedVersion: late.version, scheduleVersion: ledger.schedules[0].version, kind: 'expense', amount: 7000, description: 'Gym', tags: [] };
  const overdue = { ...changeFromOccurrence(ledger, { ...base, date: late.date }, today), revision: ledger.revision + 1 };
  const view = deriveLedger(overdue, today).pending.filter(entry => entry.seriesId === 'gym').slice(0, 2);

  assert.deepEqual(view.map(entry => [entry.date, entry.amount]), [['2026-12-01', 7000], ['2027-01-01', 7000]]);
  assert.equal(overdue.schedules[0].periods.at(-1).from, today);

  const jan = findEntry(ledger, 'r:gym:2027-01-01', today);
  const moved = changeFromOccurrence(ledger, { ...base, id: jan.id, expectedVersion: jan.version, date: '2027-01-05' }, today);

  assert.deepEqual(moved.entries.map(entry => [entry.id, entry.date, entry.amount, entry.status]), [['r:gym:2027-01-01', '2027-01-05', 7000, 'pending']]);
});

test('a change from one date is refused for a paused schedule and for a date already paid', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const ledger = change(emptyLedger(), gym, '2026-11-20');
  const today = '2026-12-07';
  const dec = findEntry(ledger, 'r:gym:2026-12-01', today);
  const edit = { id: dec.id, expectedVersion: dec.version, kind: 'expense', amount: 1, description: '', tags: [], date: dec.date };
  const paused = change(ledger, { ...gym, paused: true }, today);
  const paid = { ...settleEntry(ledger, { id: dec.id, expectedVersion: dec.version, amount: 5000, date: today }, today), revision: ledger.revision + 1 };

  assert.throws(() => changeFromOccurrence(paused, { ...edit, scheduleVersion: paused.schedules[0].version }, today), /running schedule/);
  assert.throws(() => changeFromOccurrence(paid, { ...edit, expectedVersion: dec.version, scheduleVersion: paid.schedules[0].version }, today), /another tab|no longer unpaid/);
  assert.throws(() => changeSchedule(ledger, { ...gym, expectedVersion: ledger.schedules[0].version, from: '2026-12-06' }, today), /today at the earliest/);
});

test('a change from a date already edited on its own saves that date too, and keeps the type and a running schedule', () => {
  const gym = { id: 'gym', kind: 'expense', amount: 5000, description: 'Gym', tags: [], anchor: '2026-12-01', frequency: 'monthly' };
  const ledger = change(emptyLedger(), gym, '2026-11-20');
  const today = '2026-12-07';
  const jan = findEntry(ledger, 'r:gym:2027-01-01', today);
  // January was changed on its own before, to 55.00.
  const edited = { ...saveEntry(ledger, { id: jan.id, expectedVersion: jan.version, kind: 'expense', amount: 5500, description: 'Gym', tags: [], date: jan.date }, today), revision: ledger.revision + 1 };
  const stored = edited.entries.find(entry => entry.id === jan.id);
  const input = { id: jan.id, expectedVersion: stored.version, scheduleVersion: edited.schedules[0].version, kind: 'expense', amount: 6000, description: 'Gym', tags: [], date: jan.date };
  const changed = { ...changeFromOccurrence(edited, input, today), revision: edited.revision + 1 };
  const dates = deriveLedger(changed, today).pending.filter(entry => entry.seriesId === 'gym').slice(0, 3).map(entry => [entry.date, entry.amount]);

  assert.deepEqual(dates, [['2026-12-01', 5000], ['2027-01-01', 6000], ['2027-02-01', 6000]]);
  assert.throws(() => changeFromOccurrence(edited, { ...input, kind: 'income' }, today), /type of an existing entry/);

  // Ended on Dec 1: that date is still unpaid, but the schedule no longer runs, so only this date can change.
  const ended = change(ledger, { ...gym, endsOn: '2026-12-01' }, today);
  const dec = findEntry(ended, 'r:gym:2026-12-01', today);

  assert.equal(dec.status, 'pending');
  assert.throws(() => changeFromOccurrence(ended, { ...input, id: dec.id, expectedVersion: dec.version, scheduleVersion: ended.schedules[0].version, date: dec.date }, today), /running schedule/);
});
