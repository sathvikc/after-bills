import { effect } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { moneyInput, parseMoney } from '../domain/money.js';
import { MAX_TAG_LENGTH, normalizeTags, settingsDetails, tagKey } from '../domain/records.js';
import { APP_VERSION } from '../shell.js';
import { actions, data, ui } from '../state/store.js';
import { bankAmount, exportBackupFile, node, panel, segmentedChoice } from './components.js';
import { bindView } from './views.js';

function balanceForm() {
  return node('form', { className: 'panel-body form-stack', 'data-onsubmit': 'saveOpening' },
    node('label', { className: 'field' },
      node('span', { 'data-bind': 'openingLabel' }),
      bankAmount(node('input', { name: 'openingBalance', required: true, maxlength: 24, 'data-bind': 'openingInput' }), () => data.ledger.settings.currency, { signed: true }),
      node('small', { className: 'muted', text: 'Cash you started with, before the entries in this ledger.' })),
    node('div', { className: 'inline-actions' }, node('button', { className: 'button primary', type: 'submit', text: 'Save ledger' })));
}

function appearance() {
  const choices = segmentedChoice('theme', 'Theme', [
    ['system', 'System', 'system'], ['light', 'Light', 'light'], ['dark', 'Dark', 'dark']
  ], ui.theme, { bind: 'theme' });

  choices.classList.add('theme-choices');

  return panel('Appearance', node('div', { className: 'panel-body form-stack' }, choices), { symbol: 'light' });
}

/** Say what an import put on this device. */
function importMessage({ entries, schedules, charts }) {
  const count = (number, one, many) => number === 1 ? `1 ${one}` : `${number} ${many}`;

  return `Replaced this device's ledger with the backup: ${count(entries, 'entry', 'entries')}, ${count(schedules, 'schedule', 'schedules')}, ${count(charts, 'chart', 'charts')}.`;
}

function tagRenameForm() {
  return node('form', { className: 'panel-body form-stack', 'data-onsubmit': 'renameTag' },
    node('p', { className: 'muted', text: 'Changes the tag on every entry, schedule and chart. Renaming it to a tag you already use joins the two.' }),
    node('label', { className: 'field' },
      node('span', { text: 'Tag' }),
      node('span', { className: 'select-shell' }, node('select', { name: 'renameFrom', required: true, 'data-bind': 'renameFrom', 'data-disabled': 'noTagsToRename' }))),
    node('label', { className: 'field' },
      node('span', { text: 'New name' }),
      node('input', { name: 'renameTo', required: true, maxlength: MAX_TAG_LENGTH, autocomplete: 'off', 'data-bind': 'renameTo', 'data-disabled': 'noTagsToRename' })),
    node('div', { className: 'inline-actions' }, node('button', { className: 'button secondary', type: 'submit', text: 'Rename tag', 'data-disabled': 'renameBusy' })));
}

function backups() {
  return node('div', { className: 'panel-body form-stack' },
    node('p', { className: 'muted', text: 'Export a copy of your ledger, or import a backup to replace everything on this device with it. The ledger an import replaces is kept here, so you can restore it.' }),
    node('p', { className: 'muted', 'data-bind': 'backupInfo' }),
    node('div', { className: 'inline-actions', 'data-hidden': 'noPrevious' },
      node('p', { className: 'muted', 'data-bind': 'previousInfo' }),
      node('button', { type: 'button', className: 'button secondary small', text: 'Restore it', 'data-onclick': 'restorePrevious', 'data-disabled': 'backupBusy' })),
    node('div', { className: 'backup-actions' },
      node('button', { type: 'button', className: 'button secondary', text: 'Export JSON', 'data-onclick': 'exportLedger', 'data-disabled': 'backupBusy' }),
      node('button', { type: 'button', className: 'button secondary', text: 'Import JSON', 'data-onclick': 'chooseBackup', 'data-disabled': 'backupBusy' })),
    node('input', { type: 'file', accept: '.json,application/json,text/plain', hidden: true, 'data-onchange': 'importLedger' }));
}

/**
 * Settings: the opening balance, the theme and backups.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 * @returns {{layout: HTMLElement, dispose: () => void}}
 */
export function settingsView(notify) {
  const group = createCleanupGroup();

  const layout = node('div', { className: 'stack settings-view' },
    panel('Ledger balance', balanceForm(), { symbol: 'wallet' }), appearance(), panel('Tags', tagRenameForm(), { symbol: 'tag' }), panel('Backups', backups(), { symbol: 'archive' }),
    node('p', { className: 'muted app-version', text: `After Bills v${APP_VERSION}` }));

  // The form edits against the settings it last showed, so a change from another tab is refused, not overwritten.
  let baseline;

  const restore = async () => {
    await actions.restorePrevious();

    return 'Restored the previous ledger. The one it replaced is kept, so you can switch back.';
  };

  // An import replaces the whole ledger; its message offers Undo, which puts the replaced ledger back.
  const importFile = file => async () => {
    const result = await actions.importBackup(file);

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
        notify('Ledger balance saved.');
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
        // A Ledger filter ticking the old tag follows it to the new name.
        ui.tags = [...new Set(ui.tags.map(key => key === tagKey(from) ? tagKey(to) : key))];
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
    exportLedger: () => backup(exportBackupFile),
    importLedger(event) {
      const file = event.target.files[0];

      event.target.value = '';

      if (file) void backup(importFile(file));
    },
    restorePrevious: () => backup(restore)
  });

  void actions.loadPrevious();

  group.add(effect(() => {
    const ledger = data.ledger;

    if (!ledger) return;

    const settings = settingsDetails(ledger.settings);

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
