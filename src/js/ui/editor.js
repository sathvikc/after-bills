import { localToday } from '../domain/dates.js';
import { moneyInput, parseMoney } from '../domain/money.js';
import { categories } from '../domain/records.js';
import { actions, data } from '../state/store.js';
import { entryName, field, icon, node, selection } from './components.js';

function amountField(currency, value) {
  return field(`Amount (${currency})`, node('input', {
    name: 'amount', className: 'amount-input', inputmode: 'decimal', placeholder: moneyInput(0, currency),
    maxlength: 24, required: true, autofocus: true, value: value == null ? '' : moneyInput(value, currency)
  }));
}

function dateField(name, label, value, latest) {
  return field(label, node('input', {
    name, type: 'date', value, required: true, min: '0001-01-01', max: latest ?? '9999-12-31'
  }));
}

function typeField(kind) {
  const choices = [['expense', 'Expense'], ['income', 'Income']];
  return node('fieldset', { className: 'type-field' },
    node('legend', { className: 'visually-hidden', text: 'Entry type' }),
    node('div', { className: 'segmented' }, ...choices.map(([value, text]) =>
      node('label', {}, node('input', { type: 'radio', name: 'kind', value, checked: value === kind }),
        node('span', { text })))));
}

function detailFields(record, amount, date, kind, changeKind = false) {
  const category = selection('category', [['', 'None'], ...categories.map(value => [value, value])], record?.category ?? '');
  const categoryField = field('Category (optional)', category);
  const showCategory = value => {
    category.disabled = value !== 'expense';
    categoryField.hidden = category.disabled;
  };
  const type = changeKind ? typeField(kind) : node('input', { type: 'hidden', name: 'kind', value: kind });
  type.addEventListener('change', event => showCategory(event.target.value));
  showCategory(kind);
  return [
    amount, type, date,
    field('Description (optional)', node('input', {
      name: 'description', maxlength: 120, placeholder: 'e.g. Groceries', value: record?.description ?? ''
    })),
    categoryField
  ];
}

function details(values, currency) {
  return {
    currency,
    amount: parseMoney(values.get('amount'), currency),
    kind: values.get('kind'),
    description: values.get('description'),
    category: values.get('category') ?? ''
  };
}

export function createEditor() {
  const dialog = document.querySelector('#editor');
  const form = document.querySelector('#editor-form');
  const title = document.querySelector('#editor-title');
  const fields = document.querySelector('#editor-fields');
  const error = document.querySelector('#editor-error');
  const save = document.querySelector('#save-editor');
  const close = document.querySelector('#close-editor');
  const cancel = document.querySelector('#cancel-editor');
  let submit;
  let busy = false;

  close.append(icon('close'));
  close.addEventListener('click', () => dialog.close());
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });

  function show(label, content, action, onSubmit) {
    title.textContent = label;
    fields.replaceChildren(...content);
    save.textContent = action;
    save.classList.toggle('destructive', action === 'Skip occurrence');
    error.hidden = true;
    submit = onSubmit;
    dialog.showModal();
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error.hidden = true;
    for (const control of [save, cancel, close]) control.disabled = true;
    dialog.setAttribute('aria-busy', 'true');
    try {
      await submit(new FormData(form));
      dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      for (const control of [save, cancel, close]) control.disabled = false;
      dialog.removeAttribute('aria-busy');
      busy = false;
    }
  });

  function editEntry(entry = null) {
    const today = localToday();
    const currency = data.ledger.settings.currency;
    const id = entry?.id ?? crypto.randomUUID();
    const kind = entry?.kind ?? 'expense';
    const recorded = entry?.status === 'posted';
    const date = (recorded ? entry?.settledOn : entry?.date) ?? today;
    const content = detailFields(entry, amountField(currency, entry?.amount),
      dateField('date', recorded ? (kind === 'expense' ? 'Paid on' : 'Received on') : 'Date', date, recorded ? today : null),
      kind, !entry);
    show(entry ? `Edit ${kind}` : 'Add entry', content, 'Save entry', values => actions.saveEntry({
      ...details(values, currency), id, expectedVersion: entry?.version ?? null, date: values.get('date')
    }));
  }

  function settle(entry) {
    const today = localToday();
    const currency = data.ledger.settings.currency;
    const expense = entry.kind === 'expense';
    const label = expense ? 'Mark paid' : 'Mark received';
    show(label, [
      node('p', { className: 'muted', text: entryName(entry) }),
      amountField(currency, entry.amount),
      dateField('date', expense ? 'Payment date' : 'Receipt date', today, today)
    ], label, values => actions.settleEntry({
      id: entry.id, expectedVersion: entry.version, currency,
      amount: parseMoney(values.get('amount'), currency), date: values.get('date')
    }));
  }

  function skip(entry) {
    cancel.setAttribute('autofocus', '');
    show('Skip this occurrence?', [
      node('p', { text: `Skip ${entryName(entry)} on this date. Later occurrences will still appear.` })
    ], 'Skip occurrence', () => actions.skipEntry({ id: entry.id, expectedVersion: entry.version }));
    cancel.removeAttribute('autofocus');
  }

  function editSchedule(schedule = null) {
    const currency = data.ledger.settings.currency;
    const id = schedule?.id ?? crypto.randomUUID();
    const kind = schedule?.kind ?? 'expense';
    const frequency = selection('frequency', [['weekly', 'Weekly'], ['monthly', 'Monthly']], schedule?.frequency ?? 'monthly');
    const content = detailFields(schedule, amountField(currency, schedule?.amount),
      dateField('anchor', 'First date', schedule?.anchor ?? localToday()), kind, true);
    content.push(field('Repeats', frequency));
    if (schedule) content.push(node('p', {
      className: 'muted', text: 'Changes apply from today. Earlier dates and edited occurrences keep their details.'
    }));
    show(schedule ? 'Edit schedule' : 'Add schedule', content, 'Save schedule', values => actions.changeSchedule({
      ...details(values, currency), id, expectedVersion: schedule?.version ?? null,
      anchor: values.get('anchor'), frequency: values.get('frequency'), paused: schedule?.paused ?? false
    }));
  }

  return { editEntry, settle, skip, editSchedule };
}
