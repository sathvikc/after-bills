import { effect } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { renameInFilter } from '../domain/filters.js';
import { moneyInput, parseMoney } from '../domain/money.js';
import { MAX_TAG_LENGTH, normalizeTags, settingsDetails, tagKey } from '../domain/records.js';
import { APP_VERSION } from '../shell.js';
import { unlockMethods } from '../state/lock.js';
import { actions, data, lock, ui } from '../state/store.js';
import { backUp, bankAmount, exportBackupFile, field, node, panel, segmentedChoice, selection } from './components.js';
import { bindView } from './views.js';

function balanceForm() {
  return node('form', { className: 'panel-body form-stack', 'data-onsubmit': 'saveOpening' },
    node('label', { className: 'field' },
      node('span', { 'data-bind': 'openingLabel' }),
      bankAmount(node('input', { name: 'openingBalance', required: true, maxlength: 24, 'data-bind': 'openingInput' }), () => data.book.settings.currency, { signed: true }),
      node('small', { className: 'muted', text: 'Cash you started with, before the transactions you have recorded.' })),
    node('div', { className: 'inline-actions end' }, node('button', { className: 'button primary', type: 'submit', text: 'Save' })));
}

function appearance() {
  const choices = segmentedChoice('theme', 'Theme', [
    ['system', 'System', 'system'], ['light', 'Light', 'light'], ['dark', 'Dark', 'dark']
  ], ui.theme, { bind: 'theme' });

  choices.classList.add('theme-choices');

  return panel('Appearance', node('div', { className: 'panel-body form-stack' }, choices), { symbol: 'light' });
}

/** Say what an import put on this device. */
function importMessage({ transactions, schedules, charts }) {
  const count = (number, one, many) => number === 1 ? `1 ${one}` : `${number} ${many}`;

  return `Replaced this device's data with the backup: ${count(transactions, 'transaction', 'transactions')}, ${count(schedules, 'schedule', 'schedules')}, ${count(charts, 'chart', 'charts')}.`;
}

function tagRenameForm() {
  return node('form', { className: 'panel-body form-stack', 'data-onsubmit': 'renameTag' },
    node('p', { className: 'muted', text: 'Changes the tag on every transaction, schedule and chart. Renaming it to a tag you already use joins the two.' }),
    node('label', { className: 'field' },
      node('span', { text: 'Tag' }),
      node('span', { className: 'select-shell' }, node('select', { name: 'renameFrom', required: true, 'data-bind': 'renameFrom', 'data-disabled': 'noTagsToRename' }))),
    node('label', { className: 'field' },
      node('span', { text: 'New name' }),
      node('input', { name: 'renameTo', required: true, maxlength: MAX_TAG_LENGTH, autocomplete: 'off', 'data-bind': 'renameTo', 'data-disabled': 'noTagsToRename' })),
    node('div', { className: 'inline-actions end' }, node('button', { className: 'button secondary', type: 'submit', text: 'Rename tag', 'data-disabled': 'renameBusy' })));
}

function localBackups() {
  return node('div', { className: 'form-stack', 'data-hidden': 'notLocalTab' },
    node('p', { className: 'muted', text: 'Save your data as a JSON file, or import one to replace everything on this device with it.' }),
    node('div', { className: 'backup-actions' },
      node('button', { type: 'button', className: 'button secondary', text: 'Export JSON', 'data-onclick': 'exportBook', 'data-disabled': 'backupBusy' }),
      node('button', { type: 'button', className: 'button secondary', text: 'Import JSON', 'data-onclick': 'chooseBackup', 'data-disabled': 'backupBusy' })),
    node('input', { type: 'file', accept: '.json,application/json,text/plain', hidden: true, 'data-onchange': 'importBook' }));
}

function gistBackups() {
  return node('div', { className: 'form-stack', 'data-hidden': 'notGistTab' },
    node('form', { className: 'form-stack', 'data-onsubmit': 'saveGist' },
      field('Gist URL', node('input', {
        name: 'gistUrl', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 200,
        placeholder: 'https://gist.github.com/you/1a2b3c', 'data-bind': 'gistUrl'
      }), 'Create a secret gist on GitHub first. Anyone with its link can read it, and every backup stays in its history.'),
      field('GitHub token', node('input', {
        name: 'gistToken', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 255, 'data-bind': 'gistToken'
      }), 'A token with only the gist scope. It is kept on this device, outside your data and backups. Clear both fields and save to disconnect.'),
      node('div', { className: 'inline-actions end' },
        node('button', { type: 'submit', className: 'button primary', text: 'Save', 'data-disabled': 'backupBusy' }))),
    node('p', { className: 'muted', 'data-hidden': 'notRemote' },
      node('span', { 'data-bind': 'remoteStatus' }), ' ',
      node('a', { 'data-href': 'remoteHistoryUrl', target: '_blank', rel: 'noopener noreferrer', text: 'See older backups on GitHub' })),
    node('div', { className: 'backup-actions', 'data-hidden': 'notRemote' },
      node('button', { type: 'button', className: 'button secondary', text: 'Back up to gist', 'data-onclick': 'backUpToRemote', 'data-disabled': 'backupBusy' }),
      node('button', { type: 'button', className: 'button secondary', text: 'Restore from gist', 'data-onclick': 'restoreFromGist', 'data-disabled': 'backupBusy' })));
}

function security() {
  return node('div', { className: 'panel-body form-stack' },
    node('p', { className: 'muted', text: `Ask for ${unlockMethods()} before showing your data. It keeps out someone holding your unlocked device; it does not encrypt the data on it.` }),
    node('p', { 'data-bind': 'lockStatus', 'data-hidden': 'lockUnsupported' }),
    node('p', { className: 'muted', 'data-hidden': 'lockSupported', text: 'This browser or device has no way to confirm it is you, so the lock is unavailable here.' }),
    node('div', { 'data-hidden': 'lockOff' },
      field('Lock', selection('lockAfter', [['0', 'Immediately'], ['1', 'After 1 minute away'], ['5', 'After 5 minutes away'], ['15', 'After 15 minutes away']], ui.lockAfter, { 'data-bind': 'lockAfter' }))),
    node('p', { className: 'backup-error', role: 'alert', 'data-hidden': 'noLockError', 'data-bind': 'lockError' }),
    node('div', { className: 'inline-actions end', 'data-hidden': 'lockUnsupported' },
      node('button', { type: 'button', className: 'button secondary', text: 'Turn on app lock', 'data-hidden': 'lockOn', 'data-onclick': 'enableLock', 'data-disabled': 'lockBusy' }),
      node('button', { type: 'button', className: 'button secondary', text: 'Turn off app lock', 'data-hidden': 'lockOff', 'data-onclick': 'disableLock', 'data-disabled': 'lockBusy' })));
}

function backups() {
  return node('div', { className: 'panel-body form-stack' },
    segmentedChoice('backupTab', 'Backups', [['local', 'This device'], ['gist', 'GitHub Gist']], ui.backupTab, { bind: 'backupTab' }),
    localBackups(),
    gistBackups(),
    node('p', { className: 'backup-error', role: 'alert', 'data-hidden': 'noRemoteError', 'data-bind': 'remoteError' }),
    node('p', { className: 'muted', 'data-bind': 'backupInfo' }),
    // The one-step undo for the last import or restore, shown only while there is one.
    node('div', { className: 'inline-actions end', 'data-hidden': 'noPrevious' },
      node('button', { type: 'button', className: 'button secondary', 'data-bind': 'previousInfo', 'data-onclick': 'restorePrevious', 'data-disabled': 'backupBusy' })));
}

/**
 * Settings: the opening balance, the theme and backups.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 * @returns {{layout: HTMLElement, dispose: () => void}}
 */
export function settingsView(notify) {
  const group = createCleanupGroup();

  const layout = node('div', { className: 'stack settings-view' },
    panel('Balance', balanceForm(), { symbol: 'wallet' }), appearance(), panel('Tags', tagRenameForm(), { symbol: 'tag' }), panel('Security', security(), { symbol: 'lock' }),
    panel('Backups', backups(), { symbol: 'archive' }),
    node('p', { className: 'muted app-version', text: `After Bills v${APP_VERSION}` }));

  // The form edits against the settings it last showed, so a change from another tab is refused, not overwritten.
  let baseline;

  const restore = async () => {
    await actions.restorePrevious();

    return 'Restored the previous data. What it replaced is kept, so you can switch back.';
  };

  // An import replaces the whole book; its message offers Undo, which puts the replaced book back.
  const importFrom = load => async () => {
    const result = await load();

    if (!result.replaced) return 'This device already matches the backup. Nothing changed.';

    notify(importMessage(result), { actions: [{ label: 'Undo', run: () => backup(restore) }] });

    return null;
  };

  async function backup(run) {
    ui.backupBusy = true;

    try {
      const message = await run();

      if (message) notify(message);
    } catch (failure) {
      notify(failure.message, { error: true });
    } finally {
      ui.backupBusy = false;
    }
  }

  Object.assign(ui, {
    async saveOpening(event) {
      event.preventDefault();

      try {
        await actions.changeSettings({ ...baseline, openingBalance: parseMoney(ui.openingInput, baseline.currency, { signed: true }) }, baseline);
        notify('Opening balance saved.');
      } catch (failure) {
        notify(failure.message, { error: true });
      }
    },
    async renameTag(event) {
      event.preventDefault();

      const from = ui.renameFrom;

      ui.renameBusy = true;

      try {
        const [to] = normalizeTags([ui.renameTo]);

        await actions.renameTag({ from, to: ui.renameTo });
        // A Transactions filter on the old tag follows it to the new name.
        ui.tagFilter = renameInFilter(ui.tagFilter, tags => normalizeTags(tags.map(tag => tagKey(tag) === tagKey(from) ? to : tag), { limit: Infinity }));
        ui.renameFrom = '';
        ui.renameTo = '';
        notify(`Renamed #${from} to #${to}.`);
      } catch (failure) {
        notify(failure.message, { error: true });
      } finally {
        ui.renameBusy = false;
      }
    },
    chooseBackup: () => layout.querySelector('input[type="file"]').click(),
    exportBook: () => backup(exportBackupFile),
    importBook(event) {
      const file = event.target.files[0];

      event.target.value = '';

      if (file) void backup(importFrom(async () => actions.importBackup(await file.text())));
    },
    restorePrevious: () => backup(restore),
    saveGist(event) {
      event.preventDefault();

      void backup(async () => {
        const result = await actions.saveRemote('gist', { url: ui.gistUrl, token: ui.gistToken });

        if (result === 'removed') return 'Gist disconnected. Backups save as files only.';
        if (result === 'restored') return 'Gist saved. This device now has its backup, and changes sync to it.';

        return result === 'waiting' ? 'Gist saved. Choose below whether to restore or replace the backup already there.' : 'Gist saved. Backups now sync to it.';
      });
    },
    enableLock: () => void lock.enable().then(() => notify('App lock is on.'), () => {}),
    disableLock: () => void lock.disable().then(() => notify('App lock is off.'), () => {}),
    backUpToRemote: () => backup(backUp),
    restoreFromGist: () => backup(importFrom(() => actions.restoreFromRemote('gist')))
  });

  ui.lockError = '';
  void lock.available().then(supported => { ui.lockSupported = supported; });
  void actions.loadPrevious();
  void actions.loadRemotes().catch(failure => notify(failure.message, { error: true }));

  group.add(effect(() => {
    const book = data.book;

    if (!book) return;

    const settings = settingsDetails(book.settings);

    if (baseline?.openingBalance !== settings.openingBalance || baseline?.currency !== settings.currency) {
      ui.openingInput = moneyInput(settings.openingBalance, settings.currency);
      ui.openingLabel = `Opening balance (${settings.currency})`;
    }

    baseline = settings;
    ui.theme = settings.theme;
  }));

  // A theme choice saves at once; a failed save puts the stored theme back.
  group.add(watch(ui, 'theme', async theme => {
    if (!baseline || theme === baseline.theme) return;

    try {
      await actions.changeSettings({ ...baseline, theme }, baseline);
    } catch (failure) {
      ui.theme = baseline.theme;
      notify(failure.message, { error: true });
    }
  }, { immediate: false }));

  group.add(repeat(layout.querySelector('select[name="renameFrom"]'), ui, 'renameOptions', {
    key: option => option.value,
    element: 'option',
    create(option, element) {
      element.value = option.value;
    },
    update(option, element) {
      element.textContent = option.label;
    }
  }));

  group.add(bindView(layout));

  return { layout, dispose: () => group.dispose() };
}
