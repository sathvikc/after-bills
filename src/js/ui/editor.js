import { localToday } from '../domain/dates.js';
import { moneyInput, parseMoney } from '../domain/money.js';
import { categories, frequencies, ledgerTags, matchTagSpelling, MAX_TAGS, tagKey } from '../domain/records.js';
import { nextPaycheck } from '../domain/recurrence.js';
import { actions, data } from '../state/store.js';
import { button, entryName, field, icon, node, segmentedChoice, selection } from './components.js';

/** Focus the amount only when it has to be typed, so opening a record does not raise the keyboard. */
function amountField(currency, value, autofocus = value == null) {
  return field(`Amount (${currency})`, node('input', {
    name: 'amount', className: 'amount-input', inputmode: 'decimal', placeholder: moneyInput(0, currency),
    maxlength: 24, required: true, autofocus, value: value == null ? '' : moneyInput(value, currency)
  }));
}

function dateField(name, label, value, { latest, required = true } = {}) {
  return field(label, node('input', {
    name, type: 'date', value, required, min: '0001-01-01', max: latest ?? '9999-12-31'
  }));
}

function scheduleEndField(anchorField, value = '') {
  const anchor = anchorField.querySelector('input');
  const end = dateField('endsOn', 'Repeat through (optional)', value, { required: false });
  const input = end.querySelector('input');

  function updateMinimum() {
    input.min = anchor.value || anchor.min;
  }

  anchor.addEventListener('change', updateMinimum);
  updateMinimum();

  return end;
}

/**
 * Tags typed into one box. Enter or a comma adds them, suggestions offer tags already in use, and a
 * hidden field carries the chips plus any unfinished text so nothing typed is lost on save.
 */
function tagField(selected) {
  const known = ledgerTags(data.ledger);
  const hidden = node('input', { type: 'hidden', name: 'tags' });
  const input = node('input', { autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: 'e.g. Car, EMI' });
  const chips = node('ul', { className: 'tag-chips', 'aria-label': 'Tags on this entry' });
  const suggestions = node('div', { className: 'tag-suggestions', role: 'group', 'aria-label': 'Tags you have used' });
  let tags = [...selected];

  const pending = () => input.value.split(',');

  function sync() {
    hidden.value = JSON.stringify([...tags, ...pending()]);
  }

  function render() {
    chips.replaceChildren(...tags.map(tag => {
      const remove = button('', () => {
        tags = tags.filter(item => item !== tag);
        render();
        input.focus();
      }, { className: 'tag-remove' });

      remove.setAttribute('aria-label', `Remove tag ${tag}`);
      remove.append(icon('close'));

      return node('li', { className: 'tag-chip' }, node('span', { text: `#${tag}` }), remove);
    }));

    const typed = tagKey(input.value.trim().replace(/^#+/, ''));
    const chosen = new Set(tags.map(tagKey));

    const offered = known.filter(tag => !chosen.has(tagKey(tag)) && tagKey(tag).includes(typed)).slice(0, 8);

    suggestions.replaceChildren(...offered.map(tag => button(`#${tag}`, () => {
      commit([tag]);
      input.value = '';
      render();
      input.focus();
    }, { className: 'tag-suggestion', disabled: tags.length >= MAX_TAGS })));

    suggestions.hidden = !offered.length;
    sync();
  }

  function commit(values) {
    try {
      tags = matchTagSpelling([...tags, ...values], known);
      input.setCustomValidity('');
    } catch (failure) {
      input.setCustomValidity(failure.message);
      input.reportValidity();

      return false;
    }

    return true;
  }

  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;

    event.preventDefault();

    if (commit(pending())) input.value = '';

    render();
  });

  input.addEventListener('input', () => {
    input.setCustomValidity('');

    if (input.value.includes(',')) {
      const parts = pending();
      const rest = parts.pop();

      if (commit(parts)) input.value = rest.trimStart();
    }

    render();
  });

  render();

  return node('div', { className: 'tag-field' },
    node('label', { className: 'field' }, node('span', { text: 'Tags (optional)' }), input,
      node('small', { className: 'muted', text: 'Group entries across categories, like Car or EMI. Enter or a comma adds a tag.' })),
    chips, suggestions, hidden);
}

function detailFields(record, amount, date, kind, changeKind = false) {
  const category = selection('category', [['', 'None'], ...categories.map(value => [value, value])], record?.category ?? '');
  const categoryField = field('Category (optional)', category);
  const description = node('input', { name: 'description', maxlength: 120, value: record?.description ?? '' });

  const updateType = value => {
    category.disabled = value !== 'expense';
    categoryField.hidden = category.disabled;
    description.placeholder = value === 'income' ? 'e.g. Paycheck' : 'e.g. Groceries';
  };

  const type = changeKind
    ? segmentedChoice('kind', 'Entry type', [['expense', 'Expense'], ['income', 'Income']], kind)
    : node('input', { type: 'hidden', name: 'kind', value: kind });

  type.addEventListener('change', event => updateType(event.target.value));
  updateType(kind);

  return [amount, type, date, field('Description (optional)', description), categoryField, tagField(record?.tags ?? [])];
}

/** A paycheck schedule sets payday, so the option appears only for recurring income. */
function paycheckField(checked) {
  const input = node('input', { type: 'checkbox', name: 'paycheck', checked });

  const layout = node('label', { className: 'check-field' }, input,
    node('span', { text: 'This is my paycheck' }),
    node('small', { className: 'muted', text: 'Bills are reserved until its next date.' }));

  return {
    layout,
    update(visible) {
      layout.hidden = input.disabled = !visible;
    }
  };
}

function details(values, currency) {
  return {
    currency,
    amount: parseMoney(values.get('amount'), currency),
    kind: values.get('kind'),
    description: values.get('description'),
    category: values.get('category') ?? '',
    tags: JSON.parse(values.get('tags') || '[]')
  };
}

/**
 * The shared entry and schedule sheet, plus one-tap settling.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createEditor(notify) {
  const dialog = document.querySelector('#editor');
  const form = document.querySelector('#editor-form');
  const title = document.querySelector('#editor-title');
  const fields = document.querySelector('#editor-fields');
  const error = document.querySelector('#editor-error');
  const save = document.querySelector('#save-editor');
  const close = document.querySelector('#close-editor');
  const cancel = document.querySelector('#cancel-editor');
  const remove = document.querySelector('#remove-editor');
  let submit, onRemove;
  let busy = false;

  close.append(icon('close'));
  close.addEventListener('click', () => dialog.close());
  cancel.addEventListener('click', () => dialog.close());
  remove.addEventListener('click', () => onRemove());

  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });

  /** `removal` fills the sheet's left action, used to delete or skip the record being edited. */
  function show(label, content, action, onSubmit, { destructive = false, removal } = {}) {
    title.textContent = label;
    fields.replaceChildren(...content);
    save.textContent = action;
    save.classList.toggle('destructive', destructive);
    remove.hidden = !removal;
    remove.textContent = removal?.label ?? '';
    onRemove = removal?.run;
    error.hidden = true;
    submit = onSubmit;

    if (destructive) cancel.setAttribute('autofocus', '');
    if (dialog.open) {
      (destructive ? cancel : fields.querySelector('[autofocus]') ?? save).focus();
    } else {
      dialog.showModal();
    }

    cancel.removeAttribute('autofocus');
    dialog.scrollTop = 0;
  }

  function confirmDelete(label, text, done, run) {
    show(label, [node('p', { text })], 'Delete', async () => {
      await run();

      return done;
    }, { destructive: true });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();

    if (busy) return;

    busy = true;
    error.hidden = true;
    for (const control of [save, cancel, close, remove]) control.disabled = true;
    dialog.setAttribute('aria-busy', 'true');

    try {
      const message = await submit(new FormData(form));

      dialog.close();
      notify(message);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      for (const control of [save, cancel, close, remove]) control.disabled = false;
      dialog.removeAttribute('aria-busy');
      busy = false;
    }
  });

  function editEntry(entry = null, { focusAmount = false, paycheck: asPaycheck = false } = {}) {
    const today = localToday();
    const currency = data.ledger.settings.currency;
    const id = entry?.id ?? crypto.randomUUID();
    const kind = entry?.kind ?? (asPaycheck ? 'income' : 'expense');
    const recorded = entry?.status === 'posted';
    const date = (recorded ? entry?.settledOn : entry?.date) ?? today;
    const dateControl = dateField('date', recorded ? (kind === 'expense' ? 'Paid on' : 'Received on') : 'Date', date, { latest: recorded ? today : undefined });
    const repeat = entry ? null : selection('repeat', [['', 'One time'], ...frequencies], asPaycheck ? 'monthly' : '');
    const timing = repeat ? node('div', { className: 'timing-grid' }, dateControl, field('Repeat', repeat)) : dateControl;
    const content = detailFields(entry, amountField(currency, entry?.amount, !entry || focusAmount), timing, kind, !entry);

    if (entry?.seriesId) content.push(scheduleNote(entry));
    if (repeat) {
      const end = scheduleEndField(dateControl);
      const endDate = end.querySelector('input');
      const paycheck = paycheckField(asPaycheck || nextPaycheck(data.ledger, today) === null);

      content.splice(3, 0, end, paycheck.layout);

      const applyRepeat = (currentKind = form.elements.kind.value) => {
        const repeating = Boolean(repeat.value);

        end.hidden = endDate.disabled = !repeating;
        paycheck.update(repeating && currentKind === 'income');
        dateControl.firstElementChild.textContent = repeating ? 'First date' : 'Date';
        save.textContent = repeating ? 'Save schedule' : 'Save entry';
      };

      repeat.addEventListener('change', () => applyRepeat());
      content[1].addEventListener('change', () => applyRepeat());
      applyRepeat(kind);
    }

    show(entry ? `Edit ${kind}` : 'Add entry', content, repeat?.value ? 'Save schedule' : 'Save entry', async values => {
      const input = { ...details(values, currency), id, expectedVersion: entry?.version ?? null };
      const frequency = values.get('repeat');
      const date = values.get('date');

      if (frequency) {
        const paycheck = values.get('paycheck') === 'on';

        await actions.changeSchedule({ ...input, anchor: date, frequency, endsOn: values.get('endsOn') || null, paycheck });

        return paycheck ? 'Paycheck schedule added.' : 'Recurring schedule added.';
      }

      const ledger = await actions.saveEntry({ ...input, date });

      if (entry) return 'Changes saved.';

      const saved = ledger.entries.find(item => item.id === id);

      if (saved?.status === 'pending') return input.kind === 'income' ? 'Income scheduled.' : 'Expense scheduled.';

      return input.kind === 'income' ? 'Income added.' : 'Expense added.';
    }, { removal: entry ? entryRemoval(entry) : undefined });
  }

  /** A one-time entry can be deleted. A recurring occurrence can only be skipped while it is unpaid. */
  function entryRemoval(entry) {
    if (entry.seriesId) {
      return entry.status === 'pending' ? { label: 'Skip date', run: () => skip(entry) } : undefined;
    }

    const kind = entry.kind === 'income' ? 'Income' : 'Expense';

    return {
      label: 'Delete',
      run: () => confirmDelete(`Delete ${kind.toLowerCase()}?`, `Delete ${entryName(entry)}? This cannot be undone.`,
        `${kind} deleted.`, () => actions.deleteEntry({ id: entry.id, expectedVersion: entry.version }))
    };
  }

  function scheduleNote(entry) {
    const schedule = data.ledger.schedules.find(item => item.id === entry.seriesId);
    const name = schedule ? entryName(schedule) : 'a recurring';

    const text = entry.status === 'pending'
      ? `Part of the ${name} schedule. Changes here apply to this date only. Skip the date to leave it out, or edit the schedule under Recurring.`
      : `Recorded from the ${name} schedule.`;

    return node('p', { className: 'muted', text });
  }

  /** One tap records the expected amount today. The toast offers Undo and a way to correct the amount. */
  async function settle(entry, control) {
    const currency = data.ledger.settings.currency;
    const stored = data.ledger.entries.some(item => item.id === entry.id);
    const name = entryName(entry);

    if (control) control.disabled = true;

    try {
      const ledger = await actions.settleEntry({
        id: entry.id, expectedVersion: entry.version, currency, amount: entry.amount, date: localToday()
      });

      const posted = ledger.entries.find(item => item.id === entry.id);

      notify(entry.kind === 'expense' ? `${name} marked paid.` : `${name} marked received.`, {
        actions: [
          { label: 'Undo', run: () => undoSettle(posted, entry, stored) },
          { label: 'Change amount', run: () => editRecorded(posted) }
        ]
      });
    } catch (failure) {
      notify(failure.message, { error: true });
    } finally {
      if (control) control.disabled = false;
    }
  }

  async function undoSettle(posted, previous, stored) {
    try {
      await actions.undoSettle({ id: posted.id, expectedVersion: posted.version, previous, stored });
      notify(previous.kind === 'expense' ? 'Payment undone.' : 'Receipt undone.');
    } catch (failure) {
      notify(failure.message, { error: true });
    }
  }

  function editRecorded(posted) {
    const current = data.ledger?.entries.find(item => item.id === posted.id);

    if (current?.status === 'posted') editEntry(current, { focusAmount: true });
    else notify('This payment is no longer recorded.', { error: true });
  }

  function skip(entry) {
    show('Skip this occurrence?', [
      node('p', { text: `Skip ${entryName(entry)} on this date. Only this occurrence will be skipped.` })
    ], 'Skip occurrence', async () => {
      await actions.skipEntry({ id: entry.id, expectedVersion: entry.version });

      return 'Occurrence skipped.';
    }, { destructive: true });
  }

  function editSchedule(schedule) {
    const currency = data.ledger.settings.currency;
    const anchor = dateField('anchor', 'First date', schedule.anchor);
    const frequency = selection('frequency', frequencies, schedule.frequency);
    const timing = node('div', { className: 'timing-grid' }, anchor, field('Repeat', frequency));
    const content = detailFields(schedule, amountField(currency, schedule.amount), timing, schedule.kind, true);
    const paycheck = paycheckField(schedule.paycheck ?? false);

    content.splice(3, 0, scheduleEndField(anchor, schedule.endsOn ?? ''), paycheck.layout);
    content[1].addEventListener('change', event => paycheck.update(event.target.value === 'income'));
    paycheck.update(schedule.kind === 'income');

    content.push(node('p', {
      className: 'muted', text: 'Changes apply from today. Earlier dates and edited occurrences keep their details.'
    }));

    show('Edit schedule', content, 'Save schedule', async values => {
      await actions.changeSchedule({
        ...details(values, currency), id: schedule.id, expectedVersion: schedule.version,
        anchor: values.get('anchor'), frequency: values.get('frequency'),
        endsOn: values.get('endsOn') || null, paycheck: values.get('paycheck') === 'on', paused: schedule.paused
      });

      return 'Schedule saved.';
    }, {
      removal: {
        label: 'Delete',
        run: () => confirmDelete('Delete schedule?',
          `Delete the ${entryName(schedule)} schedule? Unpaid occurrences are removed. Recorded payments stay in Activity. This cannot be undone.`,
          'Schedule deleted.', () => actions.deleteSchedule({ id: schedule.id, expectedVersion: schedule.version }))
      }
    });
  }


  /** The same Add sheet, filled in as monthly income marked as the paycheck. */
  const addPaycheck = () => editEntry(null, { paycheck: true });

  return { editEntry, addPaycheck, settle, skip, editSchedule };
}
