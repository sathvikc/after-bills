import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, parseBackup, replaceBook } from '../src/js/domain/backup.js';
import { deleteTransaction, renameTag, saveTransaction, settleTransaction, skipTransaction, undoSettle } from '../src/js/domain/book.js';
import { changedFields, RECORD_HISTORY_LIMIT, recordChanges, recordHistory } from '../src/js/domain/history.js';
import { emptyBook } from '../src/js/domain/records.js';
import { changeSchedule, deleteSchedule, findTransaction } from '../src/js/domain/recurrence.js';

const today = '2026-12-20';
let count = 0;
const context = (at = '2026-12-20T10:00:00.000Z') => ({ today, at, newId: () => `change-${++count}` });

/** Apply an operation the way the store does: write it, then record what it changed. */
function apply(book, operation, at) {
  const next = operation(book);

  return recordHistory(book, next, context(at));
}

const coffee = { id: 'coffee', kind: 'expense', amount: 500, description: 'Coffee', tags: ['Dining'], date: today, expectedVersion: null };
const rent = { id: 'rent', kind: 'expense', amount: 150000, description: 'Rent', tags: ['Housing'], anchor: '2026-12-01', frequency: 'monthly', expectedVersion: null };

test('adding, editing and deleting a transaction each leave one change, newest first for the transaction', () => {
  let book = apply(emptyBook(), current => saveTransaction(current, coffee, today));

  book = apply(book, current => saveTransaction(current, { ...coffee, amount: 650, tags: ['Dining', 'Work'], expectedVersion: current.transactions[0].version }, today), '2026-12-20T11:00:00.000Z');

  const changes = recordChanges(book, { id: 'coffee' });

  assert.deepEqual(changes.map(change => change.action), ['edited', 'added']);
  assert.equal(changes[1].before, null);
  assert.equal(changes[1].after.amount, 500);
  assert.deepEqual(changedFields(changes[0]), [{ field: 'amount', before: 500, after: 650 }, { field: 'tags', before: ['Dining'], after: ['Dining', 'Work'] }]);
  assert.equal(changes[0].at, '2026-12-20T11:00:00.000Z');

  book = apply(book, current => deleteTransaction(current, { id: 'coffee', expectedVersion: current.transactions[0].version }, today));

  assert.equal(book.transactions.length, 0);
  assert.deepEqual(book.changes.map(change => change.action), ['added', 'edited', 'deleted']);
  assert.equal(book.changes.at(-1).after, null);
  assert.equal(book.changes.at(-1).before.amount, 650);
});

test('saving a transaction with nothing changed adds no change', () => {
  const book = apply(emptyBook(), current => saveTransaction(current, coffee, today));
  const again = apply(book, current => saveTransaction(current, { ...coffee, expectedVersion: current.transactions[0].version }, today));

  assert.equal(again.changes.length, 1);
});

test('a schedule date reads as the schedule made it: marking it paid, undoing and skipping are changes of that date', () => {
  let book = apply(emptyBook(), current => changeSchedule(current, rent, today));

  assert.deepEqual(book.changes.map(change => [change.record, change.action]), [['schedule', 'added']]);

  const january = findTransaction(book, 'r:rent:2027-01-01', today);

  book = apply(book, current => settleTransaction(current, { id: january.id, expectedVersion: january.version, amount: 152000, date: today }, today));

  const paid = book.changes.at(-1);

  assert.equal(paid.record, 'transaction');
  assert.equal(paid.action, 'paid');
  assert.deepEqual(changedFields(paid).map(change => change.field), ['amount', 'status', 'settledOn']);

  const posted = book.transactions.find(item => item.id === january.id);

  book = apply(book, current => undoSettle(current, { id: posted.id, expectedVersion: posted.version, previous: january, stored: false }));
  assert.equal(book.changes.at(-1).action, 'unpaid');

  const pending = findTransaction(book, january.id, today);

  book = apply(book, current => skipTransaction(current, { id: pending.id, expectedVersion: pending.version }));
  assert.equal(book.changes.at(-1).action, 'skipped');

  // The date lists its own changes and its schedule's.
  assert.deepEqual(recordChanges(book, { id: january.id, seriesId: 'rent' }).map(change => change.action), ['skipped', 'unpaid', 'paid', 'added']);
});

test('a new schedule that records its first date counts once, and a schedule edit lists the fields it changed', () => {
  let book = apply(emptyBook(), current => changeSchedule(current, { ...rent, recordFirst: true }, today));

  assert.deepEqual(book.changes.map(change => change.record), ['schedule']);

  const schedule = book.schedules[0];

  book = apply(book, current => changeSchedule(current, { ...rent, amount: 160000, expectedVersion: schedule.version }, today));
  assert.deepEqual(changedFields(book.changes.at(-1)), [{ field: 'amount', before: 150000, after: 160000 }]);
});

test('deleting a schedule keeps its recorded payments as one-time ones, with their changes moved and no extra entries', () => {
  let book = apply(emptyBook(), current => changeSchedule(current, { ...rent, anchor: '2026-12-25' }, today));
  const december = findTransaction(book, 'r:rent:2026-12-25', today);

  book = apply(book, current => settleTransaction(current, { id: december.id, expectedVersion: december.version, amount: 150000, date: today }, today));
  book = apply(book, current => deleteSchedule(current, { id: 'rent', expectedVersion: current.schedules[0].version }, today));

  const kept = book.transactions[0];

  assert.equal(kept.seriesId, null);
  assert.deepEqual(book.changes.map(change => [change.record, change.action]), [['schedule', 'added'], ['transaction', 'paid'], ['schedule', 'deleted']]);
  assert.equal(book.changes[1].recordId, kept.id);
  assert.deepEqual(recordChanges(book, kept).map(change => change.action), ['paid']);
});

test('renaming a tag is an edit of every record that carries it, and earlier changes keep the old name', () => {
  let book = apply(emptyBook(), current => saveTransaction(current, coffee, today));

  book = apply(book, current => renameTag(current, { from: 'Dining', to: 'Cafes' }));

  assert.deepEqual(book.changes.map(change => change.action), ['added', 'edited']);
  assert.deepEqual(book.changes[0].after.tags, ['Dining']);
  assert.deepEqual(changedFields(book.changes[1]), [{ field: 'tags', before: ['Dining'], after: ['Cafes'] }]);
});

test('each record keeps its newest changes up to its limit, so many changes to one never push out another', () => {
  const after = { kind: 'expense', amount: 1, description: '', tags: [], date: '2026-01-01', status: 'posted', settledOn: '2026-01-01', seriesId: null };
  let book = { ...emptyBook(), changes: [
    { id: 'other', at: '2025-01-01T00:00:00.000Z', record: 'transaction', recordId: 'other', action: 'added', before: null, after },
    ...Array.from({ length: RECORD_HISTORY_LIMIT }, (_, index) => ({
      id: `old-${index}`, at: '2026-01-01T00:00:00.000Z', record: 'transaction', recordId: 'coffee', action: 'edited', before: after, after
    }))
  ] };

  book = apply(book, current => saveTransaction(current, coffee, today));

  assert.equal(book.changes.length, RECORD_HISTORY_LIMIT + 1);
  assert.equal(book.changes[0].id, 'other');
  assert.equal(book.changes[1].id, 'old-1');
  assert.equal(book.changes.at(-1).action, 'added');
});

test('backups carry the history, and older backups import with none', () => {
  const book = apply(emptyBook(), current => saveTransaction(current, coffee, today));
  const text = exportBackup(book);
  const parsed = parseBackup(text);

  assert.equal(JSON.parse(text).version, 11);
  assert.deepEqual(parsed.changes, book.changes);
  assert.deepEqual(replaceBook(emptyBook(), parsed).changes, book.changes);

  const older = JSON.parse(text);

  older.version = 10;
  delete older.book.changes;
  assert.deepEqual(parseBackup(JSON.stringify(older)).changes, []);

  const broken = JSON.parse(text);

  broken.book.changes[0].action = 'teleported';
  assert.throws(() => parseBackup(JSON.stringify(broken)), /invalid records/);
});

test('a change reads as what happened and what it changed', async () => {
  const { describeChange } = await import('../src/js/state/view-state.js');
  let book = apply(emptyBook(), current => saveTransaction(current, coffee, today));

  book = apply(book, current => saveTransaction(current, { ...coffee, amount: 650, tags: ['Work'], expectedVersion: current.transactions[0].version }, today));

  const [added, edited] = book.changes;

  assert.deepEqual(describeChange(added, 'USD', today), { title: 'Added', tone: 'positive', fields: [
    { label: 'Amount', before: null, after: '$5.00' }, { label: 'Status', before: null, after: 'Paid Dec 20' },
    { label: 'Description', before: null, after: 'Coffee' }, { label: 'Tags', before: null, after: '#Dining' }
  ] });
  assert.deepEqual(describeChange(edited, 'USD', today), { title: 'Edited', tone: 'neutral', fields: [
    { label: 'Amount', before: '$5.00', after: '$6.50' }, { label: 'Tags', before: '#Dining', after: '#Work' }
  ] });

  book = apply(emptyBook(), current => changeSchedule(current, rent, today));
  book = apply(book, current => changeSchedule(current, { ...rent, frequency: 'months', every: 3, autopay: true, expectedVersion: current.schedules[0].version }, today));
  assert.deepEqual(describeChange(book.changes.at(-1), 'USD', today).fields, [
    { label: 'Repeats', before: 'Monthly', after: 'Every 3 months' }, { label: 'Autopay', before: 'Off', after: 'On' }
  ]);
});

test('Changes lists the history newest first by day, searches the saved record and opens nothing once it is gone', async () => {
  const { transactionListing } = await import('../src/js/state/view-state.js');
  let book = apply(emptyBook(), current => saveTransaction(current, coffee, today), '2026-12-19T15:00:00');

  book = apply(book, current => saveTransaction(current, { ...coffee, id: 'lunch', description: 'Lunch', expectedVersion: null }, today), '2026-12-20T12:00:00');
  book = apply(book, current => deleteTransaction(current, { id: 'coffee', expectedVersion: current.transactions.find(item => item.id === 'coffee').version }, today), '2026-12-20T13:00:00');

  const view = { pending: [], history: [] };
  const listing = transactionListing(book, view, { today, filter: 'changes', search: '', kind: 'all' });
  const rows = listing.groups.flatMap(group => group.days.flatMap(day => day.rows));

  assert.equal(listing.count, 3);
  assert.deepEqual(listing.groups[0].days.map(day => day.key), ['c:2026-12:2026-12-20', 'c:2026-12:2026-12-19']);
  assert.deepEqual(rows.map(row => [row.record.action, row.target?.id ?? null]), [['deleted', null], ['added', 'lunch'], ['added', null]]);
  assert.equal(listing.groups[0].spent, 0n);
  assert.equal(transactionListing(book, view, { today, filter: 'changes', search: 'lunch', kind: 'all' }).count, 1);
  assert.equal(transactionListing(book, view, { today, filter: 'changes', search: '', kind: 'all', period: '2026-11' }).empty.title, 'No matching transactions');
  assert.equal(transactionListing(emptyBook(), view, { today, filter: 'changes', search: '', kind: 'all' }).empty.title, 'No changes yet');
});

test('a sheet\'s history heads each change with when it happened and starts from how an older record was saved', async () => {
  const { historyEntries } = await import('../src/js/state/view-state.js');
  const old = { ...emptyBook(), transactions: [{ ...coffee, status: 'posted', settledOn: '2026-12-01', seriesId: null, occurrenceOn: null, date: '2026-12-01', version: 1 }] };
  const book = apply(old, current => saveTransaction(current, { ...coffee, amount: 700, date: '2026-12-01', expectedVersion: 1 }, today), '2026-12-20T09:34:00');
  const entries = historyEntries(recordChanges(book, { id: 'coffee' }), 'USD', today);

  assert.deepEqual(entries.map(entry => [entry.when, entry.title]), [['Today, 9:34 AM', 'Edited'], ['Before history started', 'Saved as']]);
  assert.deepEqual(entries[1].fields.map(field => `${field.label} ${field.after}`), ['Amount $5.00', 'Status Paid Dec 1', 'Description Coffee', 'Tags #Dining']);
});
