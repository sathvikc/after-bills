import { batch, effect } from 'lume-js';
import { backupDue } from '../domain/backup.js';
import { spendingBreakdown } from '../domain/charts.js';
import { daysBetween } from '../domain/dates.js';
import { deriveLedger } from '../domain/ledger.js';
import { formatMoney } from '../domain/money.js';
import { ledgerTags, tagKey } from '../domain/records.js';
import { data, ui } from './store.js';
import { dateLabel, filterSummary, ledgerListing, nextPerSchedule, recordYears, tagsLabel, UNTAGGED } from './view-state.js';

const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

const titles = { home: 'Home', ledger: 'Ledger', charts: 'Charts', settings: 'Settings' };

function shell() {
  const page = ui.page;
  const loading = !data.ledger;

  batch(() => {
    ui.pageTitle = titles[page];
    ui.navHome = page === 'home' ? 'page' : null;
    ui.navLedger = page === 'ledger' ? 'page' : null;
    ui.navCharts = page === 'charts' ? 'page' : null;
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
  const { today, filter, search, activityKind: kind, tags: chosen, ledgerYear: year } = ui;
  const month = year ? ui.ledgerMonth : '';

  if (!ledger || !view) return;

  const tags = ledgerTags(ledger);
  const options = [...tags.map(item => ({ value: tagKey(item), label: `#${item}` })), { value: UNTAGGED, label: 'Untagged' }];
  // A chosen tag that no record carries any more stops filtering.
  const active = options.filter(option => chosen.includes(option.value));
  const tagLabels = active.map(option => option.label);
  const period = month ? `${year}-${month}` : year;
  const periodLabel = month ? monthName.format(new Date(`${period}-01T00:00`)) : year;
  const listing = ledgerListing(ledger, view, { today, filter, search, kind, tags: active.map(option => option.value), period });
  const filters = filterSummary({ filter, kind, tagLabels, periodLabel });

  batch(() => {
    ui.typeHidden = filter !== 'activity';
    ui.tagOptions = options.map(option => ({ ...option, checked: active.includes(option) }));
    ui.tagChoiceLabel = tagsLabel(tagLabels);
    ui.yearOptions = [{ value: '', label: 'All years' }, ...recordYears([...view.history, ...view.pending], today).map(value => ({ value, label: value }))];
    ui.monthLocked = !year;
    ui.periodHidden = filter === 'recurring';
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

/** A share of the month's spending as a whole percent, with "<1%" for a sliver rather than "0%". */
function percent(amount, total) {
  const value = Math.round(amount / total * 100);

  return value === 0 && amount > 0 ? '<1%' : `${value}%`;
}

/**
 * Donut stops as a conic-gradient, slices in list order with a thin surface gap between them.
 * @param {{amount: number, color: string}[]} rows
 * @param {number} total
 */
function donutGradient(rows, total) {
  if (rows.length === 1) return `conic-gradient(${rows[0].color} 0 360deg)`;

  const gap = 1.5;
  let start = 0;

  const stops = rows.map(row => {
    const end = start + row.amount / total * 360;
    const stop = `${row.color} ${start.toFixed(2)}deg ${Math.max(start, end - gap).toFixed(2)}deg, var(--paper) 0 ${end.toFixed(2)}deg`;

    start = end;

    return stop;
  });

  return `conic-gradient(${stops.join(', ')})`;
}

/** The chosen chart for the chosen month: income, spending, the donut and its rows. Runs only while Charts is open. */
function chartsScreen() {
  if (ui.page !== 'charts') return;

  const ledger = data.ledger;
  const view = ui.dashboard;

  if (!ledger || !view) return;

  const charts = ledger.charts;
  const { chartYear: year, chartMonth: monthPart, today } = ui;
  // A month, or the whole year when no month is chosen; never later than now.
  const month = monthPart ? `${year}-${monthPart}` : year;
  const latest = monthPart ? today.slice(0, 7) : today.slice(0, 4);
  const chart = charts.find(item => item.id === ui.chartId) ?? charts[0];
  const { currency } = ledger.settings;
  const breakdown = spendingBreakdown(view.history, chart?.tags ?? [], month);
  const net = breakdown.received - breakdown.spent;

  // Colors follow each tag's place in the chart, so sorting by amount never repaints a tag.
  const rows = [
    ...breakdown.slices.map((slice, index) => ({ key: `t:${tagKey(slice.tag)}`, label: `#${slice.tag}`, amount: slice.amount, color: `var(--series-${index + 1})` }))
      .filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount),
    ...(breakdown.other > 0 ? [{ key: 'other', label: 'Other', amount: breakdown.other, color: 'var(--series-other)' }] : [])
  ].map(row => ({
    ...row, money: formatMoney(row.amount, currency), share: percent(row.amount, breakdown.spent),
    width: `${(row.amount / largestAmount(breakdown) * 100).toFixed(2)}%`
  }));

  batch(() => {
    ui.chartChoices = charts.map(item => ({ value: item.id, label: item.name, selected: item === chart }));
    ui.hasCharts = charts.length > 0;
    ui.noCharts = !charts.length;
    ui.singleChart = charts.length < 2;
    ui.chartMonthLabel = monthPart ? monthName.format(new Date(`${month}-01T00:00`)) : year;
    ui.chartAtLatest = month >= latest;
    ui.chartYearOptions = [...new Set([...recordYears(view.history, today), year])].sort().reverse().map(value => ({ value, label: value }));
    ui.chartReceived = formatMoney(breakdown.received, currency);
    ui.chartSpent = formatMoney(breakdown.spent, currency);
    ui.chartNet = formatMoney(net, currency);
    ui.chartNetNegative = net < 0;
    ui.chartRows = rows;
    ui.chartGradient = rows.length ? donutGradient(rows, breakdown.spent) : '';
    ui.hasSpending = rows.length > 0;
    ui.noSpending = !rows.length;
    ui.chartSummary = rows.map(row => `${row.label} ${row.money}, ${row.share}`).join('; ');
  });
}

/** The largest row, which fills the bar track; every other bar is relative to it. */
function largestAmount(breakdown) {
  return Math.max(breakdown.other, ...breakdown.slices.map(slice => slice.amount));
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
  const stops = [effect(shell), effect(dashboard), effect(home), effect(ledgerScreen), effect(chartsScreen), effect(backupReminder)];

  return () => stops.forEach(stop => stop());
}
