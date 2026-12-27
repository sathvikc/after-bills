import { state } from 'lume-js';
import { persist } from 'lume-js/addons';
import { backupTime, exportBackup, parseBackup, replaceBook, sameBackup } from '../domain/backup.js';
import { localToday } from '../domain/dates.js';
import { deleteChart, reorderChartTags, reorderCharts, saveChart } from '../domain/charts.js';
import { changeFromOccurrence, changeRecordAndSchedule, changeSettings, deleteTransaction, renameTag, repeatTransaction, saveTransaction, settleTransaction, skipTransaction, undoSettle } from '../domain/book.js';
import { recordHistory } from '../domain/history.js';
import { requireValid } from '../domain/records.js';
import { changeSchedule, deleteSchedule, deleteScheduleFrom } from '../domain/recurrence.js';
import { createDatabase, storageName } from './database.js';
import { createLock, lockAvailable, verifyLock } from './lock.js';
import { remotes } from './remotes.js';
import { momentLabel } from './view-state.js';

export const data = state({ book: null });

const scope = new URL('../../../', import.meta.url).pathname;

/**
 * Everything the UI binds to: the inputs it writes (search, filters, form fields) and the flat keys
 * derived from the book in `screen.js`. Bindings need every key to exist from the start.
 */
export const ui = state({
  today: localToday(), storageError: '', offlineError: '', search: '', filter: 'activity', activityKind: 'all',
  // The tag filter on Transactions, the same model a chart uses, and whether the sheet last showed it in Advanced.
  tagFilter: /** @type {import('../domain/filters.js').TagFilter} */ ({ include: [], exclude: [], match: 'any' }), tagsAdvanced: false,
  page: 'home', pageTitle: 'Home', navHome: 'page', navTransactions: null, navCharts: null, navSettings: null, loading: true,
  noStorageError: true, noOfflineError: true, dashboard: null,
  available: '', isShort: false, cash: '', reserved: '',
  infoAvailable: false, infoCash: false, infoReserved: false,
  infoAvailableText: 'Cash balance minus reserved bills: what you can spend and still pay every bill due this month.',
  infoCashText: 'Your opening balance, plus income received, minus expenses recorded.', infoReservedText: '', 
  recentRows: [], hasRecent: false, billRows: [], hasBills: false,
  setupHidden: false, noSetup: true, cashDone: false, cashPending: true, incomeDone: false, incomePending: true,
  billsDone: false, billsPending: true, cashInput: '', cashError: '', noCashError: true,
  typeHidden: false, noTags: true, hasTags: false, tagOptions: [], tagChoiceLabel: 'All tags',
  // The Tags section of the filter sheet in Advanced: chips, Add tag menus and their searches, counts and Any/All.
  includeChips: [], excludeChips: [], includeChoices: [], excludeChoices: [], includeSearch: '', excludeSearch: '',
  includeCount: '', excludeCount: '', includeNoMatch: true, excludeNoMatch: true, matchHidden: true,
  tagsSimpleShown: true, tagsAdvancedShown: false, tagsNote: '', noTagsNote: true,
  draftMatches: '', draftTotal: '', noDraftTotal: true,
  // Whether Advanced keeps Show, Type and When folded into one line (draftBasics) until Change opens them.
  draftFolded: true, sectionsFolded: false, sectionsOpen: true, draftBasics: '',
  transactionsYear: '', transactionsMonth: '', chartShownId: '',
  // The chart row last opened from Charts ({chartId, key, label}, key '' for the whole chart, or null), and whether
  // it filters the list. It stays offered in the filter sheet as its own choice while its chart exists.
  chartRow: null, chartRowOn: false, noChartRow: true, chartRowLabel: '', noMixedHint: true,
  // The filter sheet edits a copy; Done applies it, any other close discards it.
  draftFilter: 'activity', draftKind: 'all', draftYear: '', draftMonth: '', draftNoFilters: true,
  draftInclude: /** @type {string[]} */ ([]), draftExclude: /** @type {string[]} */ ([]), draftMatch: 'any', draftTagsAdvanced: false,
  draftChartRowOn: false,
  yearOptions: [], monthLocked: true, periodHidden: false,
  filterCount: '', noFilters: true, filterLabel: 'Filters', filterSummary: '', groups: [], emptyStates: [], resultStatus: '',
  openingInput: '', openingLabel: 'Opening balance (USD)', theme: 'system', backupBusy: false,
  toastText: '', toastError: false, toastOk: true, toastActions: [], noToastActions: true, toastAnnouncement: '',
  lastExportOn: '', noBackupDue: true, backupTitle: '', backupInfo: '', renameOptions: [], renameFrom: '', renameTo: '', renameBusy: false, noTagsToRename: true,
  chartId: '', chartUnit: 'month', chartStart: `${localToday().slice(0, 7)}-01`, chartUnitChoices: [], chartPeriodOptions: [], chartChoices: [],
  hasCharts: false, noCharts: true, cannotReorderCharts: true, chartPeriodLabel: '', chartAtLatest: true, chartAtEarliest: true, chartReceived: '', chartSpent: '', chartNet: '', chartNetNegative: false,
  chartRows: [], cannotReorderRows: true, chartGradient: '', hasSpending: false, noSpending: true, chartSummary: '', previousImport: null, previousInfo: '', noPrevious: true,
  chartView: 'share', notShare: false, notPace: true, notBars: true, chartBars: [], paceAt: -1, pacePath: '', paceLastPath: '', paceAtX: '0',
  paceSteps: 1, paceNow: '', paceThen: '', paceFirst: '', paceLast: '', paceSummary: '',
  backupTab: 'local', notLocalTab: false, notGistTab: true, gistUrl: '', gistToken: '', connectedRemote: '', notRemote: true, remoteHistoryUrl: '', noBackupAttention: true, backupAttention: false,
  lastBackupAt: '', lockCredential: '', lockAfter: '0', locked: false, lockBusy: false, lockError: '', noLockError: true, lockSupported: true, lockUnsupported: false, lockOn: false, lockOff: true, lockStatus: '', lockHelp: false, noLockHelp: true,
  backupNotice: 'Your data lives only on this device.', remoteError: '', remoteStatus: '', noRemoteError: true
});

// Hiding the setup card, the last export date, the chart on screen and the lock belong to this device, so they stay out of the book and backups.
const legacySetupKey = `after-bills-setup:${scope}`;

try {
  if (localStorage.getItem(legacySetupKey) === 'hidden') {
    ui.setupHidden = true;
    localStorage.removeItem(legacySetupKey);
  }
} catch { /* Storage is unavailable; persist() warns and keeps the card for this session. */ }

persist(ui, `after-bills-ui:${scope}`, { keys: ['setupHidden', 'lastExportOn', 'chartId', 'chartView', 'lockCredential', 'lockAfter', 'lastBackupAt'] });

// The app opens locked when this device has a lock; the cover is up before the book is read.
ui.locked = Boolean(ui.lockCredential);

const database = createDatabase(() => {
  data.book = null;
  ui.storageError = 'Storage was updated in another tab. Retry to reconnect.';
});

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(storageName) : null;
let reading;

function accept(snapshot) {
  if (!data.book || data.book.revision <= snapshot.revision) data.book = snapshot;
}

/**
 * Re-read the book and the date. Concurrent calls share one read.
 * @returns {Promise<void>}
 */
export function refresh() {
  ui.today = localToday();

  reading ??= database.read().then(snapshot => {
    accept(snapshot);
    ui.storageError = '';
  }).catch(error => {
    ui.storageError = `Could not read your data. ${error.message}`;
  }).finally(() => {
    reading = undefined;
  });

  return reading;
}

/** What Settings says about the book kept before the last import. */
async function loadPrevious() {
  const previous = await database.readPrevious().catch(() => null);

  const kept = previous && (previous.book.transactions.length > 0 || previous.book.schedules.length > 0);

  // An empty book kept by a first import is nothing to go back to.
  ui.previousImport = kept ? { transactions: previous.book.transactions.length, savedAt: previous.savedAt } : null;
}

/**
 * The backup remotes saved on this device: each one's settings under its name in `remotes`, with `syncedRevision`
 * (the book revision it holds) and `waiting` (it held a different backup when saved, so automatic syncs wait).
 * @returns {Promise<Record<string, any>>}
 */
async function readRemotes() {
  const saved = await database.readRemotes() ?? {};

  return Object.fromEntries(Object.entries(saved).filter(([name]) => remotes[name]));
}

/** The first connected remote's name, or ''. */
async function connectedRemote() {
  return Object.keys(await readRemotes())[0] ?? '';
}

/** Change one saved remote's sync state, keeping everything else. */
async function updateRemote(name, change) {
  const saved = await readRemotes();

  if (saved[name]) await database.writeRemotes({ ...saved, [name]: { ...saved[name], ...change } });
}

// The backup text last sent to or read from each remote in this session, so a burst of edits that ends where it
// started sends nothing.
const remoteCopy = new Map();
let syncTimer;
let syncing = Promise.resolve();

/** What Settings says while a remote holds a different backup and automatic syncs wait for the user. */
function waitingMessage(label, madeAt) {
  const when = madeAt ? ` from ${momentLabel(madeAt)}` : '';

  return `Your ${label} has a different backup${when}. Restore from ${label} to use it here, or Back up to ${label} to replace it. Automatic backups wait until you choose.`;
}

/** Stop automatic syncs to a remote until the user restores its backup or replaces it. */
async function waitForChoice(name, text) {
  const madeAt = backupTime(text ?? '')?.toISOString() ?? '';

  await updateRemote(name, { waiting: true, waitingFor: madeAt });
  ui.remoteError = waitingMessage(remotes[name].label, madeAt);
}

// Told when a remote's newer backup replaced this device's book; set by watchRemotes.
let announce = () => {};

/**
 * Bring every connected remote and this device level. Automatic syncs never send an empty book, so a new device
 * cannot overwrite a remote before its backup is restored, and wait while a remote waits for the user's choice.
 * Before writing, and with `look` even with nothing to send, they read the remote. When another device wrote to it
 * since this one last did: if this device has nothing unsent, the newer backup replaces the book here; if both
 * changed, syncing waits for the user to restore it or replace it. A manual backup always writes.
 * @param {{automatic?: boolean, look?: boolean}} [options]
 */
function syncRemote({ automatic = true, look = false } = {}) {
  // A failed manual sync must not stop the queued ones.
  syncing = syncing.catch(() => {}).then(async () => {
    try {
      const saved = await readRemotes();

      requireValid(automatic || Object.keys(saved).length, 'Save a backup remote in Settings first.');

      const book = await database.read();
      const content = exportBackup(book);
      const hasRecords = book.transactions.length > 0 || book.schedules.length > 0;

      for (const [name, settings] of Object.entries(saved)) {
        const remote = remotes[name];
        const credentials = remote.check(settings);
        const unsent = book.revision !== settings.syncedRevision && hasRecords;

        if (automatic && (settings.waiting || (!unsent && !look))) continue;

        if (automatic && settings.version) {
          const latest = await remote.pull(credentials);

          if (latest.version !== settings.version) {
            if (unsent || latest.text === null) await waitForChoice(name, latest.text);
            else await takeRemote(name, latest);

            continue;
          }
        }

        if (automatic && !unsent) continue;

        let version = settings.version;

        if (!automatic || content !== remoteCopy.get(name)) {
          version = await remote.push(credentials, exportBackup(book, new Date()));
          remoteCopy.set(name, content);
          ui.lastExportOn = ui.today;
          ui.lastBackupAt = new Date().toISOString();
        }

        await updateRemote(name, { syncedRevision: book.revision, waiting: false, version });
        ui.remoteError = '';
      }
    } catch (failure) {
      ui.remoteError = failure.message;

      if (!automatic) throw failure;
    }
  });

  return syncing;
}

/**
 * Replace this device's book with a remote's backup and record that the two match. `keepPrevious` keeps the
 * replaced book to restore, for a restore the user asked for; an automatic update replaces only a book the
 * remote already holds, so it keeps nothing and leaves the Transactions filters alone.
 */
async function takeRemote(name, { text, version }, { keepPrevious = false } = {}) {
  const result = await importText(text, { keepPrevious });
  const book = await database.read();

  // The remote now holds this book, so the sync the import schedules has nothing to send to it.
  remoteCopy.set(name, exportBackup(book));
  await updateRemote(name, { syncedRevision: book.revision, waiting: false, version });
  ui.remoteError = '';

  if (!keepPrevious && result.replaced) {
    const madeAt = backupTime(text);
    const when = madeAt ? ` from ${momentLabel(madeAt)}` : '';

    announce(`Updated from your ${remotes[name].label}: this device now has the backup${when}.`);
  }

  return result;
}

/** Sync shortly after a change, so a burst of edits sends one backup. */
function syncSoon() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncRemote(), 2000);
}

window.addEventListener('online', () => {
  if (ui.remoteError) syncSoon();
});

/**
 * Replace this device's book with backup text, keeping the replaced one so it can be restored unless told not to.
 * @param {string} text
 * @param {{keepPrevious?: boolean}} [options]
 */
async function importText(text, { keepPrevious = true } = {}) {
  const backup = parseBackup(text);
  let replaced = false;

  const book = await write(current => {
    const next = replaceBook(current, backup);

    replaced = next !== current;

    return next;
  }, { keepPrevious, track: false });

  if (keepPrevious) {
    // Filters picked for the old book could hide everything in the new one.
    Object.assign(ui, { tagFilter: { include: [], exclude: [], match: 'any' }, tagsAdvanced: false, chartRowOn: false, search: '', transactionsYear: '', transactionsMonth: '' });
    await loadPrevious();
  }

  return { replaced, transactions: book.transactions.length, schedules: book.schedules.length, charts: book.charts.length };
}

let persistence;

/** Ask once per session to keep the book out of best-effort storage that the browser may clear. */
function requestPersistence() {
  persistence ??= navigator.storage?.persisted?.()
    .then(persisted => persisted || navigator.storage.persist())
    .catch(() => false);
}

/**
 * Apply an operation to the stored book and publish the result. Each change to a transaction or schedule goes into the
 * book's history in the same write, unless `track` is false: an import or restore brings the backup's own history, and
 * a tag rename renames the tag inside the history instead of adding a change for every record that carries it.
 */
async function write(operation, { track = true, ...options } = {}) {
  const snapshot = await database.write(book => {
    const today = localToday();
    const next = operation(book, today);

    return track ? recordHistory(book, next, { today, at: new Date().toISOString(), newId: () => crypto.randomUUID() }) : next;
  }, options);

  accept(snapshot);
  ui.storageError = '';
  channel?.postMessage('saved');
  requestPersistence();
  syncSoon();

  return snapshot;
}

channel?.addEventListener('message', () => {
  // A notification received while another read is in flight still needs a fresh transaction.
  if (reading) void reading.then(refresh);
  else void refresh();
});

function currencyWrite(input, operation) {
  return write((book, today) => {
    requireValid(input.currency === book.settings.currency, 'The currency changed in another tab. Reopen the form and try again.');

    return operation(book, input, today);
  });
}

export const actions = {
  saveTransaction: input => currencyWrite(input, saveTransaction),
  settleTransaction: input => currencyWrite(input, settleTransaction),
  skipTransaction: input => write(book => skipTransaction(book, input)),
  undoSettle: input => write(book => undoSettle(book, input)),
  changeSchedule: input => currencyWrite(input, changeSchedule),
  changeFromOccurrence: input => currencyWrite(input, changeFromOccurrence),
  changeRecordAndSchedule: input => currencyWrite(input, changeRecordAndSchedule),
  repeatTransaction: (transaction, schedule) => currencyWrite(schedule, (book, input, today) => repeatTransaction(book, transaction, input, today)),
  deleteTransaction: input => write((book, today) => deleteTransaction(book, input, today)),
  deleteSchedule: input => write((book, today) => deleteSchedule(book, input, today)),
  deleteScheduleFrom: input => write((book, today) => deleteScheduleFrom(book, input, today)),
  changeSettings: (input, expected) => write(book => changeSettings(book, input, expected)),
  saveChart: input => write(book => saveChart(book, input)),
  deleteChart: id => write(book => deleteChart(book, id)),
  reorderCharts: (ids, expected) => write(book => reorderCharts(book, ids, expected)),
  reorderChartTags: input => write(book => reorderChartTags(book, input)),
  renameTag: input => write(book => renameTag(book, input), { track: false }),
  /**
   * Replace this device's book with backup text, keeping the replaced one so it can be restored.
   * @returns {Promise<{replaced: boolean, transactions: number, schedules: number, charts: number}>}
   */
  importBackup: text => importText(text),
  /** Put back the book from before the last import; the book it replaces is kept in turn, so this can be undone too. */
  restorePrevious: async () => {
    const previous = await database.readPrevious();

    requireValid(previous, 'There is no data from before an import on this device.');
    await write(current => replaceBook(current, previous.book), { keepPrevious: true, track: false });
    await loadPrevious();
  },
  loadPrevious: () => loadPrevious(),
  exportBackup: async () => exportBackup(await database.read(), new Date()),
  /** Show the saved remotes' settings in Settings. */
  loadRemotes: async () => {
    const saved = await readRemotes();
    const name = Object.keys(saved)[0] ?? '';

    Object.assign(ui, { gistUrl: saved.gist?.url ?? '', gistToken: saved.gist?.token ?? '', connectedRemote: name });
    ui.remoteHistoryUrl = name ? remotes[name].historyUrl(saved[name]) : '';

    if (saved[name]?.waiting) ui.remoteError = waitingMessage(remotes[name].label, saved[name].waitingFor);
  },
  /**
   * Save a remote's settings, or disconnect it when every field is empty. The remote is read first, which checks the
   * settings: an empty remote gets this book, and a different backup already there is left alone until the user
   * restores it or replaces it.
   * @param {string} name A key of `remotes`.
   * @param {Record<string, string>} settings
   * @returns {Promise<'saved'|'waiting'|'restored'|'removed'>}
   */
  saveRemote: async (name, settings) => {
    const remote = remotes[name];
    const { [name]: _replaced, ...others } = await readRemotes();

    requireValid(remote, 'Choose where to back up.');
    remoteCopy.delete(name);
    ui.remoteError = '';

    if (Object.values(settings).every(value => !String(value).trim())) {
      await database.writeRemotes(others);
      ui.connectedRemote = Object.keys(others)[0] ?? '';
      ui.remoteHistoryUrl = '';

      return 'removed';
    }

    const { text, version } = await remote.pull(remote.check(settings));
    const book = await database.read();
    const content = exportBackup(book);
    const same = text !== null && sameBackup(text, content);

    await database.writeRemotes({ ...others, [name]: { ...settings, waiting: false, version, syncedRevision: same ? book.revision : null } });
    ui.connectedRemote = name;
    ui.remoteHistoryUrl = remote.historyUrl(settings);

    if (text !== null && !same && !book.transactions.length && !book.schedules.length) {
      // This device has nothing to lose, so it takes the backup at once.
      await takeRemote(name, { text, version }, { keepPrevious: true });

      return 'restored';
    }

    if (text !== null && !same) {
      await waitForChoice(name, text);

      return 'waiting';
    }

    if (same) remoteCopy.set(name, content);
    else void syncRemote();

    return 'saved';
  },
  /** The first connected remote's name, or '' when backups only save as files. */
  connectedRemote: () => connectedRemote(),
  /** Write the book to every connected remote now, even when it is empty, unchanged or a remote holds another backup. */
  backupToRemote: () => syncRemote({ automatic: false }),
  /**
   * Sync the connected remotes now and whenever the app returns to the foreground (at most once a minute), so a
   * change made on another device arrives when this one opens. `notify` hears about backups taken from a remote.
   * @param {(message: string) => void} notify
   */
  watchRemotes: notify => {
    let lookedAt = 0;
    const look = () => {
      if (Date.now() - lookedAt < 60_000) return;

      lookedAt = Date.now();
      void syncRemote({ look: true });
    };

    announce = notify;
    look();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) look();
    });
  },
  /**
   * Replace this device's book with the backup in a connected remote, keeping the replaced one.
   * @param {string} name
   */
  restoreFromRemote: async name => {
    const saved = (await readRemotes())[name];
    const remote = remotes[name];

    requireValid(saved, 'Save a backup remote in Settings first.');

    const latest = await remote.pull(remote.check(saved));

    requireValid(latest.text !== null, `Your ${remote.label} has no backup yet. Nothing was imported.`);

    return takeRemote(name, latest, { keepPrevious: true });
  }
};

async function lockAction(run) {
  ui.lockBusy = true;
  ui.lockError = '';

  try {
    await run();
  } catch (failure) {
    ui.lockError = failure.message;

    throw failure;
  } finally {
    ui.lockBusy = false;
  }
}

let unlocking = null;

export const lock = {
  /** Whether this device can confirm its owner. */
  available: () => lockAvailable(),
  /** Turn the lock on; the device asks its owner once to register it. */
  enable: () => lockAction(async () => {
    ui.lockCredential = await createLock();
  }),
  /** Turn the lock off, after the device confirms its owner. */
  disable: () => lockAction(async () => {
    await verifyLock(ui.lockCredential);
    ui.lockCredential = '';
  }),
  /**
   * Ask the device to confirm its owner and lift the cover. A newer request cancels one still pending, so an
   * automatic request the browser holds back never blocks the Unlock button; automatic ones show no error.
   * @param {{automatic?: boolean}} [options]
   */
  unlock: async ({ automatic = false } = {}) => {
    // An automatic attempt never cancels a request the owner may be answering.
    if (automatic && unlocking) return;

    unlocking?.abort();

    const controller = new AbortController();

    unlocking = controller;

    const run = async () => {
      await verifyLock(ui.lockCredential, controller.signal);
      ui.locked = false;
    };

    try {
      if (automatic) await run();
      else await lockAction(run);
    } catch (failure) {
      if (automatic || controller.signal.aborted) ui.lockError = '';
      else throw failure;
    } finally {
      if (unlocking === controller) unlocking = null;
    }
  },
  /**
   * For a lock the device can no longer confirm: delete everything on this device and remove the lock, so the
   * book comes back only from a backup or a connected remote, never by skipping the lock.
   */
  eraseDevice: async () => {
    await database.erase();
    ui.lockCredential = '';
    ui.lastExportOn = '';
    ui.lastBackupAt = '';
  },
  /**
   * Cover the app whenever it goes to the background, so the app switcher shows no figures. A return within the
   * chosen `lockAfter` minutes (0 by default) lifts the cover; a later one, or a return while it was locked, asks the
   * owner again.
   */
  watch: () => {
    let hiddenAt = null;
    let wasOpen = false;

    document.addEventListener('visibilitychange', () => {
      if (!ui.lockCredential) return;

      if (document.hidden) {
        hiddenAt = Date.now();
        wasOpen = !ui.locked;
        ui.locked = true;

        return;
      }

      if (wasOpen && hiddenAt !== null && Date.now() - hiddenAt < Number(ui.lockAfter) * 60_000) ui.locked = false;

      hiddenAt = null;
    });
  }
};

/**
 * Keep the date and book current when the app returns to the foreground, and every minute.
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
