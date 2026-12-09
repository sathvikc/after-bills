import { bindDom } from 'lume-js';
import { createCleanupGroup, repeat } from 'lume-js/addons';
import { ariaAttr, classToggle, on, stringAttr } from 'lume-js/handlers';
import { parseMoney } from '../domain/money.js';
import { actions, data, ui } from '../state/store.js';
import { backUp, bankAmount, icon, node, panel, pendingRows, recordRows } from './components.js';

const handlers = [
  stringAttr('aria-label'), stringAttr('aria-current'), stringAttr('href'), ariaAttr('pressed'),
  classToggle('shortfall'), classToggle('done'), classToggle('toast-error'), classToggle('negative'), on('click', 'submit', 'change')
];

/**
 * Bind a view to `ui` once, with the extra handlers every view uses.
 * @param {HTMLElement} root
 * @returns {() => void}
 */
export function bindView(root) {
  return bindDom(root, ui, { immediate: true, handlers });
}

function balanceMetric(label, key) {
  return node('div', { className: 'balance-metric' }, node('dt', { text: label }), node('dd', { 'data-bind': key }));
}

function balanceSummary() {
  return node('section', { className: 'balance-summary', 'aria-labelledby': 'balance-label' },
    node('div', {},
      node('h2', { id: 'balance-label', text: 'Free to spend', tabindex: '-1' }),
      node('p', { className: 'hero-amount', 'data-bind': 'available', 'data-class-shortfall': 'isShort' }),
      node('p', { className: 'shortfall-note', 'data-hidden': 'notShort' },
        node('span', { 'data-bind': 'shortfallText' }), node('a', { href: '#upcoming', text: 'Review bills' }))),
    node('dl', { className: 'balance-metrics' },
      balanceMetric('Have now', 'cash'), balanceMetric('Hold for bills', 'reserved'),
      node('div', { className: 'balance-spent' }, node('dt', { 'data-bind': 'spentLabel' }), node('dd', { 'data-bind': 'spent' }))),
    node('p', { className: 'hold-note', 'data-hidden': 'noHoldNote', 'data-bind': 'holdNote' }));
}

function setupStep(key, title, text, action) {
  return node('li', { className: 'setup-step', 'data-class-done': `${key}Done` },
    node('span', { className: 'setup-mark', 'aria-hidden': 'true' }, icon('check')),
    node('div', { className: 'setup-text' },
      node('strong', {}, title, node('span', { className: 'visually-hidden', text: ' (done)', 'data-hidden': `${key}Pending` })),
      node('p', { className: 'muted', text }),
      node('div', { className: 'setup-action', 'data-hidden': `${key}Done` }, action)));
}

/** The first-run steps. The cash step saves the opening balance in place, as Settings does. */
function setupCard() {
  const cash = node('form', { className: 'setup-cash', 'data-onsubmit': 'saveCash' },
    bankAmount(node('input', {
      placeholder: '0.00', maxlength: 24, required: true, 'data-bind': 'cashInput', 'aria-label': 'Cash you have now (USD)'
    }), () => data.ledger.settings.currency, { signed: true }),
    node('button', { type: 'submit', className: 'button primary small', text: 'Save' }),
    node('p', { className: 'setup-error', role: 'alert', 'data-hidden': 'noCashError', 'data-bind': 'cashError' }));

  return panel('Set up After Bills', node('ol', { className: 'setup-steps' },
    setupStep('cash', 'Enter the cash you have now',
      'The money in the account you spend from today. Leave out credit limits and pay you have not received.', cash),
    setupStep('income', 'Add your income', 'Add your pay as repeating income, or add it each time you are paid. Bills due before a payday early next month are held too.',
      node('button', { type: 'button', className: 'button secondary small', 'data-onclick': 'addIncome', text: 'Add income' })),
    setupStep('bills', 'Add the bills you already owe',
      'Loan payments, subscriptions and card balances, on their due dates. Choose a repeat for the ones that come back.',
      node('button', { type: 'button', className: 'button secondary small', 'data-onclick': 'addBill', text: 'Add a bill' }))
  ), {
    className: 'setup-panel',
    attributes: { 'data-hidden': 'noSetup' },
    action: node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'hideSetup', text: 'Hide' })
  });
}

/**
 * Home: the backup reminder, the balance card, the setup steps, recent activity and upcoming bills.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createHomeView(editor, notify) {
  const group = createCleanupGroup();
  const recent = node('ul', { className: 'item-list' });
  const bills = node('ul', { className: 'item-list' });

  const layout = node('div', { className: 'home-view' },
    node('div', { className: 'notice backup-notice', 'data-hidden': 'noBackupDue' },
      node('div', {}, node('strong', { 'data-bind': 'backupTitle' }), node('p', { 'data-bind': 'backupNotice' })),
      node('button', { type: 'button', className: 'button secondary small', 'data-onclick': 'exportFromHome', 'data-hidden': 'backupAttention', text: 'Back up' }),
      node('a', { href: '#settings', className: 'button secondary small', 'data-hidden': 'noBackupAttention', text: 'Open Settings' })),
    node('div', { className: 'home-summary' }, balanceSummary()),
    setupCard(),
    panel('Activity', node('div', {},
      recent,
      node('p', { className: 'muted panel-body preview-empty', 'data-hidden': 'hasRecent', text: 'Your latest entries will appear here.' })), {
      action: node('a', { href: '#ledger', className: 'quiet-link', 'aria-label': 'View ledger' }, 'View ledger', icon('chevron')),
      className: 'activity-panel'
    }),
    panel('Upcoming bills', node('div', {}, bills,
      node('p', { className: 'muted panel-body preview-empty', 'data-hidden': 'hasBills', text: 'No unpaid bills scheduled.' })), {
      action: node('a', { href: '#upcoming', className: 'quiet-link', 'aria-label': 'View upcoming entries' }, 'View all', icon('chevron')),
      className: 'preview-panel'
    }));

  Object.assign(ui, {
    addIncome: () => editor.addIncome(),
    async exportFromHome() {
      try {
        const message = await backUp();

        if (message) notify(message);
      } catch (failure) {
        notify(failure.message, { error: true });
      }
    },
    addBill: () => editor.editEntry(),
    hideSetup() {
      ui.setupHidden = true;
      layout.querySelector('#balance-label').focus();
    },
    async saveCash(event) {
      event.preventDefault();
      const settings = data.ledger.settings;

      try {
        await actions.changeSettings({ ...settings, openingBalance: parseMoney(ui.cashInput, settings.currency, { signed: true }) }, settings);
        ui.cashInput = '';
        ui.cashError = '';
        ui.noCashError = true;
      } catch (failure) {
        ui.cashError = failure.message;
        ui.noCashError = false;
      }
    }
  });

  group.add(repeat(recent, ui, 'recentRows', recordRows(editor)));
  group.add(repeat(bills, ui, 'billRows', pendingRows(editor)));
  group.add(bindView(layout));

  return { layout, dispose: () => group.dispose() };
}
