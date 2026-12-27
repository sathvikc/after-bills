import { batch, effect } from 'lume-js';
import { backupDue } from '../domain/backup.js';
import { chartCounts, chartOrder, chartRowKey, orderDisplayRows, spendingBreakdown, usualTagOrder } from '../domain/charts.js';
import { addDays, daysBetween, periodEnd, periodStart, stepPeriod } from '../domain/dates.js';
import { deriveBook } from '../domain/book.js';
import { filterDetails, filterKeys, filterLabels, isFiltering, requiredKeys, UNTAGGED } from '../domain/filters.js';
import { formatMoney } from '../domain/money.js';
import { bookTags, tagKey } from '../domain/records.js';
import { seriesColor } from './palette.js';
import { remotes } from './remotes.js';
import { data, ui } from './store.js';
import { dateLabel, filterSummary, tagChoices, tagRows, fullDateLabel, listRow, momentLabel, transactionListing, nextPerSchedule, recordYears, upcomingHint } from './view-state.js';

const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

const titles = { home: 'Home', transactions: 'Transactions', charts: 'Charts', settings: 'Settings' };

function shell() {
  const page = ui.page;
  const loading = !data.book;

  batch(() => {
    ui.pageTitle = titles[page];
    ui.navHome = page === 'home' ? 'page' : null;
    ui.navTransactions = page === 'transactions' ? 'page' : null;
    ui.navCharts = page === 'charts' ? 'page' : null;
    ui.navSettings = page === 'settings' ? 'page' : null;
    ui.loading = loading;
    ui.noStorageError = !ui.storageError;
    ui.noOfflineError = !ui.offlineError;
  });
}

function dashboard() {
  const book = data.book;
  const today = ui.today;

  ui.dashboard = book ? deriveBook(book, today) : null;
}

/** The balance card, the two previews and the setup steps. */
function home() {
  const book = data.book;
  const view = ui.dashboard;
  const today = ui.today;
  const setupHidden = ui.setupHidden;

  if (!book || !view) return;

  const { currency } = book.settings;
  const short = view.available < 0n;
  const cashDone = book.settings.openingBalance !== 0;
  const billsDone = book.schedules.some(item => item.kind === 'expense') || view.pending.some(transaction => transaction.kind === 'expense');
  const incomeDone = book.schedules.some(item => item.kind === 'income') || book.transactions.some(transaction => transaction.kind === 'income');
  // The Home cards have no day headers, so their rows show the date.
  const recent = view.history.slice(0, 3).map(record => listRow('record', record, today, { date: record.settledOn, balance: view.balances.get(record.id) }));
  const upcoming = nextPerSchedule(view.pending, today).filter(transaction => transaction.kind === 'expense').slice(0, 3)
    .map(record => listRow('pending', record, today, { date: record.date }));

  batch(() => {
    ui.available = formatMoney(view.available, currency);
    ui.isShort = short;
    ui.cash = formatMoney(view.cash, currency);
    ui.infoReservedText = `Bills not yet paid through ${dateLabel(view.through, today)}, overdue ones included. They still come out of your cash.`;
    // Bills are money still to go out, signed like every other expense: cash plus this figure is the total.
    ui.reserved = view.reserved > 0n ? `-${formatMoney(view.reserved, currency)}` : formatMoney(0n, currency);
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

/**
 * The chart row opened from Charts, while its chart still exists: its label, and which expenses it holds, by the
 * chart's own counting rule, so the list adds up to the amount the row showed. Key '' is the whole chart.
 * @param {import('../domain/records.js').Book} book
 * @returns {{label: string, holds: (transaction: {kind: string, tags?: string[]}) => boolean}|null}
 */
function openChartRow(book) {
  const chart = ui.chartRow && book.charts.find(item => item.id === ui.chartRow.chartId);

  if (!chart) return null;

  const allTags = usualTagOrder(book);
  const { key, label } = ui.chartRow;

  if (!key) return { label, holds: chartCounts(chart, allTags) };

  const rowOf = chartRowKey(chart, allTags);

  return { label, holds: transaction => transaction.kind === 'expense' && rowOf(transaction) === key };
}

/**
 * The filters as a list shows them: the chart row opened from Charts (while it filters and its chart exists),
 * the tag filter and the summary for the filter button.
 */
function listFilters(book, { tagFilter, chartOn, filter, kind, periodLabel }) {
  const chartRow = openChartRow(book);
  const byRow = Boolean(chartRow && chartOn);
  const summary = filterSummary({ filter, kind, periodLabel, chartLabel: byRow ? chartRow.label : '', filterLabels: filterLabels(tagFilter) });

  return { chartRow, byRow, summary };
}

/** The dashboard with only what an opened chart row holds, or as it is. */
function rowView(view, chartRow, byRow) {
  return byRow ? { ...view, history: view.history.filter(chartRow.holds), pending: view.pending.filter(chartRow.holds) } : view;
}

/** The Transactions list, its result count and the filter button state. Runs only while Transactions is open. */
function transactionsScreen() {
  if (ui.page !== 'transactions') return;

  const book = data.book;
  const view = ui.dashboard;
  const { today, filter, search, activityKind: kind, transactionsYear: year, tagFilter } = ui;
  const month = year ? ui.transactionsMonth : '';

  if (!book || !view) return;

  const tags = bookTags(book);
  const period = month ? `${year}-${month}` : year;
  const periodLabel = month ? monthName.format(new Date(`${period}-01T00:00`)) : year;
  const { chartRow, byRow, summary } = listFilters(book, { tagFilter, chartOn: ui.chartRowOn, filter, kind, periodLabel });
  // A chart row opened here filters with the chart's own counting rule, alongside the tags; it goes away with its chart.
  const listing = transactionListing(book, rowView(view, chartRow, byRow), { today, filter, search, kind, period, tagFilter });

  batch(() => {
    ui.yearOptions = [{ value: '', label: 'All years' }, ...recordYears([...view.history, ...view.pending], today).map(value => ({ value, label: value }))];
    ui.noTags = !tags.length;
    ui.hasTags = tags.length > 0;
    ui.filterCount = summary.count ? String(summary.count) : '';
    ui.noFilters = !summary.count;
    ui.filterLabel = summary.count ? `Filters, ${summary.count} active` : 'Filters';
    ui.filterSummary = summary.summary;
    ui.noMixedHint = !(byRow && ui.chartRow?.key === 'mixed');
    ui.groups = listing.groups;
    ui.emptyStates = listing.empty ? [listing.empty] : [];
    ui.noUpcomingHint = !upcomingHint({ filter, period, count: listing.count });
    ui.resultStatus = listing.count === 1 ? '1 result' : `${listing.count} results`;
  });
}

/**
 * What Done would list, for the sheet's footer: "4 matches" and, on Activity, their total: what was spent or
 * received, or the two netted when the type is All.
 */
function draftPreview(listing, { filter, kind, currency }) {
  const matches = listing.count === 0 ? 'No matches' : listing.count === 1 ? '1 match' : `${listing.count} matches`;

  if (filter !== 'activity' || !listing.count) return { matches, total: '' };

  let total = 0;

  for (const group of listing.groups) {
    for (const day of group.days) {
      for (const row of day.rows) total += row.record.kind === 'income' || kind === 'expense' ? row.record.amount : -row.record.amount;
    }
  }

  return { matches, total: formatMoney(total, currency) };
}

/** The filter sheet's choices, from its draft copy, so nothing filters the list until Done. */
function filterSheetScreen() {
  if (ui.page !== 'transactions' || !data.book || !ui.dashboard) return;

  const book = data.book;
  const { draftFilter: filter, draftKind: kind, draftYear: year, draftMonth, draftInclude: include, draftExclude: exclude, draftMatch: match } = ui;
  const month = year ? draftMonth : '';
  const tagFilter = filterDetails({ include, exclude, match });
  const { chartRow, byRow, summary } = listFilters(book, { tagFilter, chartOn: ui.draftChartRowOn, filter, kind, periodLabel: month || year });
  const listing = transactionListing(book, rowView(ui.dashboard, chartRow, byRow), {
    today: ui.today, filter, search: ui.search, kind, period: month ? `${year}-${month}` : year, tagFilter
  });
  const preview = draftPreview(listing, { filter, kind, currency: book.settings.currency });
  // Every tag in use and Untagged, plus a chosen tag no record carries any more, so it can still be taken off.
  const known = bookTags(book);
  const knownKeys = new Set(known.map(tagKey));
  const offered = [...known, ...[...include, ...exclude].filter(tag => tag !== UNTAGGED && !knownKeys.has(tagKey(tag)))];
  const chosen = new Set(include.map(tagKey));
  const taken = filterKeys({ include, exclude });
  const includeChoices = tagChoices([...offered, UNTAGGED], taken, ui.includeSearch);
  const excludeChoices = tagChoices([...offered, UNTAGGED], taken, ui.excludeSearch);
  const count = list => `${list.length} selected`;

  batch(() => {
    ui.typeHidden = filter !== 'activity';
    // Advanced folds Show, Type and When into this one line, so the tags get the room.
    ui.draftBasics = [
      { activity: 'Activity', upcoming: 'Upcoming', recurring: 'Recurring', changes: 'Changes' }[filter],
      filter === 'activity' ? { all: 'All types', expense: 'Expenses', income: 'Income' }[kind] : '',
      filter === 'recurring' ? '' : month ? monthName.format(new Date(`${year}-${month}-01T00:00`)) : year || 'All years',
      byRow ? 'From Charts' : ''
    ].filter(Boolean).join(' · ');
    ui.sectionsFolded = ui.draftTagsAdvanced && ui.draftFolded;
    ui.sectionsOpen = !ui.sectionsFolded;
    ui.noChartRow = !chartRow;
    ui.chartRowLabel = chartRow?.label ?? '';
    ui.monthLocked = !year;
    ui.periodHidden = filter === 'recurring';
    ui.draftNoFilters = !summary.count;
    ui.tagOptions = [
      { value: '', label: 'All tags', checked: !include.length },
      ...tagRows([...offered, UNTAGGED]).map(row => ({ value: row.tag, label: row.label, checked: chosen.has(row.key) }))
    ];
    ui.tagChoiceLabel = include.length ? filterLabels({ include, exclude: [], match: 'any' })[0] : 'All tags';
    ui.tagsSimpleShown = !ui.draftTagsAdvanced;
    ui.tagsAdvancedShown = ui.draftTagsAdvanced;
    ui.includeChips = tagRows(include);
    ui.excludeChips = tagRows(exclude);
    ui.includeChoices = includeChoices;
    ui.excludeChoices = excludeChoices;
    ui.includeNoMatch = includeChoices.length > 0;
    ui.excludeNoMatch = excludeChoices.length > 0;
    ui.includeCount = count(include);
    ui.excludeCount = count(exclude);
    // Any or All only means something with two tags or more.
    ui.matchHidden = include.length < 2;
    ui.noTagsNote = !ui.tagsNote;
    ui.draftMatches = preview.matches;
    ui.draftTotal = preview.total;
    ui.noDraftTotal = !preview.total;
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

  const book = data.book;
  const view = ui.dashboard;

  if (!book || !view) return;

  const charts = book.charts;
  const { chartUnit: unit, chartStart: start, today } = ui;
  const latest = periodStart(unit, today);
  // The jump list runs from now back to the first posted transaction, and always holds the period on screen.
  const first = view.history.reduce((date, transaction) => transaction.settledOn && transaction.settledOn < date ? transaction.settledOn : date, start < today ? start : today);
  const earliest = periodStart(unit, first);
  const chart = charts.find(item => item.id === ui.chartId) ?? charts[0];
  const { currency } = book.settings;
  const allTags = usualTagOrder(book);
  const breakdown = spendingBreakdown(view.history, chart ?? { tags: [], rest: 'other' }, { from: start, to: periodEnd(unit, start) }, allTags);
  const everyTag = chart?.rest === 'tags';
  const hidden = chart?.rest === 'hide';
  const net = breakdown.received - breakdown.spent;
  // Use book tag slots for consistent colors across periods and drag ordering.
  const colorTags = [...new Set([...allTags.map(tagKey), ...(chart?.tags ?? []).map(tagKey).sort()])];
  const slots = new Map(colorTags.map((key, index) => [key, index]));
  const periods = [];

  for (let period = latest; period >= earliest; period = stepPeriod(unit, period, -1)) periods.push({ value: period, label: periodLabel(unit, period) });

  const scoped = isFiltering(chart?.filter);
  // What the chart totals: what its scope keeps, less Other when the rest is hidden. Shares and the donut cover only that.
  const totalOf = part => part.spent - part.outside - (hidden ? part.other : 0);
  const total = totalOf(breakdown);
  const viewName = ui.chartView;
  // Scoped to a tag, an expense carrying nothing else has no tag of its own to show: it is not untagged.
  const bareLabel = requiredKeys(chart?.filter).size ? 'No other tag' : 'Untagged';

  // Each row opens Transactions on exactly the expenses it counted (its `key`), so the list adds up to the row.
  // A period's rows: tags in editor order, then Mixed, Untagged and Other. The same rows color the donut and each month's bar.
  const rowsOf = part => orderDisplayRows([
    ...part.slices.filter(slice => slice.amount > 0).sort((a, b) => b.amount - a.amount)
      .map(slice => ({ key: `t:${tagKey(slice.tag)}`, label: `#${slice.tag}`, amount: slice.amount, slot: slots.get(tagKey(slice.tag)) ?? slots.size, color: seriesColor(slots.get(tagKey(slice.tag)) ?? slots.size) })),
    ...(part.mixed > 0 ? [{ key: 'mixed', label: 'Mixed', amount: part.mixed, color: 'var(--series-mixed)' }] : []),
    ...(part.untagged > 0 ? [{ key: 'untagged', label: bareLabel, amount: part.untagged, color: 'var(--series-other)' }] : []),
    ...(part.other > 0 && !hidden ? [{ key: 'other', label: 'Other', amount: part.other, color: everyTag ? 'color-mix(in srgb, var(--series-other) 50%, var(--paper))' : 'var(--series-other)' }] : [])
  ], chart, allTags);
  const breakdownOf = (range, transactions = view.history) => spendingBreakdown(transactions, chart ?? { tags: [], rest: 'other' }, range, allTags);
  const shown = rowsOf(breakdown);

  const largest = Math.max(...shown.map(row => row.amount));
  const rows = shown.map(row => ({ ...row, money: formatMoney(row.amount, currency), share: percent(row.amount, total), width: `${(row.amount / largest * 100).toFixed(2)}%` }));

  batch(() => {
    ui.chartShownId = chart?.id ?? '';
    ui.chartChoices = charts.map(item => ({ value: item.id, label: item.name, selected: item === chart }));
    ui.hasCharts = charts.length > 0;
    ui.noCharts = !charts.length;
    ui.cannotReorderCharts = charts.length < 2;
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
    ui.cannotReorderRows = rows.filter(row => row.key.startsWith('t:')).length < 2;
    ui.chartGradient = rows.length ? donutGradient(rows, total) : '';
    ui.chartTotal = formatMoney(total, currency);
    // Covering part of the spending, the hole shows what share of all spending it is, e.g. "5% of $2,247.94 spent".
    ui.chartCaption = (hidden || scoped) && total ? `${percent(total, breakdown.spent)} of ${formatMoney(breakdown.spent, currency)} spent` : 'spent';
    ui.chartEmpty = (hidden || scoped) && breakdown.spent > 0 ? 'Nothing tagged for this chart in this period.' : 'Expenses you record in this period appear here.';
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
  // Each step's running total, counting only transactions inside the period so a step looks at a short list.
  const running = (from, upTo) => {
    const end = periodEnd(unit, from);
    const inPeriod = ui.dashboard.history.filter(transaction => transaction.settledOn && transaction.settledOn >= from && transaction.settledOn <= end);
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
  const inPeriod = ui.dashboard.history.filter(transaction => transaction.settledOn && transaction.settledOn >= start && transaction.settledOn <= end);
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
  const book = data.book;
  const { today, lastExportOn } = ui;

  if (!book) return;

  const days = lastExportOn ? daysBetween(lastExportOn, today) : 0;
  const remote = remotes[ui.connectedRemote];

  batch(() => {
    // A paused or failed sync shows on Home at once, not after the two-week reminder.
    ui.noBackupAttention = !remote || !ui.remoteError;
    ui.backupAttention = !ui.noBackupAttention;
    ui.noBackupDue = ui.noBackupAttention && !backupDue(lastExportOn, today, book.transactions.length > 0 || book.schedules.length > 0);
    ui.backupTitle = !ui.noBackupAttention ? `Your ${remote.label} backup needs attention` : !lastExportOn ? 'No backup yet' : days === 1 ? 'Last backup 1 day ago' : `Last backup ${days} days ago`;
    ui.backupInfo = ui.lastBackupAt ? `Last backup ${momentLabel(ui.lastBackupAt)}.` : lastExportOn ? `Last backup ${fullDateLabel(lastExportOn)}.` : 'Not backed up yet on this device.';
    ui.notLocalTab = ui.backupTab !== 'local';
    ui.notGistTab = ui.backupTab !== 'gist';
    ui.notRemote = !remote;
    ui.noRemoteError = !ui.remoteError;
    ui.remoteStatus = remote ? `Connected. Every change is backed up to your ${remote.label}.` : '';
    ui.backupNotice = !ui.noBackupAttention ? ui.remoteError : remote ? `Back up to your ${remote.label} to keep a copy off this device.` : 'Your data lives only on this device.';
    ui.noPrevious = !ui.previousImport;
    ui.previousInfo = ui.previousImport
      ? `Restore previous data (${ui.previousImport.transactions === 1 ? '1 transaction' : `${ui.previousImport.transactions} transactions`})`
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
  const book = data.book;

  if (!book) return;

  const tags = bookTags(book).sort((a, b) => a.localeCompare(b));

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
  const stops = [effect(shell), effect(dashboard), effect(home), effect(transactionsScreen), effect(filterSheetScreen), effect(chartsScreen), effect(backupReminder), effect(tagRename), effect(lockScreen)];

  return () => stops.forEach(stop => stop());
}
