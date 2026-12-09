import { chartDetails } from './charts.js';
import { addDays, isDate, laterDate, periodEnd } from './dates.js';
import { entryDetails, bookTags, matchTagSpelling, normalizeTags, requireValid, settingsDetails, tagKey, validId } from './records.js';
import { changeSchedule, findEntry, scheduledEntries } from './recurrence.js';
import { isMoney } from './money.js';

/**
 * Bills are held through the last day of this month, whenever pay arrives.
 * @param {string} today
 * @returns {{through: string}}
 */
export function reservationWindow(today) {
  return { through: periodEnd('month', today) };
}

function calculateBalances(book, entries, through) {
  let cash = BigInt(book.settings.openingBalance);
  let reserved = 0n;

  for (const entry of entries) {
    if (entry.status === 'posted') cash += BigInt(entry.amount) * (entry.kind === 'income' ? 1n : -1n);
    if (entry.status === 'pending' && entry.kind === 'expense' && entry.date <= through) reserved += BigInt(entry.amount);
  }

  return { cash, reserved, available: cash - reserved };
}

/**
 * Balances, the reservation window, unpaid entries in date order and recorded history newest first.
 * @param {import('./records.js').Book} book
 * @param {string} today
 * @returns {{through: string, cash: bigint, reserved: bigint, available: bigint, pending: import('./records.js').Entry[], history: import('./records.js').Entry[]}}
 */
export function deriveBook(book, today) {
  const window = reservationWindow(today);
  const entries = scheduledEntries(book, laterDate(window.through, addDays(today, 90)), today);

  const pending = entries.filter(entry => entry.status === 'pending')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const history = entries.filter(entry => entry.status === 'posted')
    .sort((a, b) => b.settledOn.localeCompare(a.settledOn) || b.version - a.version);

  return { ...window, ...calculateBalances(book, entries, window.through), pending, history };
}

function replaceEntry(book, entry) {
  return {
    ...book,
    entries: [...book.entries.filter(item => item.id !== entry.id), { ...entry, version: book.revision + 1 }]
  };
}

function checkVersion(entry, expectedVersion) {
  requireValid((entry?.version ?? null) === expectedVersion, 'This entry changed in another tab. Reopen it and try again.');
}

/** Manual entries on or before today post immediately. An existing bill stays pending until settled. */
export function saveEntry(book, input, today) {
  const existing = findEntry(book, input.id, today);

  checkVersion(existing, input.expectedVersion);
  requireValid(existing || validId(input.id), 'Invalid entry identifier.');
  requireValid(!existing || existing.status !== 'skipped', 'This occurrence has been skipped.');
  requireValid(isDate(input.date), 'Enter a valid date.');
  const others = { ...book, entries: book.entries.filter(entry => entry.id !== input.id) };
  const details = entryDetails(input);

  details.tags = matchTagSpelling(details.tags, bookTags(others));

  requireValid(!existing || existing.kind === details.kind, 'The type of an existing entry cannot change.');
  requireValid(existing?.status !== 'posted' || input.date <= today, 'A recorded entry cannot be moved to a future date.');
  const status = existing?.status ?? (input.date > today ? 'pending' : 'posted');

  return replaceEntry(book, {
    ...details,
    id: input.id,
    date: existing?.status === 'posted' ? existing.date : input.date,
    status,
    settledOn: status === 'posted' ? input.date : null,
    seriesId: existing?.seriesId ?? null,
    occurrenceOn: existing?.occurrenceOn ?? null
  });
}

/** A settlement replaces one pending entry. A committed retry returns the same book. */
export function settleEntry(book, { id, expectedVersion, amount, date }, today) {
  const entry = findEntry(book, id, today);

  if (entry?.status === 'posted') return book;

  checkVersion(entry, expectedVersion);
  requireValid(entry?.status === 'pending', 'This scheduled entry is no longer available.');
  requireValid(isMoney(amount), 'Enter a valid actual amount.');
  requireValid(isDate(date) && date <= today, 'Enter an actual date on or before today.');

  return replaceEntry(book, { ...entry, status: 'posted', amount, settledOn: date });
}

/** Put back the pending bill a payment replaced. A committed retry returns the same book. */
export function undoSettle(book, { id, expectedVersion, previous, stored }) {
  const entry = book.entries.find(item => item.id === id);

  if (entry?.status === 'pending' || (!entry && !stored)) return book;

  checkVersion(entry, expectedVersion);
  requireValid(entry.status === 'posted' && previous?.id === id && previous.status === 'pending', 'This payment can no longer be undone.');

  if (stored) return replaceEntry(book, previous);

  return { ...book, entries: book.entries.filter(item => item.id !== id) };
}

/**
 * Leave one unpaid recurring occurrence out. A committed retry returns the same book.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number|null}} input
 * @returns {import('./records.js').Book}
 */
export function skipEntry(book, { id, expectedVersion }) {
  const entry = findEntry(book, id);

  if (entry?.status === 'skipped') return book;

  checkVersion(entry, expectedVersion);
  requireValid(entry?.status === 'pending' && entry.seriesId, 'Only an unpaid or unreceived recurring entry can be skipped.');

  return replaceEntry(book, { ...entry, status: 'skipped' });
}

/** Remove a one-time entry. Recurring occurrences are skipped or removed with their schedule. */
export function deleteEntry(book, { id, expectedVersion }) {
  const entry = book.entries.find(item => item.id === id);

  if (!entry && !findEntry(book, id)) return book;

  requireValid(!entry?.seriesId && entry, 'A recurring entry cannot be deleted. Skip it or delete its schedule.');
  checkVersion(entry, expectedVersion);

  return { ...book, entries: book.entries.filter(item => item.id !== id) };
}

/**
 * Turn a one-time entry into a repeating schedule in one change: the entry is removed and the schedule
 * starts on the given first date, recording that date as paid when the input asks for it.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number}} entry
 * @param {any} schedule Input for changeSchedule, with a new ID.
 * @param {string} today
 * @returns {import('./records.js').Book}
 */
export function repeatEntry(book, entry, schedule, today) {
  requireValid(book.entries.some(item => item.id === entry.id), 'This entry was deleted in another tab.');
  requireValid(schedule.expectedVersion === null, 'Invalid schedule.');

  return changeSchedule(deleteEntry(book, entry), schedule, today);
}

/**
 * Change one unpaid recurring occurrence and every later date of its schedule, like "this and following events" in a
 * calendar. The schedule takes the new amount, description and tags from the occurrence's own date, or from today when
 * that date has passed. The occurrence itself is saved too when the schedule change does not reach it: it is overdue,
 * moved to another date, or was edited on its own before. Dates already edited on their own keep their details.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number, scheduleVersion: number, currency: string, kind: string, amount: number,
 *   description: string, tags: string[], date: string}} input
 * @param {string} today
 * @returns {import('./records.js').Book}
 */
export function changeFromOccurrence(book, input, today) {
  const entry = findEntry(book, input.id, today);

  checkVersion(entry, input.expectedVersion);
  requireValid(entry?.status === 'pending' && entry.seriesId, 'This date is no longer unpaid. Reopen it and try again.');
  requireValid(isDate(input.date), 'Enter a valid date.');

  const schedule = book.schedules.find(item => item.id === entry.seriesId);

  requireValid(schedule && !schedule.paused && !(schedule.endsOn && schedule.endsOn < today), 'Only a running schedule can change from this date on.');
  requireValid(schedule.version === input.scheduleVersion, 'This schedule changed in another tab. Reopen it and try again.');
  requireValid(entry.kind === input.kind, 'The type of an existing entry cannot change.');

  const { id, paused, periods, version, ...current } = schedule;
  const from = laterDate(today, entry.occurrenceOn);
  const details = { kind: input.kind, amount: input.amount, description: input.description, tags: input.tags };
  const changed = changeSchedule(book, { ...current, ...details, id, expectedVersion: version, from }, today);
  const stored = book.entries.some(item => item.id === entry.id);

  if (!stored && entry.occurrenceOn >= from && input.date === entry.occurrenceOn) return changed;

  return saveEntry(changed, { ...details, id: entry.id, date: input.date, expectedVersion: findEntry(changed, entry.id, today).version }, today);
}

/**
 * Apply the settings that differ from what the form started with, refusing changes made in another tab.
 * @param {import('./records.js').Book} book
 * @param {import('./records.js').Settings} input
 * @param {import('./records.js').Settings} expected The settings the form was opened with.
 * @returns {import('./records.js').Book}
 */
export function changeSettings(book, input, expected) {
  const settings = settingsDetails(input);
  const baseline = settingsDetails(expected);
  const current = settingsDetails(book.settings);
  const changed = Object.keys(settings).filter(key => settings[key] !== baseline[key]);

  if (!changed.length) return book;

  requireValid(changed.every(key => current[key] === baseline[key]), 'These settings changed in another tab. Reopen them and try again.');

  if (changed.includes('openingBalance')) {
    requireValid(book.settings.currency === expected.currency, 'The currency changed in another tab. Reopen settings and try again.');
  }
  if (changed.includes('currency')) {
    requireValid(book.entries.length === 0 && book.schedules.length === 0 &&
      book.settings.openingBalance === 0, 'Currency can change only before recording amounts.');
  }

  const updates = Object.fromEntries(changed.map(key => [key, settings[key]]));

  return { ...book, settings: { ...current, ...updates } };
}

/**
 * Rename a tag on every entry, schedule and chart. Renaming onto a tag already in use merges the two under the
 * existing spelling; a change of case alone respells the tag. Changed records get a new version, so a form
 * still open on one of them is refused instead of saving the old name back.
 * @param {import('./records.js').Book} book
 * @param {{from: string, to: string}} input
 * @returns {import('./records.js').Book}
 */
export function renameTag(book, { from, to }) {
  const [name] = normalizeTags([to]);

  requireValid(name, 'Enter a new name for the tag.');

  const old = tagKey(from);
  const known = bookTags(book);

  requireValid(known.some(tag => tagKey(tag) === old), 'This tag is no longer in use. Pick it again.');

  const spelled = tagKey(name) === old ? name : known.find(tag => tagKey(tag) === tagKey(name)) ?? name;
  const version = book.revision + 1;
  const carries = tags => (tags ?? []).some(tag => tagKey(tag) === old);
  const swap = tags => normalizeTags(tags.map(tag => tagKey(tag) === old ? spelled : tag), { truncate: true, limit: Infinity });
  const record = item => carries(item.tags) ? { ...item, tags: swap(item.tags), version } : item;

  return {
    ...book,
    entries: book.entries.map(record),
    schedules: book.schedules.map(schedule => {
      const periods = schedule.periods.map(record);
      const changed = carries(schedule.tags) || periods.some((period, index) => period !== schedule.periods[index]);

      return changed ? { ...record(schedule), periods, version } : schedule;
    }),
    charts: (book.charts ?? []).map(chart => carries(chart.tags) || carries(chart.hidden)
      ? chartDetails({ ...chart, tags: swap(chart.tags), ...(chart.hidden ? { hidden: swap(chart.hidden) } : {}) })
      : chart)
  };
}
