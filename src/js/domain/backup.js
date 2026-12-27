import { chartDetails } from './charts.js';
import { daysBetween, isDate } from './dates.js';
import { historyDetails } from './history.js';
import { amountParts, partsTotal, transactionDetails, occurrenceId, requireValid, scheduleDetails, settingsDetails, validId } from './records.js';

const FORMAT = 'after-bills';
const VERSION = 12;
const invalid = 'This backup contains invalid records. No data was imported.';

function omitVersion(record) {
  const { version, ...fields } = record;

  return fields;
}

/** Days without an export before Home reminds the user to back up. */
export const BACKUP_REMINDER_DAYS = 14;

/**
 * A book with records needs a backup when it was never exported or not for BACKUP_REMINDER_DAYS.
 * @param {string} lastExportOn Local date of the last export, or '' if never.
 * @param {string} today
 * @param {boolean} hasRecords
 * @returns {boolean}
 */
export function backupDue(lastExportOn, today, hasRecords) {
  return hasRecords && (!lastExportOn || daysBetween(lastExportOn, today) >= BACKUP_REMINDER_DAYS);
}

const pad = number => String(number).padStart(2, '0');

/**
 * The backup file name with the local date and time, e.g. "after-bills-backup-2026-12-03-2114.json",
 * so several exports a day do not overwrite each other.
 * @param {Date} at
 * @returns {string}
 */
export function backupFileName(at) {
  return `after-bills-backup-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}.json`;
}

/**
 * Serialize the book as a versioned JSON backup without storage revisions. With `at`, the backup states when it
 * was made as `exportedAt`; readers ignore the field, so it needs no new format version.
 * @param {import('./records.js').Book} book
 * @param {Date} [at]
 * @returns {string}
 */
export function exportBackup(book, at) {
  const schedules = book.schedules.map(({ periods, ...schedule }) => ({
    ...omitVersion(schedule), endsOn: schedule.endsOn ?? null, paycheck: schedule.paycheck ?? false, tags: schedule.tags ?? [],
    periods: periods.map(period => ({
      ...omitVersion(period), endsOn: period.endsOn ?? null, paycheck: period.paycheck ?? false, tags: period.tags ?? []
    }))
  }));

  const transactions = book.transactions.map(transaction => ({ ...omitVersion(transaction), tags: transaction.tags ?? [] }));

  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    ...at ? { exportedAt: at.toISOString() } : {},
    book: { settings: settingsDetails(book.settings), transactions, schedules, charts: (book.charts ?? []).map(chartDetails), changes: book.changes ?? [] }
  }, null, 2);
}

/**
 * Version 3 added schedule end dates, version 4 paychecks and version 5 tags, so newer files must state them.
 * Version 6 has no categories; older files carry theirs into the tags when parsed. Version 7 adds charts,
 * version 8 says what each chart does with spending outside its tags (older charts sum it into Other), and
 * version 9 renames the top-level record from `ledger` to `book` and its `entries` to `transactions`, and version 10
 * adds a chart's tag `filter` ({include, exclude, match}), which an older app would drop without a word. Version 11 adds
 * `changes`, the history of edits to transactions and schedules; older files have none. Version 12 adds a one-time
 * transaction's `parts`, the amounts it is made of, which an older app would drop.
 */
function backupScheduleDetails(value, version) {
  const details = scheduleDetails(value);

  requireValid(version < 3 || value.endsOn !== undefined, invalid);
  requireValid(version < 4 || value.paycheck !== undefined, invalid);
  requireValid(version < 5 || value.tags !== undefined, invalid);

  return details;
}

function backupSchedule(value, version) {
  requireValid(value && validId(value.id) && typeof value.paused === 'boolean' && Array.isArray(value.periods), invalid);
  const details = backupScheduleDetails(value, version);

  const periods = value.periods.map((period, index) => {
    const fields = backupScheduleDetails(period, version);
    const previous = value.periods[index - 1];

    requireValid(isDate(period.from) && period.from >= fields.anchor &&
      (period.until === null || (isDate(period.until) && period.until > period.from)) &&
      (index === 0 || (previous.until !== null && period.from >= previous.until)), invalid);

    return { ...fields, from: period.from, until: period.until };
  });

  const last = periods.at(-1);

  if (value.paused) requireValid(last?.until !== null, invalid);
  else requireValid(last?.until === null && Object.keys(details).every(key => JSON.stringify(last[key]) === JSON.stringify(details[key])), invalid);

  return { ...details, id: value.id, paused: value.paused, periods };
}

function backupTransaction(value, scheduleIds, version) {
  requireValid(version < 5 || value?.tags !== undefined, invalid);
  const fields = transactionDetails(value);
  const { id, date, status, settledOn, seriesId, occurrenceOn } = value;

  requireValid(isDate(date) && ['pending', 'posted', 'skipped'].includes(status) &&
    (status === 'posted' ? isDate(settledOn) : settledOn === null), invalid);

  if (seriesId === null) {
    requireValid(validId(id) && occurrenceOn === null && status !== 'skipped', invalid);
  } else {
    requireValid(scheduleIds.has(seriesId) && isDate(occurrenceOn) && id === occurrenceId(seriesId, occurrenceOn), invalid);
  }

  let parts = null;

  try {
    parts = amountParts(value.parts);
  } catch {
    requireValid(false, invalid);
  }

  requireValid(!parts || (seriesId === null && partsTotal(parts) === fields.amount), invalid);

  return { ...fields, ...parts && { parts }, id, date, status, settledOn, seriesId, occurrenceOn };
}

function uniqueIds(records) {
  const ids = new Set(records.map(record => record.id));

  requireValid(ids.size === records.length, 'The backup contains duplicate identifiers.');

  return ids;
}

/** Validate the complete backup before returning structured records for an import. */
export function parseBackup(text) {
  let backup;

  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error('Choose a valid After Bills JSON backup.');
  }

  requireValid(backup?.format === FORMAT && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, VERSION].includes(backup.version), 'This After Bills backup format is not supported.');
  // Backups before version 9 keep their records under the old names: `ledger`, holding `entries`.
  const old = backup.version < 9;
  const book = old ? backup.ledger : backup.book;
  const records = old ? book?.entries : book?.transactions;

  requireValid(Array.isArray(records) && Array.isArray(book.schedules), invalid);
  const settings = settingsDetails(book.settings);
  const schedules = book.schedules.map(schedule => backupSchedule(schedule, backup.version));
  const scheduleIds = uniqueIds(schedules);
  const transactions = records.map(transaction => backupTransaction(transaction, scheduleIds, backup.version));

  uniqueIds(transactions);
  requireValid(backup.version < 7 || Array.isArray(book.charts), invalid);
  const charts = (book.charts ?? []).map(chartDetails);

  uniqueIds(charts);
  requireValid(backup.version < 11 || Array.isArray(book.changes), invalid);
  const changes = historyDetails(book.changes ?? [], invalid);

  uniqueIds(changes);

  return { settings, transactions, schedules, charts, changes };
}

/**
 * The book an import leaves: the backup's settings, transactions, schedules, charts and changes exactly as they were exported,
 * in place of this device's. Every record takes the next revision as its version, so a form opened before the
 * import is refused instead of writing over it. When the book already matches the backup, it is returned as is.
 * @param {import('./records.js').Book} book
 * @param {{settings: object, transactions: object[], schedules: object[], charts?: object[], changes?: object[]}} backup A parsed backup, or a book.
 * @returns {import('./records.js').Book}
 */
export function replaceBook(book, backup) {
  const version = book.revision + 1;

  const next = {
    ...book,
    settings: settingsDetails(backup.settings),
    transactions: backup.transactions.map(transaction => ({ ...transaction, version })),
    charts: backup.charts ?? [],
    changes: backup.changes ?? [],
    schedules: backup.schedules.map(schedule => ({
      ...schedule, version, periods: schedule.periods.map(period => ({ ...period, version }))
    }))
  };

  return exportBackup(next) === exportBackup(book) ? book : next;
}

/** The file a gist backup is written to and read from. */
export const GIST_FILE = 'after-bills-backup.json';

/**
 * The gist ID in a gist URL, such as "https://gist.github.com/user/aa5a315d61ae9438b18d", or a bare ID.
 * @param {string} value
 * @returns {string} The ID, or '' when the value is not a gist URL or ID.
 */
export function gistId(value) {
  const text = String(value ?? '').trim();

  if (/^[0-9a-f]+$/i.test(text)) return text;

  let url;

  try {
    url = new URL(text);
  } catch {
    return '';
  }

  if (url.hostname !== 'gist.github.com' || !/^https?:$/.test(url.protocol)) return '';

  // "/id", "/user/id" or "/user/id/revision", with an optional ".git" from a clone URL.
  const parts = url.pathname.split('/').filter(Boolean);
  const id = (parts.length === 1 ? parts[0] : parts[1] ?? '').replace(/\.git$/, '');

  return parts.length <= 3 && /^[0-9a-f]+$/i.test(id) ? id : '';
}

function withoutTime(text) {
  try {
    const { exportedAt, ...backup } = JSON.parse(text);

    return JSON.stringify(backup);
  } catch {
    return text;
  }
}

/**
 * Whether two backup texts hold the same book, whenever each was made.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameBackup(a, b) {
  return withoutTime(a) === withoutTime(b);
}

/**
 * When a backup was made, from its `exportedAt`.
 * @param {string} text
 * @returns {Date|null} Null for backups that do not say, or text that is not a backup.
 */
export function backupTime(text) {
  try {
    const at = new Date(JSON.parse(text).exportedAt);

    return Number.isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
}
