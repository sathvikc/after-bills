import { batch, effect } from 'lume-js';
import { backupDue } from '../domain/backup.js';
import { daysBetween } from '../domain/dates.js';
import { deriveLedger } from '../domain/ledger.js';
import { formatMoney } from '../domain/money.js';
import { ledgerTags, tagKey } from '../domain/records.js';
import { data, ui } from './store.js';
import { dateLabel, filterSummary, ledgerListing, nextPerSchedule, UNTAGGED } from './view-state.js';

const titles = { home: 'Home', ledger: 'Ledger', settings: 'Settings' };

function shell() {
  const page = ui.page;
  const loading = !data.ledger;

  batch(() => {
    ui.pageTitle = titles[page];
    ui.navHome = page === 'home' ? 'page' : null;
    ui.navLedger = page === 'ledger' ? 'page' : null;
    ui.navSettings = page === 'settings' ? 'page' : null;
    ui.loading = loading;
    ui.noStorageError = !ui.storageError;
    ui.noOfflineError = !ui.offlineError;
  });
}

function dashboard() {
  const ledger = data.ledger;
  const today = ui.today;

  ui.dashboard = ledger ? deriveLedger(ledger, today) : null;
}

/** The balance card, the two previews and the setup steps. */
function home() {
  const ledger = data.ledger;
  const view = ui.dashboard;
  const today = ui.today;
  const setupHidden = ui.setupHidden;

  if (!ledger || !view) return;

  const { currency } = ledger.settings;
  const cutoff = dateLabel(view.through, today);
  const short = view.available < 0n;
  const bills = view.pending.filter(entry => entry.kind === 'expense' && entry.date <= view.through).length;
  const cashDone = ledger.settings.openingBalance !== 0;
  const billsDone = ledger.schedules.some(item => item.kind === 'expense') || view.pending.some(entry => entry.kind === 'expense');
  const incomeDone = ledger.schedules.some(item => item.kind === 'income') || ledger.entries.some(entry => entry.kind === 'income');
  const recent = view.history.slice(0, 3).map(record => ({ key: record.id, record }));
  const upcoming = nextPerSchedule(view.pending, today).filter(entry => entry.kind === 'expense').slice(0, 3).map(record => ({ key: record.id, record }));

  batch(() => {
    ui.available = formatMoney(view.available, currency);
    ui.isShort = short;
    ui.notShort = !short;
    ui.cash = formatMoney(view.cash, currency);
    ui.reserved = formatMoney(view.reserved, currency);
    ui.shortfallText = short ? `Short ${formatMoney(-view.available, currency)} before ${cutoff}. ${bills === 1 ? '1 bill is due' : `${bills} bills are due`}. ` : '';
    ui.recentRows = recent;
    ui.hasRecent = recent.length > 0;
    ui.billRows = upcoming;
    ui.hasBills = upcoming.length > 0;
    ui.cashDone = cashDone;
    ui.cashPending = !cashDone;
    ui.incomeDone = incomeDone;
    ui.incomePending = !incomeDone;
    ui.billsDone = billsDone;
    ui.billsPending = !billsDone;
    ui.noSetup = setupHidden || (cashDone && incomeDone && billsDone);
  });
}

/** The ledger list, its result count and the filter button state. Runs only while Ledger is open. */
function ledgerScreen() {
  if (ui.page !== 'ledger') return;

  const ledger = data.ledger;
  const view = ui.dashboard;
  const { today, filter, search, activityKind: kind, tags: chosen } = ui;

  if (!ledger || !view) return;

  const tags = ledgerTags(ledger);
  const options = [...tags.map(item => ({ value: tagKey(item), label: `#${item}` })), { value: UNTAGGED, label: 'Untagged' }];
  // A chosen tag that no record carries any more stops filtering.
  const active = options.filter(option => chosen.includes(option.value));
  const listing = ledgerListing(ledger, view, { today, filter, search, kind, tags: active.map(option => option.value) });
  const filters = filterSummary({ filter, kind, tagLabels: active.map(option => option.label) });

  batch(() => {
    ui.typeHidden = filter !== 'activity';
    ui.tagOptions = options.map(option => ({ ...option, checked: active.includes(option) }));
    ui.noTags = !tags.length;
    ui.hasTags = tags.length > 0;
    ui.filterCount = filters.count ? String(filters.count) : '';
    ui.noFilters = !filters.count;
    ui.filterLabel = filters.count ? `Filters, ${filters.count} active` : 'Filters';
    ui.filterSummary = filters.summary;
    ui.groups = listing.groups;
    ui.emptyStates = listing.empty ? [listing.empty] : [];
    ui.resultStatus = listing.count === 1 ? '1 result' : `${listing.count} results`;
  });
}

/** The Home reminder after two weeks without an export, and the last export line in Settings. */
function backupReminder() {
  const ledger = data.ledger;
  const { today, lastExportOn } = ui;

  if (!ledger) return;

  const days = lastExportOn ? daysBetween(lastExportOn, today) : 0;

  batch(() => {
    ui.noBackupDue = !backupDue(lastExportOn, today, ledger.entries.length > 0 || ledger.schedules.length > 0);
    ui.backupTitle = !lastExportOn ? 'No backup yet' : days === 1 ? 'Last backup 1 day ago' : `Last backup ${days} days ago`;
    ui.backupInfo = lastExportOn ? `Last export ${dateLabel(lastExportOn, today)}.` : 'Not exported yet on this device.';
  });
}

/**
 * Derive every displayed value into `ui`, so the DOM only ever binds to flat keys and keyed lists.
 * @returns {() => void} Stops the derivations.
 */
export function deriveScreen() {
  const stops = [effect(shell), effect(dashboard), effect(home), effect(ledgerScreen), effect(backupReminder)];

  return () => stops.forEach(stop => stop());
}
