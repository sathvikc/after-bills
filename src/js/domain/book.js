import { chartDetails } from './charts.js';
import { renameInFilter, settledKeys } from './filters.js';
import { addDays, isDate, laterDate, periodEnd } from './dates.js';
import { amountParts, partsTotal, transactionDetails, bookTags, matchTagSpelling, normalizeTags, requireValid, settingsDetails, tagKey, validId } from './records.js';
import { changeSchedule, findTransaction, scheduledTransactions } from './recurrence.js';
import { isMoney } from './money.js';
import { renameInHistory } from './history.js';

/**
 * Bills are held through the last day of this month, whenever pay arrives.
 * @param {string} today
 * @returns {{through: string}}
 */
export function reservationWindow(today) {
  return { through: periodEnd('month', today) };
}

function calculateBalances(book, transactions, through) {
  let cash = BigInt(book.settings.openingBalance);
  let reserved = 0n;

  for (const transaction of transactions) {
    if (transaction.status === 'posted') cash += BigInt(transaction.amount) * (transaction.kind === 'income' ? 1n : -1n);
    if (transaction.status === 'pending' && transaction.kind === 'expense' && transaction.date <= through) reserved += BigInt(transaction.amount);
  }

  return { cash, reserved, available: cash - reserved };
}

/**
 * Balances, the reservation window, unpaid transactions in date order, recorded history newest first, and the
 * cash balance right after each recorded transaction, counted up from the opening balance in history order.
 * @param {import('./records.js').Book} book
 * @param {string} today
 * @returns {{through: string, cash: bigint, reserved: bigint, available: bigint, pending: import('./records.js').Transaction[], history: import('./records.js').Transaction[], balances: Map<string, bigint>}}
 */
export function deriveBook(book, today) {
  const window = reservationWindow(today);
  const transactions = scheduledTransactions(book, laterDate(window.through, addDays(today, 90)), today);

  const pending = transactions.filter(transaction => transaction.status === 'pending')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const history = transactions.filter(transaction => transaction.status === 'posted')
    .sort((a, b) => b.settledOn.localeCompare(a.settledOn) || b.version - a.version);

  const balances = new Map();
  let running = BigInt(book.settings.openingBalance);

  for (const transaction of history.toReversed()) {
    running += BigInt(transaction.amount) * (transaction.kind === 'income' ? 1n : -1n);
    balances.set(transaction.id, running);
  }

  return { ...window, ...calculateBalances(book, transactions, window.through), pending, history, balances };
}

function replaceTransaction(book, transaction) {
  return {
    ...book,
    transactions: [...book.transactions.filter(item => item.id !== transaction.id), { ...transaction, version: book.revision + 1 }]
  };
}

function checkVersion(transaction, expectedVersion) {
  requireValid((transaction?.version ?? null) === expectedVersion, 'This transaction changed in another tab. Reopen it and try again.');
}

/**
 * Manual transactions on or before today post immediately. An existing bill stays pending until settled. A one-time
 * transaction can be made of several amounts (`parts`), each adding or taking away on its own date; its amount is
 * their total and the first one sits on the transaction's date. Saving without parts gives it a plain amount again.
 */
export function saveTransaction(book, input, today) {
  const existing = findTransaction(book, input.id, today);

  checkVersion(existing, input.expectedVersion);
  requireValid(existing || validId(input.id), 'Invalid transaction identifier.');
  requireValid(!existing || existing.status !== 'skipped', 'This occurrence has been skipped.');
  requireValid(isDate(input.date), 'Enter a valid date.');
  const parts = amountParts(input.parts);

  requireValid(!parts || !(existing?.seriesId ?? null), 'Only a one-time transaction can be made of several amounts.');
  const others = { ...book, transactions: book.transactions.filter(transaction => transaction.id !== input.id) };
  const details = transactionDetails(parts ? { ...input, amount: partsTotal(parts) } : input);

  details.tags = matchTagSpelling(details.tags, bookTags(others));

  requireValid(!existing || existing.kind === details.kind, 'The type of an existing transaction cannot change.');
  requireValid(existing?.status !== 'posted' || input.date <= today, 'A recorded transaction cannot be moved to a future date.');
  const status = existing?.status ?? (input.date > today ? 'pending' : 'posted');
  return replaceTransaction(book, {
    ...details,
    ...parts && { parts: [{ ...parts[0], on: input.date }, ...parts.slice(1)] },
    id: input.id,
    date: existing?.status === 'posted' ? existing.date : input.date,
    status,
    settledOn: status === 'posted' ? input.date : null,
    seriesId: existing?.seriesId ?? null,
    occurrenceOn: existing?.occurrenceOn ?? null
  });
}

/** A settlement replaces one pending transaction. A committed retry returns the same book. */
export function settleTransaction(book, { id, expectedVersion, amount, date }, today) {
  const transaction = findTransaction(book, id, today);

  if (transaction?.status === 'posted') return book;

  checkVersion(transaction, expectedVersion);
  requireValid(transaction?.status === 'pending', 'This scheduled transaction is no longer available.');
  requireValid(isMoney(amount), 'Enter a valid actual amount.');
  requireValid(isDate(date) && date <= today, 'Enter an actual date on or before today.');

  // Amounts that no longer add up to what was paid give way to the plain amount.
  const { parts, ...rest } = transaction;
  const kept = parts && partsTotal(parts) === amount ? { parts } : {};

  return replaceTransaction(book, { ...rest, ...kept, status: 'posted', amount, settledOn: date });
}

/** Put back the pending bill a payment replaced. A committed retry returns the same book. */
export function undoSettle(book, { id, expectedVersion, previous, stored }) {
  const transaction = book.transactions.find(item => item.id === id);

  if (transaction?.status === 'pending' || (!transaction && !stored)) return book;

  checkVersion(transaction, expectedVersion);
  requireValid(transaction.status === 'posted' && previous?.id === id && previous.status === 'pending', 'This payment can no longer be undone.');

  if (stored) return replaceTransaction(book, previous);

  return { ...book, transactions: book.transactions.filter(item => item.id !== id) };
}

/**
 * Leave one unpaid recurring occurrence out. A committed retry returns the same book.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number|null}} input
 * @returns {import('./records.js').Book}
 */
export function skipTransaction(book, { id, expectedVersion }) {
  const transaction = findTransaction(book, id);

  if (transaction?.status === 'skipped') return book;

  checkVersion(transaction, expectedVersion);
  requireValid(transaction?.status === 'pending' && transaction.seriesId, 'Only an unpaid or unreceived recurring transaction can be skipped.');

  return replaceTransaction(book, { ...transaction, status: 'skipped' });
}

/**
 * Remove a transaction. A date of a schedule, paid or not, is kept as skipped instead, so it never comes back as
 * unpaid; the schedule and its other dates stay as they are. A committed retry returns the same book.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number|null}} input
 * @param {string|null} [today]
 * @returns {import('./records.js').Book}
 */
export function deleteTransaction(book, { id, expectedVersion }, today = null) {
  const transaction = findTransaction(book, id, today);

  if (!transaction || transaction.status === 'skipped') return book;

  checkVersion(transaction, expectedVersion);

  if (transaction.seriesId) return replaceTransaction(book, { ...transaction, status: 'skipped', settledOn: null });

  return { ...book, transactions: book.transactions.filter(item => item.id !== id) };
}

/**
 * Turn a one-time transaction into a repeating schedule in one change: the transaction is removed and the schedule
 * starts on the given first date, recording that date as paid when the input asks for it.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number}} transaction
 * @param {any} schedule Input for changeSchedule, with a new ID.
 * @param {string} today
 * @returns {import('./records.js').Book}
 */
export function repeatTransaction(book, transaction, schedule, today) {
  requireValid(book.transactions.some(item => item.id === transaction.id), 'This transaction was deleted in another tab.');
  requireValid(schedule.expectedVersion === null, 'Invalid schedule.');

  return changeSchedule(deleteTransaction(book, transaction), schedule, today);
}

/**
 * Change one unpaid recurring occurrence and every later date of its schedule, like "this and following events" in a
 * calendar. The schedule takes the new amount, description and tags from the occurrence's own date, or from today when
 * that date has passed. It can also take a new repeat, end date and autopay, or pause from that date. A new date, or a
 * new repeat, starts the series again from that date, so later dates move with it; the old date goes. Otherwise the
 * occurrence itself is saved too when the schedule change does not reach it: it is overdue or was edited on its own
 * before. Dates already edited on their own keep their details.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number, scheduleVersion: number, currency: string, kind: string, amount: number,
 *   description: string, tags: string[], date: string, frequency?: string, every?: number, endsOn?: string|null,
 *   autopay?: boolean, paused?: boolean}} input
 * @param {string} today
 * @returns {import('./records.js').Book}
 */
export function changeFromOccurrence(book, input, today) {
  const transaction = findTransaction(book, input.id, today);

  checkVersion(transaction, input.expectedVersion);
  requireValid(transaction?.status === 'pending' && transaction.seriesId, 'This date is no longer unpaid. Reopen it and try again.');
  requireValid(isDate(input.date), 'Enter a valid date.');

  const schedule = book.schedules.find(item => item.id === transaction.seriesId);

  requireValid(schedule && !schedule.paused && !(schedule.endsOn && schedule.endsOn < today), 'Only a running schedule can change from this date on.');
  requireValid(schedule.version === input.scheduleVersion, 'This schedule changed in another tab. Reopen it and try again.');
  requireValid(transaction.kind === input.kind, 'The type of an existing transaction cannot change.');

  const { id, paused, periods, version, every: _every, ...current } = schedule;
  const repeat = input.frequency
    ? { frequency: input.frequency, ...input.every !== undefined && { every: input.every } }
    : { frequency: schedule.frequency, ...schedule.every !== undefined && { every: schedule.every } };
  const settings = { ...input.endsOn !== undefined && { endsOn: input.endsOn }, ...input.autopay !== undefined && { autopay: input.autopay } };
  const moved = input.date !== transaction.occurrenceOn;
  const pausing = input.paused === true;
  const restart = !pausing && (moved || repeat.frequency !== schedule.frequency || repeat.every !== schedule.every);

  requireValid(!pausing || !moved, 'Pause from this date, or move it, but not both at once.');
  requireValid(!(restart && moved) || input.date >= today, 'To move this and later dates, pick today or a later date.');

  const from = laterDate(today, moved && input.date < transaction.occurrenceOn ? input.date : transaction.occurrenceOn);
  const details = { kind: input.kind, amount: input.amount, description: input.description, tags: input.tags };
  const changed = changeSchedule(book, {
    ...current, ...repeat, ...settings, ...details, ...restart && { anchor: input.date }, id, expectedVersion: version, from, paused: pausing
  }, today);
  const stored = book.transactions.some(item => item.id === transaction.id);
  // The old date still shows when it was stored, or is overdue and so lies before the change.
  const stillShown = stored || transaction.occurrenceOn < from;

  if (moved || pausing) {
    if (!stillShown) return changed;

    return skipTransaction(changed, { id: transaction.id, expectedVersion: findTransaction(changed, transaction.id).version });
  }

  if (!stillShown) return changed;

  return saveTransaction(changed, { ...details, id: transaction.id, date: input.date, expectedVersion: findTransaction(changed, transaction.id, today).version }, today);
}

/**
 * Change a date of a schedule, paid or not, together with the schedule from today: the date gets the new details and
 * date, and the schedule takes them on from today, with its repeat, end date, autopay and pause. A new repeat counts
 * from this date. This is the This and later dates choice for a paid date and for a schedule that is paused or ended;
 * an unpaid date of a running schedule uses changeFromOccurrence, which moves the series with it.
 * @param {import('./records.js').Book} book
 * @param {{id: string, expectedVersion: number, scheduleVersion: number, kind: string, amount: number, description: string,
 *   tags: string[], date: string, frequency: string, every?: number, endsOn: string|null, autopay: boolean, paused: boolean}} input
 * @param {string} today
 * @returns {import('./records.js').Book}
 */
export function changeRecordAndSchedule(book, input, today) {
  const transaction = findTransaction(book, input.id, today);

  checkVersion(transaction, input.expectedVersion);
  requireValid(transaction?.seriesId && transaction.status !== 'skipped', 'This date is no longer part of a schedule. Reopen it and try again.');

  const schedule = book.schedules.find(item => item.id === transaction.seriesId);

  requireValid(schedule, 'This schedule was deleted in another tab.');
  requireValid(schedule.version === input.scheduleVersion, 'This schedule changed in another tab. Reopen it and try again.');
  requireValid(transaction.kind === input.kind, 'The type of an existing transaction cannot change.');

  const { id, paused, periods, version, every: _every, ...current } = schedule;
  const repeat = { frequency: input.frequency, ...input.every !== undefined && { every: input.every } };
  const restart = repeat.frequency !== schedule.frequency || repeat.every !== schedule.every;
  const details = { kind: input.kind, amount: input.amount, description: input.description, tags: input.tags };
  const changed = changeSchedule(book, {
    ...current, ...repeat, ...details, endsOn: input.endsOn, autopay: input.autopay, ...restart && { anchor: transaction.occurrenceOn },
    id, expectedVersion: version, paused: input.paused
  }, today);

  return saveTransaction(changed, { ...details, id: transaction.id, date: input.date, expectedVersion: findTransaction(changed, transaction.id, today).version }, today);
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
    requireValid(book.transactions.length === 0 && book.schedules.length === 0 &&
      book.settings.openingBalance === 0, 'Currency can change only before recording amounts.');
  }

  const updates = Object.fromEntries(changed.map(key => [key, settings[key]]));

  return { ...book, settings: { ...current, ...updates } };
}

/**
 * Rename a tag on every transaction, schedule and chart. Renaming onto a tag already in use merges the two under the
 * existing spelling; a change of case alone respells the tag. Changed records get a new version, so a form
 * still open on one of them is refused instead of saving the old name back. The changes take the new name too, so
 * a search or filter over changes finds it.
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
    transactions: book.transactions.map(record),
    schedules: book.schedules.map(schedule => {
      const periods = schedule.periods.map(record);
      const changed = carries(schedule.tags) || periods.some((period, index) => period !== schedule.periods[index]);

      return changed ? { ...record(schedule), periods, version } : schedule;
    }),
    changes: renameInHistory(book.changes, swap, old),
    charts: (book.charts ?? []).map(chart => ([chart.tags, chart.hidden, chart.filter?.include, chart.filter?.exclude].some(carries) || chart.displayOrder?.includes(`t:${old}`)) ? renamedChart(chart, swap, old, spelled) : chart)
  };
}

/**
 * A chart with a tag renamed in every list it uses. When the rename merges a picked tag into one the chart's
 * filter requires or excludes, a chart of picked tags could have no row left; the picked tags then win and leave
 * the filter instead.
 * @param {import('./charts.js').Chart} chart
 * @param {(tags: string[]) => string[]} swap
 * @returns {import('./charts.js').Chart}
 */
function renamedChart(chart, swap, old, spelled) {
  const renamed = { ...chart, tags: swap(chart.tags) };

  if (chart.hidden) renamed.hidden = swap(chart.hidden);
  if (chart.filter) renamed.filter = renameInFilter(chart.filter, swap);
  if (chart.displayOrder) renamed.displayOrder = chart.displayOrder.map(key => key === `t:${old}` ? `t:${tagKey(spelled)}` : key);

  const picked = new Set(renamed.tags.map(tagKey));
  const settled = settledKeys(renamed.filter);

  if (renamed.filter && renamed.rest !== 'tags' && renamed.tags.every(tag => settled.has(tagKey(tag)))) {
    const open = tags => tags.filter(tag => !picked.has(tagKey(tag)));

    renamed.filter = { ...renamed.filter, include: open(renamed.filter.include), exclude: open(renamed.filter.exclude) };
  }

  return chartDetails(renamed);
}
