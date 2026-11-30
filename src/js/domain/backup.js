import { isDate } from './dates.js';
import { entryDetails, occurrenceId, requireValid, scheduleDetails, settingsDetails, validId } from './records.js';

const FORMAT = 'after-bills';
const VERSION = 1;
const invalid = 'This backup contains invalid records. No data was imported.';

function omitVersion(record) {
  const { version, ...fields } = record;
  return fields;
}

export function exportBackup(ledger) {
  const schedules = ledger.schedules.map(({ periods, ...schedule }) => ({
    ...omitVersion(schedule),
    periods: periods.map(omitVersion)
  }));
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    ledger: { settings: ledger.settings, entries: ledger.entries.map(omitVersion), schedules }
  }, null, 2);
}

function backupSchedule(value) {
  requireValid(value && validId(value.id) && typeof value.paused === 'boolean' && Array.isArray(value.periods), invalid);
  const details = scheduleDetails(value);
  const periods = value.periods.map((period, index) => {
    const fields = scheduleDetails(period);
    const previous = value.periods[index - 1];
    requireValid(isDate(period.from) && period.from >= fields.anchor &&
      (period.until === null || (isDate(period.until) && period.until > period.from)) &&
      (index === 0 || (previous.until !== null && period.from >= previous.until)), invalid);
    return { ...fields, from: period.from, until: period.until };
  });
  const last = periods.at(-1);
  if (value.paused) requireValid(last?.until !== null, invalid);
  else requireValid(last?.until === null && Object.keys(details).every(key => last[key] === details[key]), invalid);
  return { ...details, id: value.id, paused: value.paused, periods };
}

function backupEntry(value, scheduleIds) {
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
  requireValid(backup?.format === FORMAT && backup.version === VERSION, 'This After Bills backup format is not supported.');
  const ledger = backup.ledger;
  requireValid(Array.isArray(ledger?.entries) && Array.isArray(ledger.schedules), invalid);
  const settings = settingsDetails(ledger.settings);
  const schedules = ledger.schedules.map(backupSchedule);
  const scheduleIds = uniqueIds(schedules);
  const entries = ledger.entries.map(entry => backupEntry(entry, scheduleIds));
  uniqueIds(entries);
  return { settings, entries, schedules };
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
  const settings = hasAmounts ? ledger.settings : {
    ...backup.settings,
    payday: ledger.settings.payday ?? backup.settings.payday,
    theme: ledger.revision ? ledger.settings.theme : backup.settings.theme
  };
  const changedSettings = Object.keys(settings).some(key => settings[key] !== ledger.settings[key]);
  if (!addedSchedules.length && !addedEntries.length && !changedSettings) return ledger;
  return {
    ...ledger,
    settings,
    entries: [...ledger.entries, ...addedEntries.map(entry => ({ ...entry, version }))],
    schedules: [...ledger.schedules, ...addedSchedules.map(schedule => ({
      ...schedule, version, periods: schedule.periods.map(period => ({ ...period, version }))
    }))]
  };
}
