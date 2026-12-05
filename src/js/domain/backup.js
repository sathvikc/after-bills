import { chartDetails } from './charts.js';
import { daysBetween, isDate } from './dates.js';
import { entryDetails, occurrenceId, requireValid, scheduleDetails, settingsDetails, validId } from './records.js';

const FORMAT = 'after-bills';
const VERSION = 8;
const invalid = 'This backup contains invalid records. No data was imported.';

function omitVersion(record) {
  const { version, ...fields } = record;

  return fields;
}

/** Days without an export before Home reminds the user to back up. */
export const BACKUP_REMINDER_DAYS = 14;

/**
 * A ledger with records needs a backup when it was never exported or not for BACKUP_REMINDER_DAYS.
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
 * How many entries, schedules and charts an import added, and whether it took the backup's opening balance.
 * @param {import('./records.js').Ledger} before
 * @param {import('./records.js').Ledger} after
 * @returns {{entries: number, schedules: number, charts: number, openingBalance: boolean}}
 */
export function importCounts(before, after) {
  return {
    entries: after.entries.length - before.entries.length,
    schedules: after.schedules.length - before.schedules.length,
    charts: (after.charts ?? []).length - (before.charts ?? []).length,
    openingBalance: after.settings.openingBalance !== before.settings.openingBalance
  };
}

/**
 * Serialize the ledger as a versioned JSON backup without storage revisions.
 * @param {import('./records.js').Ledger} ledger
 * @returns {string}
 */
export function exportBackup(ledger) {
  const schedules = ledger.schedules.map(({ periods, ...schedule }) => ({
    ...omitVersion(schedule), endsOn: schedule.endsOn ?? null, paycheck: schedule.paycheck ?? false, tags: schedule.tags ?? [],
    periods: periods.map(period => ({
      ...omitVersion(period), endsOn: period.endsOn ?? null, paycheck: period.paycheck ?? false, tags: period.tags ?? []
    }))
  }));

  const entries = ledger.entries.map(entry => ({ ...omitVersion(entry), tags: entry.tags ?? [] }));

  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    ledger: { settings: settingsDetails(ledger.settings), entries, schedules, charts: (ledger.charts ?? []).map(chartDetails) }
  }, null, 2);
}

/**
 * Version 3 added schedule end dates, version 4 paychecks and version 5 tags, so newer files must state them.
 * Version 6 has no categories; older files carry theirs into the tags when parsed. Version 7 adds charts,
 * and version 8 says what each chart does with spending outside its tags (older charts sum it into Other).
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

function backupEntry(value, scheduleIds, version) {
  requireValid(version < 5 || value?.tags !== undefined, invalid);
  const fields = entryDetails(value);
  const { id, date, status, settledOn, seriesId, occurrenceOn } = value;

  requireValid(isDate(date) && ['pending', 'posted', 'skipped'].includes(status) &&
    (status === 'posted' ? isDate(settledOn) : settledOn === null), invalid);

  if (seriesId === null) {
    requireValid(validId(id) && occurrenceOn === null && status !== 'skipped', invalid);
  } else {
    requireValid(scheduleIds.has(seriesId) && isDate(occurrenceOn) && id === occurrenceId(seriesId, occurrenceOn), invalid);
  }

  return { ...fields, id, date, status, settledOn, seriesId, occurrenceOn };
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

  requireValid(backup?.format === FORMAT && [1, 2, 3, 4, 5, 6, 7, VERSION].includes(backup.version), 'This After Bills backup format is not supported.');
  const ledger = backup.ledger;

  requireValid(Array.isArray(ledger?.entries) && Array.isArray(ledger.schedules), invalid);
  const settings = settingsDetails(ledger.settings);
  const schedules = ledger.schedules.map(schedule => backupSchedule(schedule, backup.version));
  const scheduleIds = uniqueIds(schedules);
  const entries = ledger.entries.map(entry => backupEntry(entry, scheduleIds, backup.version));

  uniqueIds(entries);
  requireValid(backup.version < 7 || Array.isArray(ledger.charts), invalid);
  const charts = (ledger.charts ?? []).map(chartDetails);

  uniqueIds(charts);

  return { settings, entries, schedules, charts };
}

function newRecords(current, imported) {
  const ids = new Set(current.map(record => record.id));

  return imported.filter(record => !ids.has(record.id));
}

/** Local records win on matching IDs. Import never converts currencies. */
export function mergeBackup(ledger, backup) {
  const hasAmounts = ledger.entries.length || ledger.schedules.length || ledger.settings.openingBalance !== 0;

  requireValid(!hasAmounts || backup.settings.currency === ledger.settings.currency, 'This backup uses a different currency from this ledger.');
  const version = ledger.revision + 1;
  const addedSchedules = newRecords(ledger.schedules, backup.schedules);
  const addedEntries = newRecords(ledger.entries, backup.entries);
  const addedCharts = newRecords(ledger.charts ?? [], backup.charts ?? []);
  const localSettings = settingsDetails(ledger.settings);

  const settings = hasAmounts ? localSettings : {
    ...backup.settings,
    theme: ledger.revision ? localSettings.theme : backup.settings.theme
  };

  const changedSettings = Object.keys(settings).some(key => settings[key] !== localSettings[key]);

  if (!addedSchedules.length && !addedEntries.length && !addedCharts.length && !changedSettings) return ledger;

  return {
    ...ledger,
    settings,
    entries: [...ledger.entries, ...addedEntries.map(entry => ({ ...entry, version }))],
    charts: [...(ledger.charts ?? []), ...addedCharts],
    schedules: [...ledger.schedules, ...addedSchedules.map(schedule => ({
      ...schedule, version, periods: schedule.periods.map(period => ({ ...period, version }))
    }))]
  };
}
