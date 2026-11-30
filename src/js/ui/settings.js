import { currencies, moneyInput, parseMoney } from '../domain/money.js';
import { actions } from '../state/store.js';
import { button, field, node, panel, selection } from './components.js';

function ledgerForm(ledger, status) {
  const expected = ledger.settings;
  const locked = ledger.entries.length > 0 || ledger.schedules.length > 0 || expected.openingBalance !== 0;
  const currency = selection('currency', [...new Set([...currencies, expected.currency])].sort().map(code => [code, code]),
    expected.currency, { disabled: locked });
  const opening = node('input', {
    name: 'openingBalance', inputmode: 'decimal', value: moneyInput(expected.openingBalance, expected.currency),
    required: true, maxlength: 24
  });
  const payday = node('input', {
    name: 'payday', type: 'date', value: expected.payday ?? '', min: '0001-01-01', max: '9999-12-31'
  });
  currency.addEventListener('change', () => {
    if (opening.value === moneyInput(expected.openingBalance, expected.currency)) opening.value = moneyInput(0, currency.value);
  });
  const theme = selection('theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], expected.theme);
  const save = node('button', { className: 'button primary', type: 'submit', text: 'Save settings' });
  const form = node('form', { className: 'panel-body form-stack' },
    node('div', { className: 'form-grid' },
      field('Currency', currency, locked ? 'Currency is fixed once amounts are recorded.' : 'One currency per ledger.'),
      field('Opening balance', opening, 'Cash you started with, before the entries in this ledger.'),
      field('Next payday', payday, 'With no upcoming payday, the reservation window rolls 30 days forward.'),
      field('Theme', theme)),
    node('div', { className: 'inline-actions' }, save, status));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = '';
    status.classList.remove('error-text');
    try {
      await actions.changeSettings({
        currency: currency.value, openingBalance: parseMoney(opening.value, currency.value, { signed: true }),
        payday: payday.value || null, theme: theme.value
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
      ledgerPanel.replaceChildren(panel('Ledger & appearance', form));
      if (focused) (form.elements.namedItem(focused.name) ?? form.querySelector('button'))?.focus();
      previous = key;
    }
  };
}
