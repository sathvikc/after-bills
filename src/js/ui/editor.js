import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { ariaAttr, classToggle, on, stringAttr } from 'lume-js/handlers';
import { daysBetween, localToday } from '../domain/dates.js';
import { formatMoney, moneyInput, parseMoney } from '../domain/money.js';
import { matchTagSpelling, MAX_TAGS, repeatUnits, starterTags, tagKey } from '../domain/records.js';
import { descriptionSuggestions, descriptionTags, rankTags } from '../domain/suggestions.js';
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
  descriptionOpen: false, descriptionClosed: true, descriptionActiveId: ''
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
function customField(schedule) {
  const custom = schedule && repeatUnits[schedule.frequency] && repeatChoice(schedule) === 'custom';
  const unit = custom ? schedule.frequency : 'days';

  return node('div', { className: 'field', role: 'group', 'aria-labelledby': 'custom-repeat-label', 'data-hidden': 'everyHidden' },
    node('span', { id: 'custom-repeat-label', text: 'Repeat every' }),
    node('div', { className: 'timing-grid' },
      node('input', {
        name: 'every', type: 'number', inputmode: 'numeric', min: 1, step: 1, required: true, value: custom ? schedule.every : 15,
        'aria-label': 'How many', 'data-disabled': 'everyHidden'
      }),
      selection('unit', [['days', 'days'], ['weeks', 'weeks'], ['months', 'months']], unit, { 'aria-label': 'Unit', 'data-disabled': 'everyHidden' })));
}

/** The repeat a form asks for, as the schedule stores it. */
function repeatDetails(values) {
  const choice = values.get('repeat');

  if (choice === 'custom') return { frequency: values.get('unit'), every: Number(values.get('every')) };

  return presets[choice] ?? { frequency: choice };
}

function endField(value = '') {
  return node('label', { className: 'field', 'data-hidden': 'endHidden' }, node('span', { text: 'Repeat through (optional)' }),
    node('input', { name: 'endsOn', type: 'date', value, 'data-min': 'endMin', 'data-disabled': 'endHidden' }));
}

/** A new schedule starting on or before today can record that first date as done, so it shows in Activity. */
function firstField(checked = true) {
  return node('label', { className: 'check-field', 'data-hidden': 'firstHidden' },
    node('input', { type: 'checkbox', name: 'recordFirst', checked, 'data-disabled': 'firstHidden' }),
    node('span', { 'data-bind': 'firstLabel' }),
    node('small', { className: 'muted', text: 'Records it in Activity now. Later dates stay in Upcoming.' }));
}

/** Shown whenever the sheet repeats, so adding a schedule and editing it offer the same choices. */
function autopayField(checked = false) {
  return node('label', { className: 'check-field', 'data-hidden': 'endHidden' },
    node('input', { type: 'checkbox', name: 'autopay', checked }),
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

/**
 * Tags to suggest, best next pick first: those usually recorded with the chosen ones, then the most used for this
 * type, then starter tags not yet used.
 */
function suggestedTags(book, chosen, kind) {
  const used = rankTags(book, { chosen, kind });
  const keys = new Set(used.map(tagKey));

  return [...used, ...starterTags.filter(tag => !keys.has(tagKey(tag)))];
}

/** Each suggestion, with the tags this description carried before moved to the front and marked. */
function tagChoices(book, chosen, kind, description) {
  const matched = descriptionTags(book, description, kind);
  const marked = new Set(matched.map(tagKey));

  return [
    ...matched.map(tag => ({ tag, matched: true })),
    ...suggestedTags(book, chosen, kind).filter(tag => !marked.has(tagKey(tag))).map(tag => ({ tag, matched: false }))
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
  const choices = data.book ? tagChoices(data.book, tags, kind, description) : known.map(tag => ({ tag, matched: false }));
  const offered = choices.filter(({ tag }) => !chosen.has(tagKey(tag)) && tagKey(tag).includes(typed)).slice(0, 8);
  const options = data.book && mode !== 'confirm' ? descriptionSuggestions(data.book, description, kind) : [];
  const open = descriptionFocused && !descriptionDismissed && options.length > 0;

  sheet.descriptionHint = kind === 'income' ? 'e.g. December salary' : 'e.g. Weekly shop';
  sheet.endHidden = !repeating;
  sheet.everyHidden = frequency !== 'custom';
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

  if (mode !== 'confirm') sheet.saveLabel = repeating ? 'Save schedule' : 'Save transaction';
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
  let submit, onRemove, opened;

  document.querySelector('#close-editor').append(icon('close'));
  document.querySelector('#remove-icon').append(icon('trash'));

  Object.assign(sheet, {
    closeSheet: () => dialog.close(),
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
  function show(label, content, onSubmit, { mode = 'transaction', action, destructive = false, removal } = {}) {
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
      recorded, kind, repeat: frequency, anchor, today: localToday(), known: suggestedTags(data.book, [], kind), tags: [...(record?.tags ?? [])], tagText: '',
      description: record?.description ?? '', descriptionFocused: false, descriptionDismissed: false, descriptionActive: -1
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

  /**
   * Open a transaction. An unpaid date of a schedule opens the schedule's own sheet, the same one Recurring opens,
   * with that date's actions on top; `thisDate` opens the date by itself to change only it.
   */
  function editTransaction(transaction = null, { focusAmount = false, income = false, thisDate = false } = {}) {
    const series = transaction?.seriesId && data.book.schedules.find(item => item.id === transaction.seriesId);

    if (series && transaction.status === 'pending' && !thisDate) return editSchedule(series, transaction);

    const today = localToday();
    const currency = data.book.settings.currency;
    const id = transaction?.id ?? crypto.randomUUID();
    const kind = transaction?.kind ?? (income ? 'income' : 'expense');
    const recorded = transaction?.status === 'posted';

    prepare(transaction, { kind, recorded, anchor: (recorded ? transaction?.settledOn : transaction?.date) ?? today, frequency: income ? 'monthly' : '' });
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
    if (running) content.splice(3, 0, scopeField(running));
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
        await actions.changeFromOccurrence({ ...input, date: when, scheduleVersion: running.version });

        return 'Changes saved for this and later dates.';
      }

      const book = await actions.saveTransaction({ ...input, date: when });

      if (transaction) return 'Changes saved.';

      const saved = book.transactions.find(item => item.id === id);

      if (saved?.status === 'pending') return input.kind === 'income' ? 'Income scheduled.' : 'Expense scheduled.';

      return input.kind === 'income' ? 'Income added.' : 'Expense added.';
    }, { removal: transaction ? transactionRemoval(transaction) : undefined });
  }

  /** A one-time transaction can be deleted. A recurring occurrence can only be skipped while it is unpaid. */
  function transactionRemoval(transaction) {
    if (transaction.seriesId) {
      return transaction.status === 'pending' ? { label: 'Skip date', run: () => skip(transaction) } : undefined;
    }

    const kind = transaction.kind === 'income' ? 'Income' : 'Expense';

    return {
      label: 'Delete',
      run: () => confirmDelete(`Delete ${kind.toLowerCase()}?`, `Delete ${transactionName(transaction)}? This cannot be undone.`,
        `${kind} deleted.`, () => actions.deleteTransaction({ id: transaction.id, expectedVersion: transaction.version }))
    };
  }

  /** The schedule an occurrence belongs to, while it is neither paused nor ended. */
  function runningSchedule(id, today) {
    const schedule = data.book.schedules.find(item => item.id === id);

    return schedule && !schedule.paused && !(schedule.endsOn && schedule.endsOn < today) ? schedule : null;
  }

  /**
   * The schedule behind one of its dates, described like its Recurring row, with a way to its sheet. A recorded
   * payment keeps what was actually paid; an unpaid date opened by itself changes that date, or with the scope choice
   * every later date too.
   */
  function scheduleCard(schedule, transaction, scoped) {
    const scope = transaction.status !== 'pending' ? 'This is the payment recorded on this date.'
      : scoped ? 'Choose below whether changes apply to this date only or to later dates too.' : 'Changes here apply to this date only.';

    return node('section', { className: 'schedule-card' },
      node('p', {}, node('strong', { text: repeatDetail(schedule).join(' · ') }), node('span', { className: 'muted', text: scope })),
      button('Edit schedule', () => editSchedule(schedule), { className: 'secondary small' }));
  }

  /** The date a schedule's sheet was opened from: when it is due, and paying, skipping or changing only it. */
  function occurrenceCard(occurrence) {
    const currency = data.book.settings.currency;
    const today = localToday();
    const late = daysBetween(occurrence.date, today);
    const income = occurrence.kind === 'income';
    const when = `${income ? 'Expected' : 'Due'} ${dateLabel(occurrence.date, today)}${late > 0 ? `, ${late} ${late === 1 ? 'day' : 'days'} late` : ''}`;

    return node('section', { className: 'schedule-card', 'aria-label': 'This date' },
      node('p', {}, node('strong', { text: `${when} · ${formatMoney(occurrence.amount, currency)}` })),
      node('div', { className: 'card-actions' },
        button(income ? 'Mark received' : 'Mark paid', () => {
          dialog.close();
          void settle(occurrence);
        }, { className: 'primary small' }),
        button('Skip this date', () => skip(occurrence), { className: 'secondary small' }),
        button('Change this date', () => editTransaction(occurrence, { thisDate: true }), { className: 'ghost small' })));
  }

  /**
   * Like a calendar series: this date only, or this date and every later one. A new date moves this date only;
   * the amount, description and tags carry on in the schedule.
   */
  function scopeField(series) {
    const choice = (value, label, checked = false) => node('label', { className: 'check-field' },
      node('input', { type: 'radio', name: 'scope', value, checked }), node('span', { text: label }));

    return node('fieldset', { className: 'field scope-choice' },
      node('legend', { text: 'Apply changes to' }),
      choice('one', 'This date only', true),
      choice('later', `This and later ${transactionName(series)} dates`));
  }

  /** One tap records the expected amount today. The toast offers Undo and a way to correct the amount. */
  async function settle(transaction, control) {
    const currency = data.book.settings.currency;
    const stored = data.book.transactions.some(item => item.id === transaction.id);
    const name = transactionName(transaction);

    if (control) control.disabled = true;

    try {
      const book = await actions.settleTransaction({
        id: transaction.id, expectedVersion: transaction.version, currency, amount: transaction.amount, date: localToday()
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

  function editSchedule(schedule, occurrence = null) {
    const currency = data.book.settings.currency;

    prepare(schedule, { kind: schedule.kind, anchor: schedule.anchor, frequency: repeatChoice(schedule) });
    const timing = node('div', { className: 'timing-grid' }, dateField('anchor'), field('Repeat', selection('repeat', repeatChoices, repeatChoice(schedule), { 'data-bind': 'repeat' })));
    const content = detailFields(schedule, amountField(currency, schedule.amount), timing, true);

    content.splice(3, 0, customField(schedule), endField(schedule.endsOn ?? ''), autopayField(Boolean(schedule.autopay)));

    if (occurrence) content.unshift(occurrenceCard(occurrence));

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
