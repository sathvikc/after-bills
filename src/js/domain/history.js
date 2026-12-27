import { findTransaction } from './recurrence.js';
import { isDate } from './dates.js';
import { isMoney } from './money.js';
import { normalizeTags, requireValid, tagKey, validId } from './records.js';

/** The most changes a book keeps. The oldest go first. */
export const HISTORY_LIMIT = 1000;

const transactionFields = ['kind', 'amount', 'parts', 'description', 'tags', 'date', 'status', 'settledOn', 'seriesId'];
const scheduleFields = ['kind', 'amount', 'description', 'tags', 'anchor', 'frequency', 'every', 'endsOn', 'paused', 'autopay'];
const actions = ['added', 'edited', 'paid', 'unpaid', 'skipped', 'deleted'];

/** @typedef {{kind: string, amount: number, description: string, tags: string[], [field: string]: unknown}} Snapshot */
/** @typedef {{id: string, at: string, record: 'transaction'|'schedule', recordId: string, action: string, before: Snapshot|null, after: Snapshot|null}} Change */

/** The fields a change keeps of a transaction or schedule, so two snapshots compare field by field. */
function snapshot(record, fields) {
  if (!record) return null;

  return Object.fromEntries(fields.map(field => [field, field === 'tags' ? [...record.tags ?? []] : record[field] ?? null]));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What happened to a transaction, from what it was and what it is now. */
function transactionAction(before, after) {
  if (!before) return 'added';
  if (!after) return 'deleted';
  if (after.status === 'skipped' && before.status !== 'skipped') return before.status === 'posted' ? 'deleted' : 'skipped';
  if (after.status === 'posted' && before.status === 'pending') return 'paid';
  if (after.status === 'pending' && before.status === 'posted') return 'unpaid';

  return 'edited';
}

/**
 * The stored records of a list that changed between two books: each changed or new one, and each one that went,
 * by identifier. Operations keep an untouched record as the same object, so a reference check finds the rest.
 */
function changedIds(before, after) {
  const old = new Map(before.map(record => [record.id, record]));
  const ids = new Set(after.filter(record => old.get(record.id) !== record).map(record => record.id));
  const kept = new Set(after.map(record => record.id));

  for (const record of before) if (!kept.has(record.id)) ids.add(record.id);

  return ids;
}

/**
 * Recorded payments of a deleted schedule stay as one-time transactions under a new identifier. Each such pair is the
 * same payment, so it is not a deletion and an addition: its earlier changes move to the new identifier instead.
 */
function detachedPayments(before, after, ids) {
  const moved = new Map();
  const added = after.transactions.filter(record => ids.has(record.id) && !before.transactions.some(item => item.id === record.id));

  for (const record of before.transactions) {
    if (!ids.has(record.id) || !record.seriesId || after.transactions.some(item => item.id === record.id)) continue;

    const target = added.find(item => item.id === `${record.seriesId.slice(0, 69)}-${record.occurrenceOn}` && item.settledOn === record.settledOn);

    if (target) moved.set(record.id, target.id);
  }

  return moved;
}

/**
 * The book after a change, with an entry in its history for every transaction and schedule the change added, edited,
 * marked paid, skipped or deleted: what it was before and after, and when. A date of a schedule that was never stored
 * reads as the schedule made it. A change that leaves every field as it was adds nothing. A new schedule that records
 * its first date as paid counts once, as the schedule.
 * @param {import('./records.js').Book} before
 * @param {import('./records.js').Book} after
 * @param {{today: string, at: string, newId: () => string}} context `newId` names each entry.
 * @returns {import('./records.js').Book}
 */
export function recordHistory(before, after, { today, at, newId }) {
  if (before === after) return after;

  const transactionIds = changedIds(before.transactions, after.transactions);
  const scheduleIds = changedIds(before.schedules, after.schedules);
  const moved = detachedPayments(before, after, transactionIds);
  const movedTo = new Set(moved.values());
  const newSchedules = new Set([...scheduleIds].filter(id => !before.schedules.some(item => item.id === id)));
  const entries = [];

  for (const id of scheduleIds) {
    const old = snapshot(before.schedules.find(item => item.id === id), scheduleFields);
    const now = snapshot(after.schedules.find(item => item.id === id), scheduleFields);

    if (same(old, now)) continue;

    entries.push({ record: 'schedule', recordId: id, action: !old ? 'added' : !now ? 'deleted' : 'edited', before: old, after: now });
  }

  for (const id of transactionIds) {
    if (moved.has(id) || movedTo.has(id)) continue;

    const stored = before.transactions.find(item => item.id === id);
    const old = snapshot(stored ?? findTransaction(before, id, today), transactionFields);
    const now = snapshot(after.transactions.find(item => item.id === id) ?? findTransaction(after, id, today), transactionFields);

    if (same(old, now)) continue;
    if (!old && now?.seriesId && newSchedules.has(now.seriesId)) continue;

    entries.push({ record: 'transaction', recordId: id, action: transactionAction(old, now), before: old, after: now });
  }

  if (!entries.length && !moved.size) return after;

  const kept = (after.changes ?? []).map(entry => moved.has(entry.recordId) ? { ...entry, recordId: moved.get(entry.recordId) } : entry);
  const added = entries.map(entry => ({ id: newId(), at, ...entry }));

  return { ...after, changes: [...kept, ...added].slice(-HISTORY_LIMIT) };
}

/**
 * The changes of one record, newest first. A date of a schedule also lists its schedule's changes.
 * @param {import('./records.js').Book} book
 * @param {{id: string, seriesId?: string|null}} record
 * @returns {Change[]}
 */
export function recordChanges(book, record) {
  const ids = new Set([record.id, record.seriesId].filter(Boolean));

  return (book.changes ?? []).filter(entry => ids.has(entry.recordId)).toReversed();
}

/**
 * The fields a change altered, each with its value before and after. An added or deleted record lists none.
 * @param {Change} change
 * @returns {{field: string, before: unknown, after: unknown}[]}
 */
export function changedFields(change) {
  if (!change.before || !change.after) return [];

  return Object.keys(change.after).filter(field => !same(change.before[field], change.after[field]))
    .map(field => ({ field, before: change.before[field], after: change.after[field] }));
}

/**
 * Rename a tag inside every snapshot of the history, so filters and searches over changes find the new name.
 * @param {Change[]} history
 * @param {(tags: string[]) => string[]} swap
 * @param {string} old The renamed tag's key.
 * @returns {Change[]}
 */
export function renameInHistory(history = [], swap, old) {
  const carries = tags => (tags ?? []).some(tag => tagKey(tag) === old);
  const rename = shot => shot && carries(shot.tags) ? { ...shot, tags: swap(shot.tags) } : shot;

  return history.map(entry => carries(entry.before?.tags) || carries(entry.after?.tags)
    ? { ...entry, before: rename(entry.before), after: rename(entry.after) } : entry);
}

function validSnapshot(shot) {
  return shot === null || (shot && typeof shot === 'object' && ['expense', 'income'].includes(shot.kind) && isMoney(shot.amount) &&
    typeof shot.description === 'string' && Array.isArray(shot.tags) && (shot.parts == null || Array.isArray(shot.parts)) && (shot.date === undefined || shot.date === null || isDate(shot.date)));
}

/**
 * Validate a backup's history, keeping the newest entries up to the limit. A backup made before history has none.
 * @param {unknown} value
 * @param {string} message The error for an invalid entry.
 * @returns {Change[]}
 */
export function historyDetails(value = [], message) {
  requireValid(Array.isArray(value), message);

  return value.slice(-HISTORY_LIMIT).map(entry => {
    requireValid(entry && validId(entry.id) && typeof entry.at === 'string' && !Number.isNaN(Date.parse(entry.at)) &&
      ['transaction', 'schedule'].includes(entry.record) && typeof entry.recordId === 'string' && entry.recordId.length <= 120 &&
      actions.includes(entry.action) && validSnapshot(entry.before) && validSnapshot(entry.after) && (entry.before || entry.after), message);

    const clean = shot => shot && { ...shot, tags: normalizeTags(shot.tags, { truncate: true, limit: Infinity }) };
    const { id, at, record, recordId, action } = entry;

    return { id, at, record, recordId, action, before: clean(entry.before), after: clean(entry.after) };
  });
}
