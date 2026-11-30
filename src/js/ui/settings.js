import { currencies, moneyInput, parseMoney } from '../domain/money.js';
import { paydayCadences } from '../domain/payday.js';
import { settingsDetails } from '../domain/records.js';
import { actions } from '../state/store.js';
import { button, field, node, panel, selection } from './components.js';

function paydayFields(expected) {
  const cadence = selection('paydayCadence', [['unset', 'No schedule'], ...paydayCadences],
    expected.payday ? expected.paydayCadence : 'unset');
  const payday = node('input', {
    name: 'payday', type: 'date', value: expected.payday ?? '', min: '0001-01-01', max: '9999-12-31'
  });
  const hint = node('p', { className: 'muted payday-hint' });
  const date = field('Payday', payday);
  cadence.setAttribute('aria-describedby', 'payday-hint');
  payday.setAttribute('aria-describedby', 'payday-hint');
  hint.id = 'payday-hint';

  function update() {
    const mode = cadence.value;
    date.hidden = payday.disabled = mode === 'unset';
    payday.required = !payday.disabled;
    date.firstElementChild.textContent = mode === 'once' ? 'Next payday' : 'A date you get paid';
    const notes = {
      unset: 'Bills are reserved through the next 30 days.',
      once: 'Bills are reserved through this date. After it passes, the window returns to 30 days.',
      monthly: 'The day you choose repeats each month. Shorter months use their last day.'
    };
    hint.textContent = notes[mode] ?? 'Choose a recent or upcoming payday to anchor the schedule.';
  }

  cadence.addEventListener('change', update);
  update();
  return {
    cadence, payday,
    panel: panel('Payday schedule', node('div', { className: 'panel-body form-stack' },
      node('div', { className: 'form-grid' }, field('How often are you paid?', cadence), date), hint))
  };
}

function ledgerForm(ledger, status) {
  const expected = settingsDetails(ledger.settings);
  const { cadence, payday, panel: paydayPanel } = paydayFields(expected);
  const locked = ledger.entries.length > 0 || ledger.schedules.length > 0 || expected.openingBalance !== 0;
  const currency = selection('currency', [...new Set([...currencies, expected.currency])].sort().map(code => [code, code]),
    expected.currency, { disabled: locked });
  const opening = node('input', {
    name: 'openingBalance', inputmode: 'decimal', value: moneyInput(expected.openingBalance, expected.currency),
    required: true, maxlength: 24
  });
  currency.addEventListener('change', () => {
    if (opening.value === moneyInput(expected.openingBalance, expected.currency)) opening.value = moneyInput(0, currency.value);
  });
  const theme = selection('theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], expected.theme);
  const save = node('button', { className: 'button primary', type: 'submit', text: 'Save settings' });
  const preferences = panel('Ledger & appearance', node('div', { className: 'panel-body form-grid' },
    field('Currency', currency, locked ? 'Currency is fixed once amounts are recorded.' : 'One currency per ledger.'),
    field('Opening balance', opening, 'Cash you started with, before the entries in this ledger.'),
    field('Theme', theme)));
  const form = node('form', { className: 'stack' }, paydayPanel, preferences,
    node('div', { className: 'inline-actions' }, save, status));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = '';
    status.classList.remove('error-text');
    try {
      await actions.changeSettings({
        currency: currency.value, openingBalance: parseMoney(opening.value, currency.value, { signed: true }),
        payday: payday.disabled ? null : payday.value,
        paydayCadence: payday.disabled ? 'once' : cadence.value, theme: theme.value
      }, expected);
      status.textContent = 'Settings saved.';
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error-text');
    } finally {
      save.disabled = false;
    }
  });
  return form;
}

function backups() {
  const status = node('p', { className: 'form-status muted', role: 'status' });
  const input = node('input', { type: 'file', accept: '.json,application/json', hidden: true });
  async function run(action) {
    status.textContent = '';
    status.classList.remove('error-text');
    for (const control of [download, upload]) control.disabled = true;
    try {
      status.textContent = await action();
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error-text');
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
    node('div', { className: 'inline-actions' }, download, upload), input, status);
}

export function settingsView() {
  const ledgerPanel = node('div');
  const status = node('p', { className: 'form-status muted', role: 'status' });
  const layout = node('div', { className: 'stack settings-view' }, ledgerPanel, panel('Backups', backups()));
  let previous;
  return {
    layout,
    update(ledger) {
      const key = JSON.stringify([ledger.settings, Boolean(ledger.entries.length || ledger.schedules.length)]);
      if (key === previous) return;
      const focused = ledgerPanel.contains(document.activeElement) ? document.activeElement : null;
      const form = ledgerForm(ledger, status);
      ledgerPanel.replaceChildren(form);
      if (focused) (form.elements.namedItem(focused.name) ?? form.querySelector('button'))?.focus();
      previous = key;
    }
  };
}
