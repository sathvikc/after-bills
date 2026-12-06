import { state } from 'lume-js';
import { persist } from 'lume-js/addons';
import { exportBackup, parseBackup, replaceLedger } from '../domain/backup.js';
import { localToday } from '../domain/dates.js';
import { deleteChart, saveChart } from '../domain/charts.js';
import { changeSettings, deleteEntry, renameTag, repeatEntry, saveEntry, settleEntry, skipEntry, undoSettle } from '../domain/ledger.js';
import { requireValid } from '../domain/records.js';
import { changeSchedule, deleteSchedule } from '../domain/recurrence.js';
import { createDatabase, storageName } from './database.js';

export const data = state({ ledger: null });

const scope = new URL('../../../', import.meta.url).pathname;

/**
 * Everything the UI binds to: the inputs it writes (search, filters, form fields) and the flat keys
 * derived from the ledger in `screen.js`. Bindings need every key to exist from the start.
 */
export const ui = state({
  today: localToday(), storageError: '', offlineError: '', search: '', filter: 'activity', activityKind: 'all', tags: /** @type {string[]} */ ([]),
  page: 'home', pageTitle: 'Home', navHome: 'page', navLedger: null, navCharts: null, navSettings: null, loading: true,
  noStorageError: true, noOfflineError: true, dashboard: null,
  available: '', isShort: false, cash: '', reserved: '', notShort: true, shortfallText: '',
  recentRows: [], hasRecent: false, billRows: [], hasBills: false,
  setupHidden: false, noSetup: true, cashDone: false, cashPending: true, incomeDone: false, incomePending: true,
  billsDone: false, billsPending: true, cashInput: '', cashError: '', noCashError: true,
  typeHidden: false, tagOptions: [], noTags: true, hasTags: false, tagChoiceLabel: 'All tags',
  ledgerYear: '', ledgerMonth: '', chartShownId: '',
  yearOptions: [], monthLocked: true, periodHidden: false,
  filterCount: '', noFilters: true, filterLabel: 'Filters', filterSummary: '', groups: [], emptyStates: [], resultStatus: '',
  openingInput: '', openingLabel: 'Opening balance (USD)', theme: 'system', backupBusy: false,
  toastText: '', toastError: false, toastOk: true, toastActions: [], noToastActions: true, toastAnnouncement: '',
  lastExportOn: '', noBackupDue: true, backupTitle: '', backupInfo: '', renameOptions: [], renameFrom: '', renameTo: '', renameBusy: false, noTagsToRename: true,
  chartId: '', chartUnit: 'month', chartStart: `${localToday().slice(0, 7)}-01`, chartUnitChoices: [], chartPeriodOptions: [], chartChoices: [],
  hasCharts: false, noCharts: true, chartPeriodLabel: '', chartAtLatest: true, chartAtEarliest: true, chartReceived: '', chartSpent: '', chartNet: '', chartNetNegative: false,
  chartRows: [], chartGradient: '', hasSpending: false, noSpending: true, chartSummary: '', launches: [], resumes: [], previousImport: null, previousInfo: '', noPrevious: true,
  chartView: 'share', notShare: false, notPace: true, notBars: true, chartBars: [], paceAt: -1, pacePath: '', paceLastPath: '', paceAtX: '0',
  paceSteps: 1, paceNow: '', paceThen: '', paceFirst: '', paceLast: '', paceSummary: ''
});

// Hiding the setup card, the last export date, the chart on screen and launch timings belong to this device, so they stay out of the ledger and backups.
const legacySetupKey = `after-bills-setup:${scope}`;

try {
  if (localStorage.getItem(legacySetupKey) === 'hidden') {
    ui.setupHidden = true;
    localStorage.removeItem(legacySetupKey);
  }
} catch { /* Storage is unavailable; persist() warns and keeps the card for this session. */ }

persist(ui, `after-bills-ui:${scope}`, { keys: ['setupHidden', 'lastExportOn', 'chartId', 'chartView', 'launches', 'resumes'] });

const database = createDatabase(() => {
  data.ledger = null;
  ui.storageError = 'Storage was updated in another tab. Retry to reconnect.';
});

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(storageName) : null;
let reading;

function accept(snapshot) {
  if (!data.ledger || data.ledger.revision <= snapshot.revision) data.ledger = snapshot;
}

/**
 * Re-read the ledger and the date. Concurrent calls share one read.
 * @returns {Promise<void>}
 */
export function refresh() {
  ui.today = localToday();

  reading ??= database.read().then(snapshot => {
    accept(snapshot);
    ui.storageError = '';
  }).catch(error => {
    ui.storageError = `Could not read your ledger. ${error.message}`;
  }).finally(() => {
    reading = undefined;
  });

  return reading;
}

/** What Settings says about the ledger kept before the last import. */
async function loadPrevious() {
  const previous = await database.readPrevious().catch(() => null);

  ui.previousImport = previous ? { entries: previous.ledger.entries.length, savedAt: previous.savedAt } : null;
}

let persistence;

/** Ask once per session to keep the ledger out of best-effort storage that the browser may clear. */
function requestPersistence() {
  persistence ??= navigator.storage?.persisted?.()
    .then(persisted => persisted || navigator.storage.persist())
    .catch(() => false);
}

async function write(operation, options) {
  const snapshot = await database.write(ledger => operation(ledger, localToday()), options);

  accept(snapshot);
  ui.storageError = '';
  channel?.postMessage('saved');
  requestPersistence();

  return snapshot;
}

channel?.addEventListener('message', () => {
  // A notification received while another read is in flight still needs a fresh transaction.
  if (reading) void reading.then(refresh);
  else void refresh();
});

function currencyWrite(input, operation) {
  return write((ledger, today) => {
    requireValid(input.currency === ledger.settings.currency, 'The currency changed in another tab. Reopen the form and try again.');

    return operation(ledger, input, today);
  });
}

export const actions = {
  saveEntry: input => currencyWrite(input, saveEntry),
  settleEntry: input => currencyWrite(input, settleEntry),
  skipEntry: input => write(ledger => skipEntry(ledger, input)),
  undoSettle: input => write(ledger => undoSettle(ledger, input)),
  changeSchedule: input => currencyWrite(input, changeSchedule),
  repeatEntry: (entry, schedule) => currencyWrite(schedule, (ledger, input, today) => repeatEntry(ledger, entry, input, today)),
  deleteEntry: input => write(ledger => deleteEntry(ledger, input)),
  deleteSchedule: input => write(ledger => deleteSchedule(ledger, input)),
  changeSettings: (input, expected) => write(ledger => changeSettings(ledger, input, expected)),
  saveChart: input => write(ledger => saveChart(ledger, input)),
  deleteChart: id => write(ledger => deleteChart(ledger, id)),
  renameTag: input => write(ledger => renameTag(ledger, input)),
  /**
   * Replace this device's ledger with a backup file, keeping the replaced one so it can be restored.
   * @returns {Promise<{replaced: boolean, entries: number, schedules: number, charts: number}>}
   */
  importBackup: async file => {
    const backup = parseBackup(await file.text());
    let replaced = false;

    const ledger = await write(current => {
      const next = replaceLedger(current, backup);

      replaced = next !== current;

      return next;
    }, { keepPrevious: true });

    // Filters picked for the old ledger could hide everything in the new one.
    Object.assign(ui, { tags: [], search: '', ledgerYear: '', ledgerMonth: '' });
    await loadPrevious();

    return { replaced, entries: ledger.entries.length, schedules: ledger.schedules.length, charts: ledger.charts.length };
  },
  /** Put back the ledger from before the last import; the ledger it replaces is kept in turn, so this can be undone too. */
  restorePrevious: async () => {
    const previous = await database.readPrevious();

    requireValid(previous, 'There is no ledger from before an import on this device.');
    await write(current => replaceLedger(current, previous.ledger), { keepPrevious: true });
    await loadPrevious();
  },
  loadPrevious: () => loadPrevious(),
  exportBackup: async () => exportBackup(await database.read())
};

/**
 * Keep the date and ledger current when the app returns to the foreground, and every minute.
 */
export function watchClock() {
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });

  window.setInterval(() => {
    ui.today = localToday();

    if (!channel && !document.hidden) void refresh();
  }, 60_000);
}
