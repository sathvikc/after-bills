import { moneyInput, parseMoney } from '../domain/money.js';
import { settingsDetails } from '../domain/records.js';
import { APP_VERSION } from '../shell.js';
import { actions } from '../state/store.js';
import { button, field, node, panel, segmentedChoice } from './components.js';

function saveForm(content, submitLabel, success, notify, submit) {
  const save = node('button', { className: 'button primary', type: 'submit', text: submitLabel });

  const form = node('form', { className: 'panel-body form-stack' }, ...content,
    node('div', { className: 'inline-actions' }, save));

  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;

    try {
      await submit();
      notify(success);
    } catch (error) {
      notify(error.message, { error: true });
    } finally {
      save.disabled = false;
    }
  });

  return form;
}

/** The ledger stays in US dollars until currency becomes a setting again; the domain still supports others. */
function ledgerForm(expected, notify) {
  const opening = node('input', {
    name: 'openingBalance', inputmode: 'decimal', value: moneyInput(expected.openingBalance, expected.currency),
    required: true, maxlength: 24
  });

  const balance = field(`Opening balance (${expected.currency})`, opening, 'Cash you started with, before the entries in this ledger.');

  return saveForm([balance], 'Save ledger', 'Ledger balance saved.', notify, () => actions.changeSettings({
    ...expected, openingBalance: parseMoney(opening.value, expected.currency, { signed: true })
  }, expected));
}

function appearance(notify) {
  const choices = segmentedChoice('theme', 'Theme', [
    ['system', 'System', 'system'], ['light', 'Light', 'light'], ['dark', 'Dark', 'dark']
  ], 'system');

  choices.classList.add('theme-choices');
  const controls = [...choices.querySelectorAll('input')];
  let settings;

  function check(value) {
    for (const control of controls) control.checked = control.value === value;
  }

  choices.addEventListener('change', async event => {
    const theme = event.target.value;
    const baseline = settings;

    choices.setAttribute('aria-busy', 'true');

    try {
      await actions.changeSettings({ ...baseline, theme }, baseline);
    } catch (error) {
      check(settings.theme);
      notify(error.message, { error: true });
    } finally {
      choices.removeAttribute('aria-busy');
    }
  });

  return {
    layout: panel('Appearance', node('div', { className: 'panel-body form-stack' }, choices), { symbol: 'light' }),
    update(next) {
      if (next.theme !== settings?.theme) check(next.theme);

      settings = next;
    }
  };
}

function backups(notify) {
  const input = node('input', { type: 'file', accept: '.json,application/json', hidden: true });

  async function run(action) {
    for (const control of [download, upload]) control.disabled = true;

    try {
      notify(await action());
    } catch (error) {
      notify(error.message, { error: true });
    } finally {
      for (const control of [download, upload]) control.disabled = false;
    }
  }

  const download = button('Export JSON', () => run(async () => {
    const blob = new Blob([await actions.exportBackup()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = node('a', { href: url, download: 'after-bills-backup.json' });

    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return 'Backup exported.';
  }));

  const upload = button('Import JSON', () => input.click());

  input.addEventListener('change', () => {
    const file = input.files[0];

    input.value = '';

    if (file) void run(async () => {
      await actions.importBackup(file);

      return 'Backup imported.';
    });
  });

  return node('div', { className: 'panel-body form-stack' },
    node('p', { className: 'muted', text: 'Export a copy of your ledger or import a backup. Matching records already on this device are kept.' }),
    node('div', { className: 'backup-actions' }, download, upload), input);
}

function financialPanel(title, symbol, makeForm, notify) {
  const content = node('div');
  let previous;

  return {
    layout: panel(title, content, { symbol }),
    update(key, settings) {
      if (key === previous) return;

      const focused = content.contains(document.activeElement) ? document.activeElement : null;
      const form = makeForm(settings, notify);

      content.replaceChildren(form);

      if (focused) (form.elements.namedItem(focused.name) ?? form.querySelector('button'))?.focus();

      previous = key;
    }
  };
}

/**
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 * @returns {{layout: HTMLElement, update: (ledger: import('../domain/records.js').Ledger) => void}}
 */
export function settingsView(notify) {
  const account = financialPanel('Ledger balance', 'wallet', ledgerForm, notify);
  const theme = appearance(notify);

  const layout = node('div', { className: 'stack settings-view' }, account.layout,
    theme.layout, panel('Backups', backups(notify), { symbol: 'archive' }),
    node('p', { className: 'muted app-version', text: `After Bills v${APP_VERSION}` }));

  return {
    layout,
    update(ledger) {
      const settings = settingsDetails(ledger.settings);
      const { openingBalance, currency } = settings;

      account.update(JSON.stringify([currency, openingBalance]), settings);
      theme.update(settings);
    }
  };
}
