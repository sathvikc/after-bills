import { batch, effect } from 'lume-js';
import { deriveLedger } from '../domain/ledger.js';
import { formatMoney } from '../domain/money.js';
import { ledgerTags, tagKey } from '../domain/records.js';
import { data, ui } from './store.js';
import { dateLabel, filterSummary, ledgerListing, nextPerSchedule } from './view-state.js';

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
  const recent = view.history.slice(0, 3).map(record => ({ key: record.id, record }));
  const upcoming = nextPerSchedule(view.pending, today).filter(entry => entry.kind === 'expense').slice(0, 3).map(record => ({ key: record.id, record }));

  batch(() => {
    ui.available = formatMoney(view.available, currency);
    ui.isShort = short;
    ui.notShort = !short;
    ui.caption = view.hasPayday ? `After bills through payday, ${cutoff}` : `After bills due through ${cutoff}`;
    ui.cash = formatMoney(view.cash, currency);
    ui.reserved = formatMoney(view.reserved, currency);
    ui.shortfallText = short ? `Short ${formatMoney(-view.available, currency)} before ${cutoff}. ${bills === 1 ? '1 bill is due' : `${bills} bills are due`}. ` : '';
    ui.hintHidden = view.hasPayday || !setupHidden;
    ui.recentRows = recent;
    ui.hasRecent = recent.length > 0;
    ui.billRows = upcoming;
    ui.hasBills = upcoming.length > 0;
    ui.cashDone = cashDone;
    ui.cashPending = !cashDone;
    ui.paydayDone = view.hasPayday;
    ui.paydayPending = !view.hasPayday;
    ui.billsDone = billsDone;
    ui.billsPending = !billsDone;
    ui.noSetup = setupHidden || (cashDone && view.hasPayday && billsDone);
  });
}

/** The ledger list, its result count and the filter button state. Runs only while Ledger is open. */
function ledgerScreen() {
  if (ui.page !== 'ledger') return;

  const ledger = data.ledger;
  const view = ui.dashboard;
  const { today, filter, search, activityKind: kind, tag } = ui;

  if (!ledger || !view) return;

  const tags = ledgerTags(ledger);
  const active = tags.find(item => tagKey(item) === tag);
  const listing = ledgerListing(ledger, view, { today, filter, search, kind, tag: active ? tag : '' });
  const filters = filterSummary({ filter, kind, tag: active ? tag : '', tagLabel: active ?? '' });

  batch(() => {
    ui.isActivity = filter === 'activity';
    ui.isUpcoming = filter === 'upcoming';
    ui.isRecurring = filter === 'recurring';
    ui.typeHidden = filter !== 'activity';
    ui.tagOptions = [{ value: '', label: 'All tags' }, ...tags.map(item => ({ value: tagKey(item), label: `#${item}` }))];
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

/**
 * Derive every displayed value into `ui`, so the DOM only ever binds to flat keys and keyed lists.
 * @returns {() => void} Stops the derivations.
 */
export function deriveScreen() {
  const stops = [effect(shell), effect(dashboard), effect(home), effect(ledgerScreen)];

  return () => stops.forEach(stop => stop());
}
