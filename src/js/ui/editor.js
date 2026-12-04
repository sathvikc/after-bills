import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { ariaAttr, classToggle, on, stringAttr } from 'lume-js/handlers';
import { localToday } from '../domain/dates.js';
import { moneyInput, parseMoney } from '../domain/money.js';
import { categories, frequencies, ledgerTags, matchTagSpelling, MAX_TAGS, tagKey } from '../domain/records.js';
import { nextPaycheck } from '../domain/recurrence.js';
import { actions, data } from '../state/store.js';
import { entryName, field, icon, node, segmentedChoice, selection } from './components.js';

const handlers = [
  stringAttr('min'), stringAttr('placeholder'), ariaAttr('busy'), classToggle('destructive'), on('click', 'keydown')
];

/**
 * What the open sheet shows. `mode` is entry, schedule or confirm; the effect in createEditor derives
 * labels and visibility from it and from the type, repeat, date and tags the user picks.
 */
const sheet = state({
  mode: 'entry', recorded: false, title: '', saveLabel: 'Save', destructive: false, removeLabel: '', noRemove: true,
  error: '', noError: true, busy: false, kind: 'expense', repeat: '', anchor: '', endMin: '0001-01-01', notExpense: false,
  descriptionHint: 'e.g. Groceries', dateLabel: 'Date', endHidden: true, paycheckHidden: true, today: '', firstHidden: true,
  firstLabel: 'Already paid on the first date',
  known: [], tags: [], tagText: '', tagsJson: '[]', suggestions: [], noSuggestions: true
});

/** Focus the amount only when it has to be typed, so opening a record does not raise the keyboard. */
function amountField(currency, value, autofocus = value == null) {
  return field(`Amount (${currency})`, node('input', {
    name: 'amount', className: 'amount-input', inputmode: 'decimal', placeholder: moneyInput(0, currency),
    maxlength: 24, required: true, autofocus, value: value == null ? '' : moneyInput(value, currency)
  }));
}

function dateField(name, latest) {
  return node('label', { className: 'field' }, node('span', { 'data-bind': 'dateLabel' }),
    node('input', { name, type: 'date', required: true, min: '0001-01-01', max: latest ?? '9999-12-31', 'data-bind': 'anchor' }));
}

function endField(value = '') {
  return node('label', { className: 'field', 'data-hidden': 'endHidden' }, node('span', { text: 'Repeat through (optional)' }),
    node('input', { name: 'endsOn', type: 'date', value, 'data-min': 'endMin', 'data-disabled': 'endHidden' }));
}

/** A new schedule starting on or before today can record that first date as done, so it shows in Activity. */
function firstField() {
  return node('label', { className: 'check-field', 'data-hidden': 'firstHidden' },
    node('input', { type: 'checkbox', name: 'recordFirst', checked: true, 'data-disabled': 'firstHidden' }),
    node('span', { 'data-bind': 'firstLabel' }),
    node('small', { className: 'muted', text: 'Records it in Activity now. Later dates stay in Upcoming.' }));
}

/** A paycheck schedule sets payday, so the option appears only for recurring income. */
function paycheckField(checked) {
  return node('label', { className: 'check-field', 'data-hidden': 'paycheckHidden' },
    node('input', { type: 'checkbox', name: 'paycheck', checked, 'data-disabled': 'paycheckHidden' }),
    node('span', { text: 'This is my paycheck' }),
    node('small', { className: 'muted', text: 'Bills are reserved until its next date.' }));
}

/**
 * Tags typed into one box. Enter or a comma adds them, suggestions offer tags already in use, and a
 * hidden field carries the chips plus any unfinished text so nothing typed is lost on save.
 */
function tagField() {
  return node('div', { className: 'tag-field' },
    node('label', { className: 'field' }, node('span', { text: 'Tags (optional)' }),
      node('input', {
        className: 'tag-input', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: 'e.g. Car, EMI',
        'data-bind': 'tagText', 'data-onkeydown': 'tagKeydown'
      }),
      node('small', { className: 'muted', text: 'Group entries across categories, like Car or EMI. Enter or a comma adds a tag.' })),
    node('ul', { className: 'tag-chips', 'aria-label': 'Tags on this entry' }),
    node('div', { className: 'tag-suggestions', role: 'group', 'aria-label': 'Tags you have used', 'data-hidden': 'noSuggestions' }),
    node('input', { type: 'hidden', name: 'tags', 'data-bind': 'tagsJson' }));
}

function detailFields(record, amount, timing, changeKind) {
  const category = selection('category', [['', 'None'], ...categories.map(value => [value, value])], record?.category ?? '', { 'data-disabled': 'notExpense' });
  const categoryField = field('Category (optional)', category);

  categoryField.setAttribute('data-hidden', 'notExpense');

  const type = changeKind
    ? segmentedChoice('kind', 'Entry type', [['expense', 'Expense'], ['income', 'Income']], sheet.kind, { bind: 'kind' })
    : node('input', { type: 'hidden', name: 'kind', value: sheet.kind });

  return [amount, type, timing,
    field('Description (optional)', node('input', { name: 'description', maxlength: 120, value: record?.description ?? '', 'data-placeholder': 'descriptionHint' })),
    categoryField, tagField()];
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

/** Add tags to the sheet in the ledger's spelling; a limit error shows on the tag box. */
function commitTags(values) {
  const input = document.querySelector('#editor-fields .tag-input');

  try {
    sheet.tags = matchTagSpelling([...sheet.tags, ...values], sheet.known);
    input?.setCustomValidity('');

    return true;
  } catch (failure) {
    input?.setCustomValidity(failure.message);
    input?.reportValidity();

    return false;
  }
}

function deriveSheet() {
  const { mode, recorded, kind, repeat: frequency, anchor, tags, tagText, known, today } = sheet;
  const repeating = mode === 'schedule' || Boolean(frequency);
  const typed = tagKey(tagText.trim().replace(/^#+/, ''));
  const chosen = new Set(tags.map(tagKey));
  const offered = known.filter(tag => !chosen.has(tagKey(tag)) && tagKey(tag).includes(typed)).slice(0, 8);

  sheet.notExpense = kind !== 'expense';
  sheet.descriptionHint = kind === 'income' ? 'e.g. Paycheck' : 'e.g. Groceries';
  sheet.endHidden = !repeating;
  sheet.paycheckHidden = !(repeating && kind === 'income');
  sheet.endMin = anchor || '0001-01-01';
  sheet.firstHidden = !(mode === 'entry' && frequency && anchor && anchor <= today);
  sheet.firstLabel = kind === 'income' ? 'Already received on the first date' : 'Already paid on the first date';
  sheet.dateLabel = recorded ? (kind === 'expense' ? 'Paid on' : 'Received on') : repeating ? 'First date' : 'Date';
  sheet.suggestions = offered.map(tag => ({ key: tagKey(tag), label: tag, full: tags.length >= MAX_TAGS }));
  sheet.noSuggestions = !offered.length;
  sheet.tagsJson = JSON.stringify([...tags, ...tagText.split(',')]);

  if (mode !== 'confirm') sheet.saveLabel = repeating ? 'Save schedule' : 'Save entry';
}

/**
 * The shared entry and schedule sheet, plus one-tap settling.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createEditor(notify) {
  const dialog = document.querySelector('#editor');
  const form = document.querySelector('#editor-form');
  const fields = document.querySelector('#editor-fields');
  const save = document.querySelector('#save-editor');
  const cancel = document.querySelector('#cancel-editor');
  let submit, onRemove, opened;

  document.querySelector('#close-editor').append(icon('close'));

  Object.assign(sheet, {
    closeSheet: () => dialog.close(),
    removeRecord: () => onRemove(),
    tagKeydown(event) {
      if (event.key !== 'Enter' || event.isComposing) return;

      event.preventDefault();

      if (commitTags(sheet.tagText.split(','))) sheet.tagText = '';
    }
  });

  bindDom(dialog, sheet, { immediate: true, handlers });
  effect(deriveSheet);

  // A comma ends a tag: everything before the last comma becomes chips, the rest stays in the box.
  watch(sheet, 'tagText', text => {
    if (!text.includes(',')) return;

    const parts = text.split(',');
    const rest = parts.pop();

    if (commitTags(parts)) sheet.tagText = rest.trimStart();
  }, { immediate: false });

  dialog.addEventListener('cancel', event => {
    if (sheet.busy) event.preventDefault();
  });

  /** Bind freshly built fields to the sheet, releasing the previous sheet's bindings first. */
  function bindFields() {
    opened?.dispose();
    opened = createCleanupGroup();

    const chips = fields.querySelector('.tag-chips');
    const suggestions = fields.querySelector('.tag-suggestions');

    if (chips) {
      opened.add(repeat(chips, sheet, 'tags', {
        key: tag => tagKey(tag),
        element: 'li',
        create(tag, element) {
          const label = node('span');
          const remove = node('button', { type: 'button', className: 'button tag-remove' }, icon('close'));

          remove.addEventListener('click', () => {
            sheet.tags = sheet.tags.filter(item => tagKey(item) !== tagKey(element.tag));
            fields.querySelector('.tag-input').focus();
          });

          element.className = 'tag-chip';
          element.append(label, remove);
          element.parts = { label, remove };
        },
        update(tag, element) {
          element.tag = tag;
          element.parts.label.textContent = `#${tag}`;
          element.parts.remove.setAttribute('aria-label', `Remove tag ${tag}`);
        }
      }));

      opened.add(repeat(suggestions, sheet, 'suggestions', {
        key: option => option.key,
        element: 'button',
        create(option, element) {
          element.type = 'button';
          element.className = 'button tag-suggestion';

          element.addEventListener('click', () => {
            commitTags([element.option.label]);
            sheet.tagText = '';
            fields.querySelector('.tag-input').focus();
          });
        },
        update(option, element) {
          element.option = option;
          element.textContent = `#${option.label}`;
          element.disabled = option.full;
        }
      }));
    }

    opened.add(bindDom(fields, sheet, { immediate: true, handlers }));
  }

  /** `removal` fills the sheet's left action, used to delete or skip the record being edited. */
  function show(label, content, onSubmit, { mode = 'entry', action, destructive = false, removal } = {}) {
    Object.assign(sheet, {
      mode, title: label, destructive, noRemove: !removal, removeLabel: removal?.label ?? '', error: '', noError: true
    });

    if (action) sheet.saveLabel = action;

    onRemove = removal?.run;
    submit = onSubmit;
    fields.replaceChildren(...content);
    bindFields();

    if (destructive) cancel.setAttribute('autofocus', '');
    if (dialog.open) {
      (destructive ? cancel : fields.querySelector('[autofocus]') ?? save).focus();
    } else {
      dialog.showModal();
    }

    cancel.removeAttribute('autofocus');
    dialog.scrollTop = 0;
  }

  /** Reset the sheet's inputs for a record; schedules and new entries carry the type, repeat and tags. */
  function prepare(record, { kind, recorded = false, anchor, frequency = '' }) {
    Object.assign(sheet, {
      recorded, kind, repeat: frequency, anchor, today: localToday(), known: ledgerTags(data.ledger), tags: [...(record?.tags ?? [])], tagText: ''
    });
  }

  function confirmDelete(label, text, done, run) {
    show(label, [node('p', { text })], async () => {
      await run();

      return done;
    }, { mode: 'confirm', action: 'Delete', destructive: true });
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();

    if (sheet.busy) return;

    sheet.busy = true;
    sheet.noError = true;

    try {
      const message = await submit(new FormData(form));

      dialog.close();
      notify(message);
    } catch (failure) {
      sheet.error = failure.message;
      sheet.noError = false;
    } finally {
      sheet.busy = false;
    }
  });

  function editEntry(entry = null, { focusAmount = false, paycheck: asPaycheck = false } = {}) {
    const today = localToday();
    const currency = data.ledger.settings.currency;
    const id = entry?.id ?? crypto.randomUUID();
    const kind = entry?.kind ?? (asPaycheck ? 'income' : 'expense');
    const recorded = entry?.status === 'posted';

    prepare(entry, { kind, recorded, anchor: (recorded ? entry?.settledOn : entry?.date) ?? today, frequency: asPaycheck ? 'monthly' : '' });
    const date = dateField('date', recorded ? today : undefined);

    const timing = entry ? date
      : node('div', { className: 'timing-grid' }, date, field('Repeat', selection('repeat', [['', 'One time'], ...frequencies], sheet.repeat, { 'data-bind': 'repeat' })));

    const content = detailFields(entry, amountField(currency, entry?.amount, !entry || focusAmount), timing, !entry);

    if (entry?.seriesId) content.push(scheduleNote(entry));
    if (!entry) content.splice(3, 0, endField(), firstField(), paycheckField(asPaycheck || nextPaycheck(data.ledger, today) === null));

    show(entry ? `Edit ${kind}` : 'Add entry', content, async values => {
      const input = { ...details(values, currency), id, expectedVersion: entry?.version ?? null };
      const frequency = values.get('repeat');
      const when = values.get('date');

      if (frequency) {
        const paycheck = values.get('paycheck') === 'on';

        await actions.changeSchedule({
          ...input, anchor: when, frequency, endsOn: values.get('endsOn') || null, paycheck, recordFirst: values.get('recordFirst') === 'on'
        });

        return paycheck ? 'Paycheck schedule added.' : 'Recurring schedule added.';
      }

      const ledger = await actions.saveEntry({ ...input, date: when });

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
    ], async () => {
      await actions.skipEntry({ id: entry.id, expectedVersion: entry.version });

      return 'Occurrence skipped.';
    }, { mode: 'confirm', action: 'Skip occurrence', destructive: true });
  }

  function editSchedule(schedule) {
    const currency = data.ledger.settings.currency;

    prepare(schedule, { kind: schedule.kind, anchor: schedule.anchor });
    const timing = node('div', { className: 'timing-grid' }, dateField('anchor'), field('Repeat', selection('frequency', frequencies, schedule.frequency)));
    const content = detailFields(schedule, amountField(currency, schedule.amount), timing, true);

    content.splice(3, 0, endField(schedule.endsOn ?? ''), paycheckField(schedule.paycheck ?? false));

    content.push(node('p', {
      className: 'muted', text: 'Changes apply from today. Earlier dates and edited occurrences keep their details.'
    }));

    show('Edit schedule', content, async values => {
      await actions.changeSchedule({
        ...details(values, currency), id: schedule.id, expectedVersion: schedule.version,
        anchor: values.get('anchor'), frequency: values.get('frequency'),
        endsOn: values.get('endsOn') || null, paycheck: values.get('paycheck') === 'on', paused: schedule.paused
      });

      return 'Schedule saved.';
    }, {
      mode: 'schedule',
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
