import { chartDetails } from './charts.js';
import { addDays, isDate, laterDate, periodEnd } from './dates.js';
import { entryDetails, ledgerTags, matchTagSpelling, normalizeTags, requireValid, settingsDetails, tagKey, validId } from './records.js';
import { changeSchedule, findEntry, nextPayday, scheduledEntries } from './recurrence.js';
import { isMoney } from './money.js';

/**
 * Bills are held through the end of this month. When the next payday falls after that, they are held through it
 * too (that day included), so bills due early next month, before the money arrives, are not counted as free.
 * @param {import('./records.js').Ledger} ledger
 * @param {string} today
 * @returns {{through: string, hasPayday: boolean}}
 */
export function reservationWindow(ledger, today) {
  const payday = nextPayday(ledger, today);

  return { through: laterDate(periodEnd('month', today), payday ?? today), hasPayday: payday !== null };
}

function calculateBalances(ledger, entries, through) {
  let cash = BigInt(ledger.settings.openingBalance);
  let reserved = 0n;

  for (const entry of entries) {
    if (entry.status === 'posted') cash += BigInt(entry.amount) * (entry.kind === 'income' ? 1n : -1n);
    if (entry.status === 'pending' && entry.kind === 'expense' && entry.date <= through) reserved += BigInt(entry.amount);
  }

  return { cash, reserved, available: cash - reserved };
}

/**
 * Balances, the reservation window, unpaid entries in date order and recorded history newest first.
 * @param {import('./records.js').Ledger} ledger
 * @param {string} today
 * @returns {{through: string, hasPayday: boolean, cash: bigint, reserved: bigint, available: bigint, pending: import('./records.js').Entry[], history: import('./records.js').Entry[]}}
 */
export function deriveLedger(ledger, today) {
  const window = reservationWindow(ledger, today);
  const entries = scheduledEntries(ledger, laterDate(window.through, addDays(today, 90)), today);

  const pending = entries.filter(entry => entry.status === 'pending')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const history = entries.filter(entry => entry.status === 'posted')
    .sort((a, b) => b.settledOn.localeCompare(a.settledOn) || b.version - a.version);

  return { ...window, ...calculateBalances(ledger, entries, window.through), pending, history };
}

function replaceEntry(ledger, entry) {
  return {
    ...ledger,
    entries: [...ledger.entries.filter(item => item.id !== entry.id), { ...entry, version: ledger.revision + 1 }]
  };
}

function checkVersion(entry, expectedVersion) {
  requireValid((entry?.version ?? null) === expectedVersion, 'This entry changed in another tab. Reopen it and try again.');
}

/** Manual entries on or before today post immediately. An existing bill stays pending until settled. */
export function saveEntry(ledger, input, today) {
  const existing = findEntry(ledger, input.id, today);

  checkVersion(existing, input.expectedVersion);
  requireValid(existing || validId(input.id), 'Invalid entry identifier.');
  requireValid(!existing || existing.status !== 'skipped', 'This occurrence has been skipped.');
  requireValid(isDate(input.date), 'Enter a valid date.');
  const others = { ...ledger, entries: ledger.entries.filter(entry => entry.id !== input.id) };
  const details = entryDetails(input);

  details.tags = matchTagSpelling(details.tags, ledgerTags(others));

  requireValid(!existing || existing.kind === details.kind, 'The type of an existing entry cannot change.');
  requireValid(existing?.status !== 'posted' || input.date <= today, 'A recorded entry cannot be moved to a future date.');
  const status = existing?.status ?? (input.date > today ? 'pending' : 'posted');

  return replaceEntry(ledger, {
    ...details,
    id: input.id,
    date: existing?.status === 'posted' ? existing.date : input.date,
    status,
    settledOn: status === 'posted' ? input.date : null,
    seriesId: existing?.seriesId ?? null,
    occurrenceOn: existing?.occurrenceOn ?? null
  });
}

/** A settlement replaces one pending entry. A committed retry returns the same ledger. */
export function settleEntry(ledger, { id, expectedVersion, amount, date }, today) {
  const entry = findEntry(ledger, id, today);

  if (entry?.status === 'posted') return ledger;

  checkVersion(entry, expectedVersion);
  requireValid(entry?.status === 'pending', 'This scheduled entry is no longer available.');
  requireValid(isMoney(amount), 'Enter a valid actual amount.');
  requireValid(isDate(date) && date <= today, 'Enter an actual date on or before today.');

  return replaceEntry(ledger, { ...entry, status: 'posted', amount, settledOn: date });
}

/** Put back the pending bill a payment replaced. A committed retry returns the same ledger. */
export function undoSettle(ledger, { id, expectedVersion, previous, stored }) {
  const entry = ledger.entries.find(item => item.id === id);

  if (entry?.status === 'pending' || (!entry && !stored)) return ledger;

  checkVersion(entry, expectedVersion);
  requireValid(entry.status === 'posted' && previous?.id === id && previous.status === 'pending', 'This payment can no longer be undone.');

  if (stored) return replaceEntry(ledger, previous);

  return { ...ledger, entries: ledger.entries.filter(item => item.id !== id) };
}

/**
 * Leave one unpaid recurring occurrence out. A committed retry returns the same ledger.
 * @param {import('./records.js').Ledger} ledger
 * @param {{id: string, expectedVersion: number|null}} input
 * @returns {import('./records.js').Ledger}
 */
export function skipEntry(ledger, { id, expectedVersion }) {
  const entry = findEntry(ledger, id);

  if (entry?.status === 'skipped') return ledger;

  checkVersion(entry, expectedVersion);
  requireValid(entry?.status === 'pending' && entry.seriesId, 'Only an unpaid or unreceived recurring entry can be skipped.');

  return replaceEntry(ledger, { ...entry, status: 'skipped' });
}

/** Remove a one-time entry. Recurring occurrences are skipped or removed with their schedule. */
export function deleteEntry(ledger, { id, expectedVersion }) {
  const entry = ledger.entries.find(item => item.id === id);

  if (!entry && !findEntry(ledger, id)) return ledger;

  requireValid(!entry?.seriesId && entry, 'A recurring entry cannot be deleted. Skip it or delete its schedule.');
  checkVersion(entry, expectedVersion);

  return { ...ledger, entries: ledger.entries.filter(item => item.id !== id) };
}

/**
 * Turn a one-time entry into a repeating schedule in one change: the entry is removed and the schedule
 * starts on the given first date, recording that date as paid when the input asks for it.
 * @param {import('./records.js').Ledger} ledger
 * @param {{id: string, expectedVersion: number}} entry
 * @param {any} schedule Input for changeSchedule, with a new ID.
 * @param {string} today
 * @returns {import('./records.js').Ledger}
 */
export function repeatEntry(ledger, entry, schedule, today) {
  requireValid(ledger.entries.some(item => item.id === entry.id), 'This entry was deleted in another tab.');
  requireValid(schedule.expectedVersion === null, 'Invalid schedule.');

  return changeSchedule(deleteEntry(ledger, entry), schedule, today);
}

/**
 * Change one unpaid recurring occurrence and every later date of its schedule, like "this and following events" in a
 * calendar. The schedule takes the new amount, description and tags from the occurrence's own date, or from today when
 * that date has passed. The occurrence itself is saved too when the schedule change does not reach it: it is overdue,
 * moved to another date, or was edited on its own before. Dates already edited on their own keep their details.
 * @param {import('./records.js').Ledger} ledger
 * @param {{id: string, expectedVersion: number, scheduleVersion: number, currency: string, kind: string, amount: number,
 *   description: string, tags: string[], date: string}} input
 * @param {string} today
 * @returns {import('./records.js').Ledger}
 */
export function changeFromOccurrence(ledger, input, today) {
  const entry = findEntry(ledger, input.id, today);

  checkVersion(entry, input.expectedVersion);
  requireValid(entry?.status === 'pending' && entry.seriesId, 'This date is no longer unpaid. Reopen it and try again.');
  requireValid(isDate(input.date), 'Enter a valid date.');

  const schedule = ledger.schedules.find(item => item.id === entry.seriesId);

  requireValid(schedule && !schedule.paused && !(schedule.endsOn && schedule.endsOn < today), 'Only a running schedule can change from this date on.');
  requireValid(schedule.version === input.scheduleVersion, 'This schedule changed in another tab. Reopen it and try again.');
  requireValid(entry.kind === input.kind, 'The type of an existing entry cannot change.');

  const { id, paused, periods, version, ...current } = schedule;
  const from = laterDate(today, entry.occurrenceOn);
  const details = { kind: input.kind, amount: input.amount, description: input.description, tags: input.tags };
  const changed = changeSchedule(ledger, { ...current, ...details, id, expectedVersion: version, from }, today);
  const stored = ledger.entries.some(item => item.id === entry.id);

  if (!stored && entry.occurrenceOn >= from && input.date === entry.occurrenceOn) return changed;

  return saveEntry(changed, { ...details, id: entry.id, date: input.date, expectedVersion: findEntry(changed, entry.id, today).version }, today);
}

/**
 * Apply the settings that differ from what the form started with, refusing changes made in another tab.
 * @param {import('./records.js').Ledger} ledger
 * @param {import('./records.js').Settings} input
 * @param {import('./records.js').Settings} expected The settings the form was opened with.
 * @returns {import('./records.js').Ledger}
 */
export function changeSettings(ledger, input, expected) {
  const settings = settingsDetails(input);
  const baseline = settingsDetails(expected);
  const current = settingsDetails(ledger.settings);
  const changed = Object.keys(settings).filter(key => settings[key] !== baseline[key]);

  if (!changed.length) return ledger;

  requireValid(changed.every(key => current[key] === baseline[key]), 'These settings changed in another tab. Reopen them and try again.');

  if (changed.includes('openingBalance')) {
    requireValid(ledger.settings.currency === expected.currency, 'The currency changed in another tab. Reopen settings and try again.');
  }
  if (changed.includes('currency')) {
    requireValid(ledger.entries.length === 0 && ledger.schedules.length === 0 &&
      ledger.settings.openingBalance === 0, 'Currency can change only before recording amounts.');
  }

  const updates = Object.fromEntries(changed.map(key => [key, settings[key]]));

  return { ...ledger, settings: { ...current, ...updates } };
}

/**
 * Rename a tag on every entry, schedule and chart. Renaming onto a tag already in use merges the two under the
 * existing spelling; a change of case alone respells the tag. Changed records get a new version, so a form
 * still open on one of them is refused instead of saving the old name back.
 * @param {import('./records.js').Ledger} ledger
 * @param {{from: string, to: string}} input
 * @returns {import('./records.js').Ledger}
 */
export function renameTag(ledger, { from, to }) {
  const [name] = normalizeTags([to]);

  requireValid(name, 'Enter a new name for the tag.');

  const old = tagKey(from);
  const known = ledgerTags(ledger);

  requireValid(known.some(tag => tagKey(tag) === old), 'This tag is no longer in use. Pick it again.');

  const spelled = tagKey(name) === old ? name : known.find(tag => tagKey(tag) === tagKey(name)) ?? name;
  const version = ledger.revision + 1;
  const carries = tags => (tags ?? []).some(tag => tagKey(tag) === old);
  const swap = tags => normalizeTags(tags.map(tag => tagKey(tag) === old ? spelled : tag), { truncate: true, limit: Infinity });
  const record = item => carries(item.tags) ? { ...item, tags: swap(item.tags), version } : item;

  return {
    ...ledger,
    entries: ledger.entries.map(record),
    schedules: ledger.schedules.map(schedule => {
      const periods = schedule.periods.map(record);
      const changed = carries(schedule.tags) || periods.some((period, index) => period !== schedule.periods[index]);

      return changed ? { ...record(schedule), periods, version } : schedule;
    }),
    charts: (ledger.charts ?? []).map(chart => carries(chart.tags) || carries(chart.hidden)
      ? chartDetails({ ...chart, tags: swap(chart.tags), ...(chart.hidden ? { hidden: swap(chart.hidden) } : {}) })
      : chart)
  };
}
