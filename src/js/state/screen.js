import { batch, effect } from 'lume-js';
import { backupDue } from '../domain/backup.js';
import { chartOrder, spendingBreakdown, spendingTags, usualTagOrder } from '../domain/charts.js';
import { addDays, daysBetween, periodEnd, periodStart, stepPeriod } from '../domain/dates.js';
import { deriveLedger } from '../domain/ledger.js';
import { formatMoney } from '../domain/money.js';
import { ledgerTags, tagKey } from '../domain/records.js';
import { seriesColor } from './palette.js';
import { remotes } from './remotes.js';
import { data, ui } from './store.js';
import { dateLabel, filterSummary, tagFilterOptions, upcomingHint, fullDateLabel, momentLabel, ledgerListing, nextPerSchedule, recordYears, tagsLabel, UNTAGGED } from './view-state.js';

const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const monthOnly = new Intl.DateTimeFormat(undefined, { month: 'long' });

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

/** The balance card (free to spend, have now, hold for bills, spent this month), the two previews and the setup steps. */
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
  const monthStart = periodStart('month', today);
  const monthEnd = periodEnd('month', today);
  const spent = view.history.filter(entry => entry.kind === 'expense' && entry.settledOn >= monthStart && entry.settledOn <= monthEnd)
    .reduce((sum, entry) => sum + BigInt(entry.amount), 0n);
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
    ui.spent = formatMoney(spent, currency);
    ui.spentLabel = `Spent in ${monthOnly.format(new Date(`${today}T00:00`))}`;
    // Bills are held to month end; only a payday after it stretches the hold, and then the card says so.
    ui.holdNote = view.through > monthEnd ? `Holding bills through your next payday, ${cutoff}.` : '';
    ui.noHoldNote = view.through <= monthEnd;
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
  const { options, active } = tagFilterOptions(tags, chosen);
  const tagLabels = active.map(option => option.label);
  const period = month ? `${year}-${month}` : year;
  const periodLabel = month ? monthName.format(new Date(`${period}-01T00:00`)) : year;
  // A chart row opened here filters with the chart's own counting rule; it goes away with its chart.
  const listing = ledgerListing(ledger, view, { today, filter, search, kind, tags: active.map(option => option.value), period });
  const filters = filterSummary({ filter, kind, tagLabels, periodLabel });

  batch(() => {
    ui.typeHidden = filter !== 'activity';
    // "All tags" comes first and stands for no tag filter, so one tap clears every chosen tag.
    ui.tagOptions = options;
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
    ui.noUpcomingHint = !upcomingHint({ filter, period, count: listing.count });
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

/** Units the period switch offers, in order. Quarter and half-year slot in here once dates.js knows them. */
const periodUnits = [{ value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }];

/** "December 2026" for a month, "2026" for a year. */
function periodLabel(unit, start) {
  return unit === 'year' ? start.slice(0, 4) : monthName.format(new Date(`${start}T00:00`));
}

/** The chosen chart for the chosen period: income, spending, the donut and its rows. Runs only while Charts is open. */
function chartsScreen() {
  if (ui.page !== 'charts') return;

  const ledger = data.ledger;
  const view = ui.dashboard;

  if (!ledger || !view) return;

  const charts = ledger.charts;
  const { chartUnit: unit, chartStart: start, today } = ui;
  const latest = periodStart(unit, today);
  // The jump list runs from now back to the first posted entry, and always holds the period on screen.
  const first = view.history.reduce((date, entry) => entry.settledOn && entry.settledOn < date ? entry.settledOn : date, start < today ? start : today);
  const earliest = periodStart(unit, first);
  const chart = charts.find(item => item.id === ui.chartId) ?? charts[0];
  const { currency } = ledger.settings;
  const allTags = usualTagOrder(ledger);
  const breakdown = spendingBreakdown(view.history, chart ?? { tags: [], rest: 'other' }, { from: start, to: periodEnd(unit, start) }, allTags);
  const everyTag = chart?.rest === 'tags';
  const hidden = chart?.rest === 'hide';
  const net = breakdown.received - breakdown.spent;
  // A tag keeps its color whatever the period: its place in the chart, then its place in the ledger's tag list.
  const slots = new Map(chartOrder(chart ?? { tags: [], rest: 'other' }, allTags).map((tag, index) => [tagKey(tag), index]));
  const periods = [];

  for (let period = latest; period >= earliest; period = stepPeriod(unit, period, -1)) periods.push({ value: period, label: periodLabel(unit, period) });

  // Hiding the rest leaves the chart's own tags as the whole: shares and the donut cover only them.
  const total = hidden ? breakdown.slices.reduce((sum, slice) => sum + slice.amount, 0) : breakdown.spent;
  const viewName = ui.chartView;

  // Other opens the Ledger on the tags it covers: the hidden ones, or every spending tag the chart did not pick plus Untagged.
  // Like any tag row, the list also holds expenses that count elsewhere because they carry a higher tag too.
  const picked = new Set((chart?.tags ?? []).map(tagKey));
  const otherTags = everyTag
    ? (chart.hidden ?? []).map(tagKey)
    : [...spendingTags(ledger).map(tagKey).filter(key => !picked.has(key)), UNTAGGED];

  // A period's rows: tags by amount, then Untagged and Other. The same rows color the donut and each month's bar.
  const rowsOf = part => [
    ...part.slices.filter(slice => slice.amount > 0).sort((a, b) => b.amount - a.amount)
      .map(slice => ({ key: `t:${tagKey(slice.tag)}`, filterTags: [tagKey(slice.tag)], label: `#${slice.tag}`, amount: slice.amount, slot: slots.get(tagKey(slice.tag)) ?? slots.size, color: seriesColor(slots.get(tagKey(slice.tag)) ?? slots.size) })),
    ...(part.untagged > 0 ? [{ key: 'untagged', filterTags: [UNTAGGED], label: 'Untagged', amount: part.untagged, color: 'var(--series-other)' }] : []),
    ...(part.other > 0 && !hidden ? [{ key: 'other', filterTags: otherTags, label: 'Other', amount: part.other, color: everyTag ? 'color-mix(in srgb, var(--series-other) 50%, var(--paper))' : 'var(--series-other)' }] : [])
  ];
  // What the chart totals: everything spent, or only the picked tags when the rest is hidden.
  const totalOf = part => hidden ? part.slices.reduce((sum, slice) => sum + slice.amount, 0) : part.spent;
  const breakdownOf = (range, entries = view.history) => spendingBreakdown(entries, chart ?? { tags: [], rest: 'other' }, range, allTags);
  const shown = rowsOf(breakdown);

  const largest = Math.max(...shown.map(row => row.amount));
  const rows = shown.map(row => ({ ...row, money: formatMoney(row.amount, currency), share: percent(row.amount, total), width: `${(row.amount / largest * 100).toFixed(2)}%` }));

  batch(() => {
    ui.chartShownId = chart?.id ?? '';
    ui.chartChoices = charts.map(item => ({ value: item.id, label: item.name, selected: item === chart }));
    ui.hasCharts = charts.length > 0;
    ui.noCharts = !charts.length;
    ui.chartUnitChoices = periodUnits.map(choice => ({ ...choice, selected: choice.value === unit }));
    ui.chartPeriodOptions = periods;
    ui.chartPeriodLabel = periodLabel(unit, start);
    ui.chartAtLatest = start >= latest;
    ui.chartAtEarliest = start <= earliest;
    ui.chartReceived = formatMoney(breakdown.received, currency);
    ui.chartSpent = formatMoney(breakdown.spent, currency);
    ui.chartNet = formatMoney(net, currency);
    ui.chartNetNegative = net < 0;
    ui.chartRows = rows;
    ui.chartGradient = rows.length ? donutGradient(rows, total) : '';
    ui.chartTotal = formatMoney(total, currency);
    // Only these tags: the hole shows their total and what share of all spending it is, e.g. "5% of $2,247.94 spent".
    ui.chartCaption = hidden && total ? `${percent(total, breakdown.spent)} of ${formatMoney(breakdown.spent, currency)} spent` : 'spent';
    ui.chartEmpty = hidden && breakdown.spent > 0 ? 'Nothing tagged for this chart in this period.' : 'Expenses you record in this period appear here.';
    ui.hasSpending = rows.length > 0;
    ui.noSpending = !rows.length;
    ui.chartSummary = rows.map(row => `${row.label} ${row.money}, ${row.share}`).join('; ');
    ui.notShare = viewName !== 'share';
    ui.notPace = viewName !== 'pace';
    ui.notBars = viewName !== 'bars';

    if (viewName === 'pace') Object.assign(ui, pace(unit, start, today, breakdownOf, totalOf, currency));

    if (viewName === 'bars') ui.chartBars = bars(unit, start, today, breakdownOf, totalOf, rowsOf, currency);
  });
}

const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const narrowMonth = new Intl.DateTimeFormat(undefined, { month: 'narrow', timeZone: 'UTC' });

/**
 * Pace: the chart's running total through the period, day by day (a month) or month by month (a year), drawn
 * against the whole previous period. The current period stops at today. Paths use a 100 x 40 box.
 */
function pace(unit, start, today, breakdownOf, totalOf, currency) {
  const stepUnit = unit === 'year' ? 'month' : 'day';
  const steps = from => {
    const end = periodEnd(unit, from);
    const list = [];

    for (let day = from; day <= end; day = stepUnit === 'day' ? addDays(day, 1) : stepPeriod('month', day, 1)) list.push(day);

    return list;
  };
  // Each step's running total, counting only entries inside the period so a step looks at a short list.
  const running = (from, upTo) => {
    const end = periodEnd(unit, from);
    const inPeriod = ui.dashboard.history.filter(entry => entry.settledOn && entry.settledOn >= from && entry.settledOn <= end);
    let sum = 0;

    return steps(from).filter(day => day <= upTo).map(day => {
      sum += totalOf(breakdownOf({ from: day, to: stepUnit === 'day' ? day : periodEnd('month', day) }, inPeriod));

      return { day, sum };
    });
  };
  const before = stepPeriod(unit, start, -1);
  const now = running(start, today);
  const then = running(before, '9999-12-31');
  const width = Math.max(steps(start).length, then.length) - 1 || 1;
  const top = Math.max(1, ...now.map(point => point.sum), ...then.map(point => point.sum));
  const x = index => (index / width * 100).toFixed(2);
  const y = sum => (40 - sum / top * 38).toFixed(2);
  const path = points => points.map((point, index) => `${index ? 'L' : 'M'}${x(index)} ${y(point.sum)}`).join(' ');
  const at = Math.min(ui.paceAt >= 0 ? ui.paceAt : now.length - 1, Math.max(now.length, then.length) - 1);
  const label = day => stepUnit === 'day' ? dateLabel(day, day) : `${shortMonth.format(new Date(day))} ${day.slice(0, 4)}`;
  const point = (points, index) => points[Math.min(index, points.length - 1)];
  const readout = points => points.length ? `${label(point(points, at).day)}: ${formatMoney(point(points, at).sum, currency)}` : 'Nothing yet';

  return {
    pacePath: now.length > 1 ? path(now) : now.length ? `M0 ${y(now[0].sum)} L0.5 ${y(now[0].sum)}` : '',
    paceLastPath: path(then),
    paceAtX: x(Math.max(at, 0)),
    paceSteps: width,
    paceNow: readout(now),
    paceThen: readout(then),
    paceFirst: stepUnit === 'day' ? '1' : narrowMonth.format(new Date(start)),
    paceLast: stepUnit === 'day' ? String(width + 1) : narrowMonth.format(new Date(periodEnd(unit, start))),
    paceSummary: `Spending so far, ${readout(now)}; previous period ${readout(then)}`
  };
}

/**
 * Bars: what the chart counted on each day of a month, or in each month of a year, stacked like the donut.
 * The step holding today is marked.
 */
function bars(unit, start, today, breakdownOf, totalOf, rowsOf, currency) {
  const end = periodEnd(unit, start);
  const daily = unit === 'month';
  const inPeriod = ui.dashboard.history.filter(entry => entry.settledOn && entry.settledOn >= start && entry.settledOn <= end);
  const steps = [];

  for (let from = start; from <= end; from = daily ? addDays(from, 1) : stepPeriod('month', from, 1)) {
    const to = daily ? from : periodEnd('month', from);
    const part = breakdownOf({ from, to }, inPeriod);

    steps.push({ from, to, total: totalOf(part), rows: rowsOf(part) });
  }

  const top = Math.max(1, ...steps.map(step => step.total));

  return steps.map(({ from, to, total, rows }) => {
    let low = 0;
    // Stack in the chart's order, not by amount, so a tag sits at the same height in every bar.
    const stops = [...rows].sort((a, b) => (a.slot ?? Infinity) - (b.slot ?? Infinity)).map(row => {
      const high = low + row.amount / (total || 1) * 100;
      const stop = `${row.color} ${low.toFixed(2)}% ${high.toFixed(2)}%`;

      low = high;

      return stop;
    });
    const day = Number(from.slice(8));

    return {
      from,
      // Days are labelled weekly (1, 8, 15, 22, 29) so the numbers fit under thin bars.
      label: daily ? (day % 7 === 1 ? String(day) : '') : narrowMonth.format(new Date(from)),
      height: `${(total / top * 100).toFixed(2)}%`,
      fill: stops.length ? `linear-gradient(to top, ${stops.join(', ')})` : 'none',
      current: today >= from && today <= to,
      name: `${daily ? dateLabel(from, today) : monthName.format(new Date(`${from}T00:00`))}, ${formatMoney(total, currency)}`
    };
  });
}

/** The Home reminder after two weeks without an export, and the last export line in Settings. */
function backupReminder() {
  const ledger = data.ledger;
  const { today, lastExportOn } = ui;

  if (!ledger) return;

  const days = lastExportOn ? daysBetween(lastExportOn, today) : 0;
  const remote = remotes[ui.connectedRemote];

  batch(() => {
    // A paused or failed sync shows on Home at once, not after the two-week reminder.
    ui.noBackupAttention = !remote || !ui.remoteError;
    ui.backupAttention = !ui.noBackupAttention;
    ui.noBackupDue = ui.noBackupAttention && !backupDue(lastExportOn, today, ledger.entries.length > 0 || ledger.schedules.length > 0);
    ui.backupTitle = !ui.noBackupAttention ? `Your ${remote.label} backup needs attention` : !lastExportOn ? 'No backup yet' : days === 1 ? 'Last backup 1 day ago' : `Last backup ${days} days ago`;
    ui.backupInfo = ui.lastBackupAt ? `Last backup ${momentLabel(ui.lastBackupAt)}.` : lastExportOn ? `Last backup ${fullDateLabel(lastExportOn)}.` : 'Not backed up yet on this device.';
    ui.notLocalTab = ui.backupTab !== 'local';
    ui.notGistTab = ui.backupTab !== 'gist';
    ui.notRemote = !remote;
    ui.noRemoteError = !ui.remoteError;
    ui.remoteStatus = remote ? `Connected. Every change is backed up to your ${remote.label}.` : '';
    ui.backupNotice = !ui.noBackupAttention ? ui.remoteError : remote ? `Back up to your ${remote.label} to keep a copy off this device.` : 'Your ledger lives only on this device.';
    ui.noPrevious = !ui.previousImport;
    ui.previousInfo = ui.previousImport
      ? `Restore previous ledger (${ui.previousImport.entries === 1 ? '1 entry' : `${ui.previousImport.entries} entries`})`
      : '';
  });
}

/** The lock screen and the Settings lock panel. */
function lockScreen() {
  batch(() => {
    ui.lockOn = Boolean(ui.lockCredential);
    ui.lockOff = !ui.lockOn;
    ui.noLockError = !ui.lockError;
    ui.lockUnsupported = !ui.lockSupported;
    ui.lockStatus = !ui.lockOn ? 'Off.' : ui.lockAfter === '0' ? 'On. After Bills locks when it opens and whenever you leave it.'
      : `On. After Bills locks when it opens and when you come back after ${ui.lockAfter === '1' ? '1 minute' : `${ui.lockAfter} minutes`} away.`;
    ui.noLockHelp = !ui.lockHelp;
  });
}

/** The tags Settings can rename, A to Z, after a prompt to pick one. */
function tagRename() {
  const ledger = data.ledger;

  if (!ledger) return;

  const tags = ledgerTags(ledger).sort((a, b) => a.localeCompare(b));

  batch(() => {
    ui.renameOptions = [{ value: '', label: 'Choose a tag' }, ...tags.map(tag => ({ value: tag, label: `#${tag}` }))];
    ui.noTagsToRename = !tags.length;
  });
}

/**
 * Derive every displayed value into `ui`, so the DOM only ever binds to flat keys and keyed lists.
 * @returns {() => void} Stops the derivations.
 */
export function deriveScreen() {
  const stops = [effect(shell), effect(dashboard), effect(home), effect(ledgerScreen), effect(chartsScreen), effect(backupReminder), effect(tagRename), effect(lockScreen)];

  return () => stops.forEach(stop => stop());
}
