import { addDays, anchoredMonth, daysBetween, isDate, laterDate, monthsBetween } from './dates.js';
import { entryDetails, ledgerTags, matchTagSpelling, occurrenceId, requireValid, scheduleDetails, validId } from './records.js';

const intervals = { weekly: 7, biweekly: 14 };

function slotAt(anchor, frequency, index) {
  if (frequency === 'monthly') return anchoredMonth(anchor, index);

  const days = index * intervals[frequency];

  if (days > daysBetween(anchor, '9999-12-31')) return null;

  return addDays(anchor, days);
}

function firstPossibleIndex(anchor, frequency, from) {
  return frequency === 'monthly'
    ? Math.max(0, monthsBetween(anchor, from))
    : Math.max(0, Math.ceil(daysBetween(anchor, from) / intervals[frequency]));
}

/** Period changes use an exclusive until date. A payment schedule can also have an inclusive end date. */
export function* occurrenceDates(period, through = null) {
  const { anchor, frequency, from, until, endsOn } = period;

  for (let index = firstPossibleIndex(anchor, frequency, from); ; index += 1) {
    const date = slotAt(anchor, frequency, index);

    if (!date || (until && date >= until)) return;
    if (date < from) continue;
    if ((through && date > through) || (endsOn && date > endsOn)) return;

    yield date;
  }
}

/**
 * An occurrence is unpaid until you settle it, except with autopay: from its date on it reads as paid,
 * at the scheduled amount, on that date. Autopay belongs to the schedule period, so turning it off
 * applies from that day and earlier dates stay paid.
 */
function occurrence(schedule, period, date, today) {
  const paid = Boolean(period.autopay && today && date <= today);

  return {
    ...entryDetails(period),
    id: occurrenceId(schedule.id, date),
    date,
    status: paid ? 'posted' : 'pending',
    settledOn: paid ? date : null,
    seriesId: schedule.id,
    occurrenceOn: date,
    version: period.version
  };
}

/**
 * Expand upcoming periods through the horizon and include one occurrence beyond it per active schedule.
 * With `today`, autopay occurrences on or before it read as paid.
 */
export function scheduledEntries(ledger, through, today = null) {
  const stored = new Set(ledger.entries.map(entry => entry.id));
  const generated = [];

  for (const schedule of ledger.schedules) {
    for (const period of schedule.periods) {
      for (const date of occurrenceDates(period, period.until ? through : null)) {
        if (stored.has(occurrenceId(schedule.id, date))) continue;

        generated.push(occurrence(schedule, period, date, today));

        if (date > through) break;
      }
    }
  }

  return [...ledger.entries, ...generated];
}

/**
 * Payday: the first date after `after` on which repeating income is still expected, or null without one. A pay
 * date you skipped or already received does not count; one you moved counts on its new date. Income added one
 * payment at a time does not set a payday.
 */
export function nextPayday(ledger, after) {
  const from = addDays(after, 1);
  const stored = new Map(ledger.entries.map(entry => [entry.id, entry]));
  let next = null;

  for (const schedule of ledger.schedules) {
    const period = schedule.periods.at(-1);

    if (schedule.paused || period?.kind !== 'income' || period.until !== null) continue;

    // The first date this schedule still expects pay; skipped and received dates are finite, so this stops.
    for (const date of occurrenceDates({ ...period, from: laterDate(period.from, from) })) {
      const entry = stored.get(occurrenceId(schedule.id, date));

      if (entry && entry.status !== 'pending') continue;

      const expected = entry?.date ?? date;

      // A pay date moved earlier than tomorrow is overdue, not the next payday.
      if (expected < from) continue;

      if (!next || expected < next) next = expected;

      break;
    }
  }

  return next;
}

/**
 * A stored entry, or the generated occurrence an `r:` identifier names, or null. With `today`, an autopay
 * occurrence on or before it reads as paid.
 * @param {import('./records.js').Ledger} ledger
 * @param {string} id
 * @param {string|null} [today]
 * @returns {import('./records.js').Entry|null}
 */
export function findEntry(ledger, id, today = null) {
  const stored = ledger.entries.find(entry => entry.id === id);

  if (stored) return stored;

  const match = /^r:([a-z0-9-]+):(\d{4}-\d{2}-\d{2})$/i.exec(id);

  if (!match) return null;

  const [, seriesId, date] = match;

  if (!isDate(date)) return null;

  const schedule = ledger.schedules.find(item => item.id === seriesId);
  const period = schedule?.periods.find(item => item.from <= date && (!item.until || date < item.until));

  if (!period) return null;

  const dates = occurrenceDates({ ...period, from: date }, date);

  return dates.next().value === date ? occurrence(schedule, period, date, today) : null;
}

function closePeriods(periods, from) {
  return periods.filter(period => period.from < from).map(period =>
    !period.until || period.until > from ? { ...period, until: from } : period
  );
}

/**
 * A new schedule whose first date has passed can record that date as already paid or received, so it
 * shows in Activity. It is stored under the occurrence's own identifier, which also replaces a pending
 * occurrence generated for today.
 */
function firstOccurrence(schedule, today) {
  const { anchor, id, version } = schedule;

  requireValid(anchor <= today, 'Only a first date on or before today can be recorded as paid.');

  return {
    ...entryDetails(schedule), id: occurrenceId(id, anchor), date: anchor, status: 'posted', settledOn: anchor,
    seriesId: id, occurrenceOn: anchor, version
  };
}

/**
 * Creating, editing and pausing take effect today, or from a later `from` date when the input names one, so an
 * edit made from one upcoming occurrence leaves the dates before it alone. An active period never rewrites prior dates.
 */
export function changeSchedule(ledger, input, today) {
  const { id, expectedVersion, paused = false, from = today } = input;

  requireValid(validId(id), 'Invalid schedule identifier.');
  requireValid(isDate(from) && from >= today, 'Changes to a schedule can start today at the earliest.');
  const existing = ledger.schedules.find(item => item.id === id);

  requireValid((existing?.version ?? null) === expectedVersion, 'This schedule changed in another tab. Reopen it and try again.');
  requireValid(typeof paused === 'boolean', 'Invalid schedule status.');
  const version = ledger.revision + 1;
  const details = scheduleDetails(input);
  const others = { ...ledger, schedules: ledger.schedules.filter(item => item.id !== id) };

  details.tags = matchTagSpelling(details.tags, ledgerTags(others));
  const periods = closePeriods(existing?.periods ?? [], from);

  if (!paused) periods.push({ ...details, from: laterDate(from, details.anchor), until: null, version });

  const schedule = { ...details, id, paused, periods, version };
  const entries = input.recordFirst && !existing ? [...ledger.entries, firstOccurrence(schedule, today)] : ledger.entries;

  return {
    ...ledger,
    entries,
    schedules: [...ledger.schedules.filter(item => item.id !== id), schedule]
  };
}

/** Unpaid occurrences go with the schedule. Recorded payments stay in the ledger as one-time entries. */
export function deleteSchedule(ledger, { id, expectedVersion }) {
  const schedule = ledger.schedules.find(item => item.id === id);

  if (!schedule) return ledger;

  requireValid(schedule.version === expectedVersion, 'This schedule changed in another tab. Reopen it and try again.');
  const version = ledger.revision + 1;
  const ids = new Set(ledger.entries.map(entry => entry.id));

  const entries = ledger.entries.flatMap(entry => {
    if (entry.seriesId !== id) return [entry];
    if (entry.status !== 'posted') return [];

    const detached = `${id.slice(0, 69)}-${entry.occurrenceOn}`;

    requireValid(!ids.has(detached), 'This schedule could not be deleted. Export a backup and try again.');
    ids.add(detached);

    return [{ ...entry, id: detached, seriesId: null, occurrenceOn: null, version }];
  });

  return { ...ledger, entries, schedules: ledger.schedules.filter(item => item !== schedule) };
}
