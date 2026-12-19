import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { ariaAttr, classToggle, on, stringAttr } from 'lume-js/handlers';
import { daysBetween, localToday } from '../domain/dates.js';
import { moneyInput, parseMoney } from '../domain/money.js';
import { matchTagSpelling, MAX_TAGS, repeatUnits, tagKey } from '../domain/records.js';
import { descriptionSuggestions, descriptionTags, suggestedTags } from '../domain/suggestions.js';
import { actions, data } from '../state/store.js';
import { dateLabel } from '../state/view-state.js';
import { bankAmount, button, closeOnBackdrop, field, icon, node, repeatDetail, segmentedChoice, selection, transactionName } from './components.js';

const handlers = [
  stringAttr('min'), stringAttr('placeholder'), stringAttr('aria-activedescendant'), ariaAttr('busy'), classToggle('destructive'), classToggle('icon-only'),
  on('click', 'keydown', 'input', 'focus', 'blur')
];

/**
 * What the open sheet shows. `mode` is transaction, schedule or confirm; the effect in createEditor derives
 * labels and visibility from it and from the type, repeat, date and tags the user picks.
 */
const sheet = state({
  mode: 'transaction', recorded: false, title: '', saveLabel: 'Save', destructive: false, removeLabel: '', noRemove: true,
  removeIconOnly: false, error: '', noError: true, busy: false, kind: 'expense', repeat: '', anchor: '', endMin: '0001-01-01',
  descriptionHint: 'e.g. Weekly shop', dateLabel: 'Date', endHidden: true, everyHidden: true, today: '', firstHidden: true,
  firstLabel: 'Already paid on the first date', autopayLabel: 'Paid automatically',
  known: [], tags: [], tagText: '', tagsJson: '[]', suggestions: [], noSuggestions: true,
  description: '', descriptionFocused: false, descriptionDismissed: false, descriptionActive: -1, descriptionOptions: [],
  descriptionOpen: false, descriptionClosed: true, descriptionActiveId: '',
  // On an unpaid date of a running schedule: whether the sheet changes this date only, and the repeat for later dates.
  oneDate: true, seriesRepeat: 'monthly', seriesEveryHidden: true, seriesNote: ''
});

/** Focus the amount only when it has to be typed, so opening a record does not raise the keyboard. */
function amountField(currency, value, autofocus = value == null) {
  return field(`Amount (${currency})`, bankAmount(node('input', {
    name: 'amount', className: 'amount-input', placeholder: moneyInput(0, currency),
    maxlength: 24, required: true, autofocus, value: value == null ? '' : moneyInput(value, currency)
  }), () => currency));
}

function dateField(name, latest) {
  return node('label', { className: 'field' }, node('span', { 'data-bind': 'dateLabel' }),
    node('input', { name, type: 'date', required: true, min: '0001-01-01', max: latest ?? '9999-12-31', 'data-bind': 'anchor' }));
}

/** The Repeat choices: the usual ones first, then Custom for any count of days, weeks or months. */
const repeatChoices = [
  ['weekly', 'Weekly'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Monthly'], ['quarterly', 'Every 3 months'],
  ['half-yearly', 'Every 6 months'], ['yearly', 'Yearly'], ['custom', 'Custom…']
];

const presets = { quarterly: { frequency: 'months', every: 3 }, 'half-yearly': { frequency: 'months', every: 6 }, yearly: { frequency: 'months', every: 12 } };

/** The choice that shows a stored schedule's repeat: a fixed one, a preset, or Custom. */
function repeatChoice({ frequency, every }) {
  const preset = Object.entries(presets).find(([, value]) => value.frequency === frequency && value.every === every);

  return preset?.[0] ?? (repeatUnits[frequency] ? 'custom' : frequency);
}

/** "Every [15] [days]", shown only while Custom is chosen. */
function customField(schedule, hiddenKey = 'everyHidden') {
  const custom = schedule && repeatUnits[schedule.frequency] && repeatChoice(schedule) === 'custom';
  const unit = custom ? schedule.frequency : 'days';

  return node('div', { className: 'field', role: 'group', 'aria-labelledby': 'custom-repeat-label', 'data-hidden': hiddenKey },
    node('span', { id: 'custom-repeat-label', text: 'Repeat every' }),
    node('div', { className: 'timing-grid' },
      node('input', {
        name: 'every', type: 'number', inputmode: 'numeric', min: 1, step: 1, required: true, value: custom ? schedule.every : 15,
        'aria-label': 'How many', 'data-disabled': hiddenKey
      }),
      selection('unit', [['days', 'days'], ['weeks', 'weeks'], ['months', 'months']], unit, { 'aria-label': 'Unit', 'data-disabled': hiddenKey })));
}

/** The repeat a form asks for, as the schedule stores it. */
function repeatDetails(values, name = 'repeat') {
  const choice = values.get(name);

  if (choice === 'custom') return { frequency: values.get('unit'), every: Number(values.get('every')) };

  return presets[choice] ?? { frequency: choice };
}

function endField(value = '', hiddenKey = 'endHidden') {
  return node('label', { className: 'field', 'data-hidden': hiddenKey }, node('span', { text: 'Repeat through (optional)' }),
    node('input', { name: 'endsOn', type: 'date', value, 'data-min': 'endMin', 'data-disabled': hiddenKey }));
}

/** A new schedule starting on or before today can record that first date as done, so it shows in Activity. */
function firstField(checked = true) {
  return node('label', { className: 'check-field', 'data-hidden': 'firstHidden' },
    node('input', { type: 'checkbox', name: 'recordFirst', checked, 'data-disabled': 'firstHidden' }),
    node('span', { 'data-bind': 'firstLabel' }),
    node('small', { className: 'muted', text: 'Records it in Activity now. Later dates stay in Upcoming.' }));
}

/** Shown whenever the sheet repeats, so adding a schedule and editing it offer the same choices. */
function autopayField(checked = false, hiddenKey = 'endHidden') {
  return node('label', { className: 'check-field', 'data-hidden': hiddenKey },
    node('input', { type: 'checkbox', name: 'autopay', checked, 'data-disabled': hiddenKey }),
    node('span', { 'data-bind': 'autopayLabel' }),
    node('small', { className: 'muted', text: 'On its date it moves to Activity at this amount, without a tap. For autopay bills and fixed pay.' }));
}

/**
 * Tags typed into one box. Enter or a comma adds them, suggestions offer tags already in use, and a
 * hidden field carries the chips plus any unfinished text so nothing typed is lost on save.
 */
function tagField() {
  return node('div', { className: 'tag-field' },
    node('label', { className: 'field' }, node('span', { text: 'Tags (optional)' }),
      node('input', {
        className: 'tag-input', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done', placeholder: 'e.g. Groceries, Amazon',
        'data-bind': 'tagText', 'data-onkeydown': 'tagKeydown'
      }),
      node('small', { className: 'muted', text: 'Name the place, the kind of spending or both, like Groceries, Amazon or Gas. Enter or a comma adds a tag.' })),
    node('ul', { className: 'tag-chips', 'aria-label': 'Tags on this transaction' }),
    node('div', { className: 'tag-suggestions', role: 'group', 'aria-label': 'Tags you have used', 'data-hidden': 'noSuggestions' }),
    node('input', { type: 'hidden', name: 'tags', 'data-bind': 'tagsJson' }));
}

function detailFields(record, amount, timing, changeKind) {
  const type = changeKind
    ? segmentedChoice('kind', 'Transaction type', [['expense', 'Expense'], ['income', 'Income']], sheet.kind, { bind: 'kind' })
    : node('input', { type: 'hidden', name: 'kind', value: sheet.kind });

  return [amount, type, timing,
    descriptionField(), tagField()];
}

/**
 * The description box, with a list of descriptions used before that narrows as you type. Choosing one fills the box;
 * the arrow keys move through the list, Enter chooses and Escape closes it.
 */
function descriptionField() {
  return node('div', { className: 'field' },
    node('label', { for: 'description-input', text: 'Description (optional)' }),
    node('div', { className: 'combo' },
      node('input', {
        id: 'description-input', name: 'description', maxlength: 120, autocomplete: 'off', role: 'combobox',
        'aria-autocomplete': 'list', 'aria-controls': 'description-options', 'data-aria-expanded': 'descriptionOpen',
        'data-aria-activedescendant': 'descriptionActiveId', 'data-bind': 'description', 'data-placeholder': 'descriptionHint',
        'data-oninput': 'descriptionInput', 'data-onkeydown': 'descriptionKeydown', 'data-onfocus': 'descriptionFocus', 'data-onblur': 'descriptionBlur'
      }),
      node('ul', { id: 'description-options', className: 'combo-list', role: 'listbox', 'aria-label': 'Descriptions you have used', 'data-hidden': 'descriptionClosed' })));
}

/** Fill the description from the list and close it. */
function chooseDescription(label) {
  Object.assign(sheet, { description: label, descriptionDismissed: true, descriptionActive: -1 });
}

function details(values, currency) {
  return {
    currency,
    amount: parseMoney(values.get('amount'), currency),
    kind: values.get('kind'),
    description: values.get('description'),
    tags: JSON.parse(values.get('tags') || '[]')
  };
}

/** Each suggestion, with the tags this description carried before moved to the front and marked. A repeating record ranks the tags schedules use first. */
function tagChoices(book, chosen, kind, description, repeating) {
  const matched = descriptionTags(book, description, kind);
  const marked = new Set(matched.map(tagKey));

  return [
    ...matched.map(tag => ({ tag, matched: true })),
    ...suggestedTags(book, { chosen, kind, repeating }).filter(tag => !marked.has(tagKey(tag))).map(tag => ({ tag, matched: false }))
  ];
}

/** Add tags to the sheet in the book's spelling; a limit error shows on the tag box. */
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
  const { mode, recorded, kind, repeat: frequency, anchor, tags, tagText, known, today, description } = sheet;
  const { descriptionFocused, descriptionDismissed, descriptionActive } = sheet;
  const repeating = mode === 'schedule' || Boolean(frequency);
  const typed = tagKey(tagText.trim().replace(/^#+/, ''));
  const chosen = new Set(tags.map(tagKey));
  // Re-ranked as tags and the description change, so the next suggestion is the tag that usually goes with them.
  const choices = data.book ? tagChoices(data.book, tags, kind, description, repeating) : known.map(tag => ({ tag, matched: false }));
  const offered = choices.filter(({ tag }) => !chosen.has(tagKey(tag)) && tagKey(tag).includes(typed)).slice(0, 8);
  const options = data.book && mode !== 'confirm' ? descriptionSuggestions(data.book, description, kind) : [];
  const open = descriptionFocused && !descriptionDismissed && options.length > 0;

  sheet.descriptionHint = kind === 'income' ? 'e.g. December salary' : 'e.g. Weekly shop';
  sheet.endHidden = !repeating;
  sheet.everyHidden = frequency !== 'custom';
  sheet.seriesEveryHidden = sheet.oneDate || sheet.seriesRepeat !== 'custom';
  sheet.seriesNote = sheet.oneDate ? 'Only this date changes. A new date moves just this one.' : 'This date and every later one change. A new date moves them all.';
  sheet.endMin = anchor || '0001-01-01';
  sheet.firstHidden = !(mode === 'transaction' && frequency && anchor && anchor <= today);
  sheet.firstLabel = kind === 'income' ? 'Already received on the first date' : 'Already paid on the first date';
  sheet.autopayLabel = kind === 'income' ? 'Received automatically' : 'Paid automatically';
  sheet.dateLabel = recorded ? (kind === 'expense' ? 'Paid on' : 'Received on') : repeating ? 'First date' : 'Date';
  sheet.suggestions = offered.map(({ tag, matched }) => ({ key: tagKey(tag), label: tag, matched, full: tags.length >= MAX_TAGS }));
  sheet.descriptionOptions = options.map((label, index) => ({ key: label, label, id: `description-option-${index}`, active: index === descriptionActive }));
  sheet.descriptionOpen = open;
  sheet.descriptionClosed = !open;
  sheet.descriptionActiveId = open && descriptionActive >= 0 && descriptionActive < options.length ? `description-option-${descriptionActive}` : '';
  sheet.noSuggestions = !offered.length;
  sheet.tagsJson = JSON.stringify([...tags, ...tagText.split(',')]);

  if (mode !== 'confirm') sheet.saveLabel = repeating || !sheet.oneDate ? 'Save schedule' : 'Save transaction';
}

/**
 * The shared transaction and schedule sheet, plus one-tap settling.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createEditor(notify) {
  const dialog = document.querySelector('#editor');
  const form = document.querySelector('#editor-form');
  const fields = document.querySelector('#editor-fields');
  const save = document.querySelector('#save-editor');
  const cancel = document.querySelector('#cancel-editor');
  let submit, onRemove, opened, shown, back;

  document.querySelector('#close-editor').append(icon('close'));
  document.querySelector('#remove-icon').append(icon('trash'));

  Object.assign(sheet, {
    closeSheet: () => dialog.close(),
  // Cancel on a delete confirmation goes back to the sheet it came from, with what was typed there.
  cancelSheet: () => back ? show(back.label, back.content, back.onSubmit, back.options) : dialog.close(),
  scopeInput: event => {
    if (event.target.name === 'scope') sheet.oneDate = event.target.value !== 'later';
  },
    removeRecord: () => onRemove(),
    descriptionInput: () => Object.assign(sheet, { descriptionDismissed: false, descriptionActive: -1 }),
    descriptionFocus: () => Object.assign(sheet, { descriptionFocused: true, descriptionDismissed: false }),
    descriptionBlur: () => Object.assign(sheet, { descriptionFocused: false, descriptionActive: -1 }),
    descriptionKeydown(event) {
      const count = sheet.descriptionOptions.length;
      const active = sheet.descriptionActive;

      if (event.isComposing) return;

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!count) return;

        event.preventDefault();
        sheet.descriptionDismissed = false;
        sheet.descriptionActive = event.key === 'ArrowDown' ? Math.min(active + 1, count - 1) : Math.max(active - 1, -1);
      } else if (event.key === 'Enter' && sheet.descriptionOpen && active >= 0) {
        event.preventDefault();
        chooseDescription(sheet.descriptionOptions[active].label);
      } else if (event.key === 'Escape' && sheet.descriptionOpen) {
        // Close the list, not the sheet.
        event.preventDefault();
        event.stopPropagation();
        Object.assign(sheet, { descriptionDismissed: true, descriptionActive: -1 });
      }
    },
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
  closeOnBackdrop(dialog, () => !sheet.busy);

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
          // A tag this description carried before stands out, and is still added only when tapped.
          element.classList.toggle('matched', option.matched);
          element.setAttribute('aria-label', option.matched ? `Add tag ${option.label}, used before with this description` : `Add tag ${option.label}`);
        }
      }));
    }

    const descriptions = fields.querySelector('.combo-list');

    if (descriptions) {
      opened.add(repeat(descriptions, sheet, 'descriptionOptions', {
        key: option => option.key,
        element: 'li',
        create(option, element) {
          element.setAttribute('role', 'option');
          // Keep focus in the box, so the list does not close before the tap lands.
          for (const type of ['pointerdown', 'mousedown']) element.addEventListener(type, event => event.preventDefault());
          element.addEventListener('click', () => chooseDescription(element.option.label));
        },
        update(option, element) {
          element.option = option;
          element.id = option.id;
          element.textContent = option.label;
          element.classList.toggle('active', option.active);
          element.setAttribute('aria-selected', String(option.active));
        }
      }));
    }

    opened.add(bindDom(fields, sheet, { immediate: true, handlers }));
  }

  /** `removal` fills the sheet's left action, used to delete or skip the record being edited. */
  function show(label, content, onSubmit, options = {}) {
    const { mode = 'transaction', action, destructive = false, removal } = options;

    back = options.back ?? null;
    shown = { label, content, onSubmit, options };
    Object.assign(sheet, {
      mode, title: label, destructive, noRemove: !removal, removeLabel: removal?.label ?? '', removeIconOnly: removal?.label === 'Delete',
      error: '', noError: true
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

  /** Reset the sheet's inputs for a record; schedules and new transactions carry the type, repeat and tags. */
  function prepare(record, { kind, recorded = false, anchor, frequency = '' }) {
    Object.assign(sheet, {
      recorded, kind, repeat: frequency, anchor, today: localToday(), known: suggestedTags(data.book, { kind }), tags: [...(record?.tags ?? [])], tagText: '',
      description: record?.description ?? '', descriptionFocused: false, descriptionDismissed: false, descriptionActive: -1
    });
  }

  function confirmDelete(label, text, done, run) {
    show(label, [node('p', { text })], async () => {
      await run();

      return done;
    }, { mode: 'confirm', action: 'Delete', destructive: true, back: shown });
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

  /**
   * Open a transaction. An unpaid date of a schedule opens the same sheet wherever it is tapped (Home, Upcoming or
   * Recurring): Mark paid on top, then the date's details with a choice of this date only or this and later dates.
   */
  function editTransaction(transaction = null, { focusAmount = false, income = false } = {}) {
    const series = transaction?.seriesId && data.book.schedules.find(item => item.id === transaction.seriesId);
    const today = localToday();
    const currency = data.book.settings.currency;
    const id = transaction?.id ?? crypto.randomUUID();
    const kind = transaction?.kind ?? (income ? 'income' : 'expense');
    const recorded = transaction?.status === 'posted';

    prepare(transaction, { kind, recorded, anchor: (recorded ? transaction?.settledOn : transaction?.date) ?? today, frequency: income ? 'monthly' : '' });
  Object.assign(sheet, { oneDate: true, seriesRepeat: series ? repeatChoice(series) : 'monthly' });
    const date = dateField('date', recorded ? today : undefined);
    // A new or one-time transaction gets the whole Add sheet, so choosing a repeat turns it into a schedule.
    const repeatable = !transaction?.seriesId;

    const timing = repeatable
      ? node('div', { className: 'timing-grid' }, date, field('Repeat', selection('repeat', [['', 'One time'], ...repeatChoices], sheet.repeat, { 'data-bind': 'repeat' })))
      : date;

    const content = detailFields(transaction, amountField(currency, transaction?.amount, !transaction || focusAmount), timing, !transaction);

    // An unpaid date of a running schedule can change on its own or with every later date, like a calendar series.
    const running = series && transaction.status === 'pending' ? runningSchedule(series.id, today) : null;

    // Right under the date, so the choice shows without scrolling: [amount, type, date, scope, description, tags].
    // Choosing this and later dates also offers how the schedule repeats from here, so it needs no sheet of its own.
  if (running) content.splice(3, 0, scopeField(running), ...seriesFields(running));
    if (repeatable) content.splice(3, 0, customField(), endField(), autopayField(), firstField(!transaction || recorded));
    if (series) content.unshift(scheduleCard(series, transaction, Boolean(running)));

    show(transaction ? `Edit ${kind}` : 'Add transaction', content, async values => {
      const input = { ...details(values, currency), id, expectedVersion: transaction?.version ?? null };
      const frequency = values.get('repeat');
      const when = values.get('date');

      if (frequency) {
        const schedule = {
          ...input, anchor: when, ...repeatDetails(values), endsOn: values.get('endsOn') || null, recordFirst: values.get('recordFirst') === 'on',
          autopay: values.has('autopay')
        };

        if (transaction) {
          await actions.repeatTransaction({ id, expectedVersion: transaction.version }, { ...schedule, id: crypto.randomUUID(), expectedVersion: null });

          return 'Changed to a recurring schedule.';
        }

        await actions.changeSchedule(schedule);

        return 'Recurring schedule added.';
      }

      if (running && values.get('scope') === 'later') {
        await actions.changeFromOccurrence({
          ...input, date: when, scheduleVersion: running.version, ...repeatDetails(values, 'seriesRepeat'),
          endsOn: values.get('endsOn') || null, autopay: values.has('autopay'), paused: values.has('paused')
        });

        return values.has('paused') ? 'Paused from this date.' : 'Changes saved for this and later dates.';
      }

      const book = await actions.saveTransaction({ ...input, date: when });

      if (transaction) return 'Changes saved.';

      const saved = book.transactions.find(item => item.id === id);

      if (saved?.status === 'pending') return input.kind === 'income' ? 'Income scheduled.' : 'Expense scheduled.';

      return input.kind === 'income' ? 'Income added.' : 'Expense added.';
    }, { removal: transaction ? transactionRemoval(transaction) : undefined });
  }

  /**
   * Every transaction can be deleted from its sheet. A date of a schedule follows the sheet's scope choice: this date
   * only (it stays skipped, so it never comes back as unpaid), or this and later dates (the schedule ends the day before,
   * or goes when nothing comes before). A recorded payment from a schedule goes on its own; the schedule stays.
   */
  function transactionRemoval(transaction) {
    const kind = transaction.kind === 'income' ? 'Income' : 'Expense';
    const name = transactionName(transaction);
    const deleteOne = () => actions.deleteTransaction({ id: transaction.id, expectedVersion: transaction.version });

    if (!transaction.seriesId) {
      return {
        label: 'Delete',
        run: () => confirmDelete(`Delete ${kind.toLowerCase()}?`, `Delete ${name}? This cannot be undone.`, `${kind} deleted.`, deleteOne)
      };
    }

    if (transaction.status !== 'pending') {
      return {
        label: 'Delete',
        run: () => confirmDelete('Delete payment?', `Delete this ${name} payment? The schedule and its other dates stay, and this date will not come back as unpaid.`,
          'Payment deleted.', deleteOne)
      };
    }

    const on = dateLabel(transaction.date, localToday());

    return {
      label: 'Delete',
      run: () => {
        const running = runningSchedule(transaction.seriesId, localToday());

        if (running && form.elements.namedItem('scope')?.value === 'later') {
          confirmDelete(`Delete ${name} from ${on} on?`,
            `Delete ${name} on ${on} and every later date? Earlier dates and recorded payments stay. If nothing comes before ${on}, the schedule is deleted.`,
            'Later dates deleted.', () => actions.deleteScheduleFrom({ id: running.id, expectedVersion: running.version, from: transaction.occurrenceOn }));

          return;
        }

        confirmDelete('Delete this date?', `Delete ${name} on ${on} only? Later dates stay.`, 'Date deleted.', deleteOne);
      }
    };
  }

  /** The schedule an occurrence belongs to, while it is neither paused nor ended. */
  function runningSchedule(id, today) {
    const schedule = data.book.schedules.find(item => item.id === id);

    return schedule && !schedule.paused && !(schedule.endsOn && schedule.endsOn < today) ? schedule : null;
  }

  /**
   * The schedule behind one of its dates, described like its Recurring row, with a way to its sheet. A recorded
   * payment keeps what was actually paid. An unpaid date says when it is due and can be marked paid or received
   * today, early too, at the amount in the form; the schedule and its dates stay as they are.
   */
  function scheduleCard(schedule, transaction, scoped) {
    const edit = button('Edit schedule', () => editSchedule(schedule), { className: 'secondary small' });

    if (transaction.status !== 'pending') {
      return node('section', { className: 'schedule-card' },
        node('p', {}, node('strong', { text: repeatDetail(schedule).join(' · ') }), node('span', { className: 'muted', text: 'This is the payment recorded on this date.' })),
        edit);
    }

    const today = localToday();
    const late = daysBetween(transaction.date, today);
    const income = transaction.kind === 'income';
    const when = `${income ? 'Expected' : 'Due'} ${dateLabel(transaction.date, today)}${late > 0 ? `, ${late} ${late === 1 ? 'day' : 'days'} late` : ''}`;
    const notes = scoped ? [] : [node('span', { className: 'muted', text: 'Changes here apply to this date only.' })];

    // A running schedule changes from here, under This and later dates; one that has stopped keeps its own sheet.
    return node('section', { className: 'schedule-card', 'aria-label': 'This date' },
      node('p', {}, node('strong', { text: [when, ...repeatDetail(schedule)].join(' · ') }), ...notes),
      node('div', { className: 'card-actions' },
        button(income ? 'Mark received' : 'Mark paid', () => settleFromSheet(transaction), { className: 'primary small' }), ...scoped ? [] : [edit]));
  }

  /** Mark the open date paid or received today at the amount typed in the sheet, which a varying bill or paycheck needs. */
  function settleFromSheet(transaction) {
    const input = form.elements.namedItem('amount');
    let amount;

    try {
      amount = parseMoney(input.value, data.book.settings.currency);
      input.setCustomValidity('');
    } catch (failure) {
      input.setCustomValidity(failure.message);
      input.reportValidity();

      return;
    }

    dialog.close();
    void settle(transaction, null, amount);
  }

  /**
   * Like a calendar series: this date only, or this date and every later one. A new date moves this date only;
   * the amount, description and tags carry on in the schedule.
   */
  function scopeField(series) {
    const choice = (value, label, checked = false) => node('label', { className: 'check-field' },
      node('input', { type: 'radio', name: 'scope', value, checked }), node('span', { text: label }));

    return node('fieldset', { className: 'field scope-choice', 'data-oninput': 'scopeInput' },
      node('legend', { text: 'Apply changes to' }),
      choice('one', 'This date only', true),
      choice('later', `This and later ${transactionName(series)} dates`),
      node('small', { className: 'muted', 'data-bind': 'seriesNote' }));
  }

  /** What This and later dates can also change: the repeat, its end, autopay and a pause, as on the schedule. */
  function seriesFields(series) {
    const repeat = field('Repeat', selection('seriesRepeat', repeatChoices, repeatChoice(series), { 'data-bind': 'seriesRepeat', 'data-disabled': 'oneDate' }));

    repeat.dataset.hidden = 'oneDate';

    return [repeat, customField(series, 'seriesEveryHidden'), endField(series.endsOn ?? '', 'oneDate'), autopayField(Boolean(series.autopay), 'oneDate'),
      node('label', { className: 'check-field', 'data-hidden': 'oneDate' },
        node('input', { type: 'checkbox', name: 'paused', 'data-disabled': 'oneDate' }),
        node('span', { text: 'Pause from this date' }),
        node('small', { className: 'muted', text: 'No new dates until you turn this off in Recurring. Recorded payments stay.' }))];
  }

  /** One tap records the expected amount (or the one given) today. The toast offers Undo and a way to correct the amount. */
  async function settle(transaction, control, amount = transaction.amount) {
    const currency = data.book.settings.currency;
    const stored = data.book.transactions.some(item => item.id === transaction.id);
    const name = transactionName(transaction);

    if (control) control.disabled = true;

    try {
      const book = await actions.settleTransaction({
        id: transaction.id, expectedVersion: transaction.version, currency, amount, date: localToday()
      });

      const posted = book.transactions.find(item => item.id === transaction.id);

      notify(transaction.kind === 'expense' ? `${name} marked paid.` : `${name} marked received.`, {
        actions: [
          { label: 'Undo', run: () => undoSettle(posted, transaction, stored) },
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
    const current = data.book?.transactions.find(item => item.id === posted.id);

    if (current?.status === 'posted') editTransaction(current, { focusAmount: true });
    else notify('This payment is no longer recorded.', { error: true });
  }

  function skip(transaction) {
    show('Skip this occurrence?', [
      node('p', { text: `Skip ${transactionName(transaction)} on this date. Only this occurrence will be skipped.` })
    ], async () => {
      await actions.skipTransaction({ id: transaction.id, expectedVersion: transaction.version });

      return 'Occurrence skipped.';
    }, { mode: 'confirm', action: 'Skip occurrence', destructive: true });
  }

  function editSchedule(schedule) {
    const currency = data.book.settings.currency;

    prepare(schedule, { kind: schedule.kind, anchor: schedule.anchor, frequency: repeatChoice(schedule) });
    const timing = node('div', { className: 'timing-grid' }, dateField('anchor'), field('Repeat', selection('repeat', repeatChoices, repeatChoice(schedule), { 'data-bind': 'repeat' })));
    const content = detailFields(schedule, amountField(currency, schedule.amount), timing, true);

    content.splice(3, 0, customField(schedule), endField(schedule.endsOn ?? ''), autopayField(Boolean(schedule.autopay)));

    content.push(node('label', { className: 'check-field' },
      node('input', { type: 'checkbox', name: 'paused', checked: schedule.paused }),
      node('span', { text: 'Paused' }),
      node('small', { className: 'muted', text: 'No new dates until you turn this off. Recorded payments stay.' })));

    content.push(node('p', {
      className: 'muted', text: 'Changes apply from today. Earlier dates and edited occurrences keep their details.'
    }));

    show('Edit schedule', content, async values => {
      await actions.changeSchedule({
        ...details(values, currency), id: schedule.id, expectedVersion: schedule.version,
        anchor: values.get('anchor'), ...repeatDetails(values),
        endsOn: values.get('endsOn') || null, paused: values.has('paused'), autopay: values.has('autopay')
      });

      return 'Schedule saved.';
    }, {
      mode: 'schedule',
      removal: {
        label: 'Delete',
        run: () => confirmDelete('Delete schedule?',
          `Delete the ${transactionName(schedule)} schedule? Unpaid occurrences are removed. Recorded payments stay in Activity. This cannot be undone.`,
          'Schedule deleted.', () => actions.deleteSchedule({ id: schedule.id, expectedVersion: schedule.version }))
      }
    });
  }

  /** The same Add sheet, filled in as monthly income. */
  const addIncome = () => editTransaction(null, { income: true });

  return { editTransaction, addIncome, settle, skip, editSchedule };
}
