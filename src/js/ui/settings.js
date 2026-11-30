import { currencies, moneyInput, parseMoney } from '../domain/money.js';
import { paydayCadences } from '../domain/payday.js';
import { settingsDetails } from '../domain/records.js';
import { actions } from '../state/store.js';
import { button, field, node, panel, segmentedChoice, selection } from './components.js';

function saveForm(content, submitLabel, status, submit) {
  const save = node('button', { className: 'button primary', type: 'submit', text: submitLabel });
  const form = node('form', { className: 'panel-body form-stack' }, ...content,
    node('div', { className: 'inline-actions' }, save, status));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    report(status, '');
    try {
      await submit();
      report(status, 'Saved.');
    } catch (error) {
      report(status, error.message, true);
    } finally {
      save.disabled = false;
    }
  });
  return form;
}

function report(status, text, error = false) {
  status.classList.toggle('error-text', error);
  status.textContent = text;
}

function formStatus() {
  return node('p', { className: 'form-status muted', role: 'status' });
}

function paydayForm(expected, status) {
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
  const controls = node('div', { className: 'form-grid' }, field('How often are you paid?', cadence), date);
  return saveForm([controls, hint], 'Save payday', status, () => actions.changeSettings({
    ...expected, payday: payday.disabled ? null : payday.value,
    paydayCadence: payday.disabled ? 'once' : cadence.value
  }, expected));
}

function ledgerForm(expected, status, locked) {
  const currency = selection('currency', [...new Set([...currencies, expected.currency])].sort().map(code => [code, code]),
    expected.currency, { disabled: locked });
  const opening = node('input', {
    name: 'openingBalance', inputmode: 'decimal', value: moneyInput(expected.openingBalance, expected.currency),
    required: true, maxlength: 24
  });
  currency.addEventListener('change', () => {
    if (opening.value === moneyInput(expected.openingBalance, expected.currency)) opening.value = moneyInput(0, currency.value);
  });
  const controls = node('div', { className: 'form-grid' },
    field('Currency', currency, locked ? 'Currency is fixed once amounts are recorded.' : 'One currency per ledger.'),
    field('Opening balance', opening, 'Cash you started with, before the entries in this ledger.'));
  return saveForm([controls], 'Save ledger', status, () => actions.changeSettings({
    ...expected, currency: currency.value, openingBalance: parseMoney(opening.value, currency.value, { signed: true })
  }, expected));
}

function appearance() {
  const choices = segmentedChoice('theme', 'Theme', [
    ['system', 'System', 'system'], ['light', 'Light', 'light'], ['dark', 'Dark', 'dark']
  ], 'system');
  choices.classList.add('theme-choices');
  const status = formStatus();
  const controls = [...choices.querySelectorAll('input')];
  let settings;
  function check(value) {
    for (const control of controls) control.checked = control.value === value;
  }

  choices.addEventListener('change', async event => {
    const theme = event.target.value;
    const baseline = settings;
    choices.setAttribute('aria-busy', 'true');
    report(status, '');
    try {
      await actions.changeSettings({ ...baseline, theme }, baseline);
      report(status, 'Theme saved.');
    } catch (error) {
      check(settings.theme);
      report(status, error.message, true);
    } finally {
      choices.removeAttribute('aria-busy');
    }
  });

  return {
    layout: panel('Appearance', node('div', { className: 'panel-body form-stack' }, choices, status), { symbol: 'light' }),
    update(next) {
      if (next.theme !== settings?.theme) check(next.theme);
      settings = next;
    }
  };
}

function backups() {
  const status = formStatus();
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

function financialPanel(title, symbol, makeForm) {
  const content = node('div');
  const status = formStatus();
  let previous;
  return {
    layout: panel(title, content, { symbol }),
    update(key, settings, locked) {
      if (key === previous) return;
      const focused = content.contains(document.activeElement) ? document.activeElement : null;
      const form = makeForm(settings, status, locked);
      content.replaceChildren(form);
      if (focused) (form.elements.namedItem(focused.name) ?? form.querySelector('button'))?.focus();
      previous = key;
    }
  };
}

export function settingsView() {
  const payday = financialPanel('Payday schedule', 'upcoming', paydayForm);
  const account = financialPanel('Ledger balance', 'wallet', ledgerForm);
  const theme = appearance();
  const layout = node('div', { className: 'stack settings-view' }, payday.layout, account.layout,
    theme.layout, panel('Backups', backups(), { symbol: 'archive' }));
  return {
    layout,
    update(ledger) {
      const settings = settingsDetails(ledger.settings);
      const { openingBalance, currency, payday: anchor, paydayCadence } = settings;
      const locked = ledger.entries.length > 0 || ledger.schedules.length > 0 || openingBalance !== 0;
      payday.update(JSON.stringify([anchor, paydayCadence]), settings);
      account.update(JSON.stringify([currency, openingBalance, locked]), settings, locked);
      theme.update(settings);
    }
  };
}
