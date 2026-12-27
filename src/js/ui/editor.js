import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { ariaAttr, classToggle, on, stringAttr } from 'lume-js/handlers';
import { daysBetween, localToday } from '../domain/dates.js';
import { evaluateAmount, formatMoney, isAmountMath, moneyInput } from '../domain/money.js';
import { matchTagSpelling, MAX_TAGS, repeatUnits, tagKey } from '../domain/records.js';
import { recordChanges } from '../domain/history.js';
import { contextualTags, descriptionSuggestions, descriptionTags, suggestedTags } from '../domain/suggestions.js';
import { actions, data } from '../state/store.js';
import { dateLabel, historyEntries } from '../state/view-state.js';
import { bankAmount, button, closeOnBackdrop, field, icon, node, repeatDetail, segmentedChoice, selection, showSheet, transactionName } from './components.js';

const handlers = [
  stringAttr('min'), stringAttr('placeholder'), stringAttr('aria-activedescendant'), ariaAttr('busy'), classToggle('destructive'), classToggle('icon-only'), classToggle('error'),
  on('click', 'keydown', 'input', 'focus', 'blur')
];

/**
 * What the open sheet shows. One sheet adds and edits everything. `context` says what it holds: `new` (Add), `single`
 * (a one-time transaction), `date` (a date of a schedule, unpaid or paid) or `schedule` (a schedule with no date to
 * open). `mode` is form or confirm. The effect in createEditor derives labels and visibility from them and from the
 * type, repeat, date, scope and tags the user picks.
 */
const sheet = state({
  context: 'new', mode: 'form', recorded: false, title: '', saveLabel: 'Save', destructive: false, removeLabel: '', noRemove: true,
  removeIconOnly: false, error: '', noError: true, busy: false, kind: 'expense', repeat: '', anchor: '', endMin: '0001-01-01',
  descriptionHint: 'e.g. Weekly shop', dateLabel: 'Date', optionsHidden: true, everyHidden: true, repeatLocked: false, today: '', firstHidden: true,
  firstLabel: 'Already paid on the first date', autopayLabel: 'Paid automatically',
  known: [], tags: [], tagText: '', tagsJson: '[]', suggestions: [], noSuggestions: true,
  description: '', descriptionFocused: false, descriptionDismissed: false, descriptionActive: -1, descriptionOptions: [],
  descriptionOpen: false, descriptionClosed: true, descriptionActiveId: '',
  // On a date of a schedule: whether the sheet changes this date only or the schedule too, and what that means.
  oneDate: true, scopeNote: '', running: false,
  // The amount can be worked out in its box: what a sum like "142.00 − 35.00" comes to shows under it as it is typed.
  amountResult: '', noAmountResult: true, amountResultError: false
});

/**
 * Focus the amount only when it has to be typed, so opening a record does not raise the keyboard. Under the box, + − × ÷
 * keys work out a new amount in place, like a calculator: tap − after the amount there and type what to take away. What
 * the sum comes to shows beside the keys, and = puts it in the box. Saving saves the result.
 */
function amountField(currency, value, autofocus = value == null) {
  const input = bankAmount(node('input', {
    name: 'amount', className: 'amount-input', placeholder: moneyInput(0, currency),
    maxlength: 64, required: true, autofocus, value: value == null ? '' : moneyInput(value, currency)
  }), () => currency, { math: true });
  const key = (symbol, label) => {
    const element = node('button', { type: 'button', className: 'button secondary amount-key', text: symbol, 'aria-label': label, 'data-onclick': 'amountKey' });

    element.dataset.key = symbol;
    // Keep the keyboard up: the key works on the box without taking its focus.
    for (const type of ['pointerdown', 'mousedown']) element.addEventListener(type, event => event.preventDefault());

    return element;
  };
  const keys = [key('+', 'Add'), key('−', 'Take away'), key('×', 'Multiply by'), key('÷', 'Divide by'), key('=', 'Put the result in the amount')];

  return node('div', { className: 'amount-group', 'data-oninput': 'amountInput' },
    field(`Amount (${currency})`, input),
    node('div', { className: 'amount-tools' },
      node('div', { className: 'amount-keys', role: 'group', 'aria-label': 'Work out the amount' }, ...keys),
      node('output', { className: 'amount-result', 'aria-live': 'polite', 'data-hidden': 'noAmountResult', 'data-class-error': 'amountResultError', 'data-bind': 'amountResult' })));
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
  const hiddenKey = 'everyHidden';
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
function repeatDetails(values) {
  const choice = values.get('repeat');

  if (choice === 'custom') return { frequency: values.get('unit'), every: Number(values.get('every')) };

  return presets[choice] ?? { frequency: choice };
}

function endField(value = '') {
  return node('label', { className: 'field', 'data-hidden': 'optionsHidden' }, node('span', { text: 'Repeat through (optional)' }),
    node('input', { name: 'endsOn', type: 'date', value, 'data-min': 'endMin', 'data-disabled': 'optionsHidden' }));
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
  return node('label', { className: 'check-field', 'data-hidden': 'optionsHidden' },
    node('input', { type: 'checkbox', name: 'autopay', checked, 'data-disabled': 'optionsHidden' }),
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

/** A schedule can stop making dates and start again later; on a date, it stops from that date. */
function pausedField(checked = false) {
  return node('label', { className: 'check-field', 'data-hidden': 'optionsHidden' },
    node('input', { type: 'checkbox', name: 'paused', checked, 'data-disabled': 'optionsHidden' }),
    node('span', { text: 'Paused' }),
    node('small', { className: 'muted', text: 'No new dates until you turn this off. Recorded payments stay.' }));
}

/** The type: a choice only when adding, since a recorded or repeating type cannot change. */
function typeField(changeKind) {
  return changeKind
    ? segmentedChoice('kind', 'Transaction type', [['expense', 'Expense'], ['income', 'Income']], sheet.kind, { bind: 'kind' })
    : node('input', { type: 'hidden', name: 'kind', value: sheet.kind });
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

/**
 * A record's history at the foot of its sheet, newest first, each change in the same shape: when, then a card with a
 * row for each field it touched, the old value struck through beside the new one. A date of a schedule lists its
 * schedule's changes too.
 * @param {{id: string, seriesId?: string|null}|null} record
 */
function historyField(record) {
  if (!record) return [];

  const entries = historyEntries(recordChanges(data.book, record), data.book.settings.currency, localToday());
  const items = entries.map(entry => {
    const when = node('p', { className: 'history-when', text: entry.when });
    const fields = entry.fields.map(({ label, before, after }) => {
      const value = before === null ? [node('span', { className: 'history-new', text: after })]
        : [node('s', { className: 'history-old', text: before }), node('span', { className: 'history-arrow', 'aria-hidden': 'true', text: '→' }), node('span', { className: 'visually-hidden', text: ' changed to ' }), node('span', { className: 'history-new', text: after })];

      return node('div', {}, node('dt', { text: label }), node('dd', {}, ...value));
    });

    return node('li', { className: `history-entry ${entry.tone}` }, when, ...fields.length ? [node('dl', { className: 'history-fields' }, ...fields)] : []);
  });
  const body = items.length ? node('ol', { className: 'history-list' }, ...items)
    : node('p', { className: 'muted history-empty', text: 'No edits yet. Changes you make from now on show here.' });

  return [node('section', { className: 'history-field', 'aria-labelledby': 'history-title' },
    node('h3', { id: 'history-title', className: 'history-title' }, icon('history'), node('span', { text: 'History' })), body)];
}

/** Fill the description from the list and close it. */
function chooseDescription(label) {
  Object.assign(sheet, { description: label, descriptionDismissed: true, descriptionActive: -1 });
}

function details(values, currency) {
  return {
    currency,
    amount: evaluateAmount(values.get('amount'), currency),
    kind: values.get('kind'),
    description: values.get('description'),
    tags: JSON.parse(values.get('tags') || '[]')
  };
}

/** Each suggestion, with the tags this description carried before moved to the front and marked. A repeating record ranks the tags schedules use first. */
function tagChoices(book, chosen, kind, description, repeating) {
  const matched = descriptionTags(book, description, kind);
  const marked = new Set(matched.map(tagKey));
  const related = new Set(contextualTags(book, { chosen, kind, repeating }).map(tagKey));

  return [
    ...matched.map(tag => ({ tag, matched: true, reason: 'used before with this description' })),
    ...suggestedTags(book, { chosen, kind, repeating }).filter(tag => !marked.has(tagKey(tag))).map(tag => ({ tag, matched: related.has(tagKey(tag)), reason: chosen.length ? 'used with selected tags' : repeating ? 'used on repeating records' : 'usually used with this type' }))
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
  const { context, mode, recorded, kind, repeat: frequency, anchor, tags, tagText, known, today, description, oneDate, running } = sheet;
  const { descriptionFocused, descriptionDismissed, descriptionActive } = sheet;
  // The schedule's options show when the sheet changes a schedule: always for one, from a date under This and later
  // dates, and when a new or one-time transaction picks a repeat.
  const showOptions = context === 'schedule' || (context === 'date' ? !oneDate : Boolean(frequency));
  const repeating = context === 'schedule' || context === 'date' || Boolean(frequency);
  const typed = tagKey(tagText.trim().replace(/^#+/, ''));
  const chosen = new Set(tags.map(tagKey));
  // Re-ranked as tags and the description change, so the next suggestion is the tag that usually goes with them.
  const choices = data.book ? tagChoices(data.book, tags, kind, description, repeating) : known.map(tag => ({ tag, matched: false }));
  const offered = choices.filter(({ tag }) => !chosen.has(tagKey(tag)) && tagKey(tag).includes(typed)).slice(0, 4);
  const options = data.book && mode !== 'confirm' ? descriptionSuggestions(data.book, description, kind, 3) : [];
  const open = descriptionFocused && !descriptionDismissed && options.length > 0;
  const what = recorded ? 'payment' : 'date';

  sheet.descriptionHint = kind === 'income' ? 'e.g. December salary' : 'e.g. Weekly shop';
  sheet.optionsHidden = !showOptions;
  sheet.everyHidden = !showOptions || frequency !== 'custom';
  sheet.repeatLocked = context === 'date' && oneDate;
  sheet.scopeNote = oneDate ? `Only this ${what} changes.`
    : running && !recorded ? 'This date and every later one change. A new date moves them all.'
      : `This ${what} changes, and the schedule changes from today.`;
  sheet.endMin = anchor || '0001-01-01';
  sheet.firstHidden = !(context !== 'date' && context !== 'schedule' && frequency && anchor && anchor <= today);
  sheet.firstLabel = kind === 'income' ? 'Already received on the first date' : 'Already paid on the first date';
  sheet.autopayLabel = kind === 'income' ? 'Received automatically' : 'Paid automatically';
  sheet.dateLabel = recorded ? (kind === 'expense' ? 'Paid on' : 'Received on')
    : context === 'schedule' || (context !== 'date' && frequency) ? 'First date' : 'Date';
  sheet.suggestions = offered.map(({ tag, matched, reason }) => ({ key: tagKey(tag), label: tag, matched, reason, full: tags.length >= MAX_TAGS }));
  sheet.descriptionOptions = options.map((label, index) => ({ key: label, label, id: `description-option-${index}`, active: index === descriptionActive }));
  sheet.descriptionOpen = open;
  sheet.descriptionClosed = !open;
  sheet.descriptionActiveId = open && descriptionActive >= 0 && descriptionActive < options.length ? `description-option-${descriptionActive}` : '';
  sheet.noSuggestions = !offered.length;
  sheet.tagsJson = JSON.stringify([...tags, ...tagText.split(',')]);

  if (mode !== 'confirm') sheet.saveLabel = 'Save';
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
    amountInput: () => showAmountResult(),
    amountKey(event) {
      const input = form.elements.namedItem('amount');
      const symbol = event.currentTarget.dataset.key;
      const text = input.value.trim();

      if (symbol === '=') {
        if (isAmountMath(text)) {
          try {
            input.value = moneyInput(evaluateAmount(text, data.book.settings.currency), data.book.settings.currency);
          } catch { /* The result line already says what is wrong. */ }
        }
      } else if (text) {
        // A second operator in a row replaces the first.
        input.value = `${text.replace(/\s*[+−×÷]$/, '')} ${symbol}`;
      }

      input.setCustomValidity('');
      showAmountResult();
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    },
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

  /** Say what a sum in the amount box comes to, or what keeps it from coming to an amount; a plain amount needs no line. */
  function showAmountResult() {
    const text = form.elements.namedItem('amount')?.value ?? '';

    if (!isAmountMath(text)) {
      Object.assign(sheet, { amountResult: '', noAmountResult: true, amountResultError: false });

      return;
    }

    try {
      const currency = data.book.settings.currency;

      Object.assign(sheet, { amountResult: `= ${formatMoney(evaluateAmount(text, currency), currency)}`, noAmountResult: false, amountResultError: false });
    } catch (failure) {
      Object.assign(sheet, { amountResult: failure.message, noAmountResult: false, amountResultError: true });
    }
  }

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
            const keyboard = remove.matches(':focus-visible');

            sheet.tags = sheet.tags.filter(item => tagKey(item) !== tagKey(element.tag));

            if (keyboard) fields.querySelector('.tag-input').focus({ preventScroll: true });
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

          element.addEventListener('click', event => {
            const input = fields.querySelector('.tag-input');
            const keyboard = element.matches(':focus-visible') && event.pointerType !== 'touch';

            if (!commitTags([element.option.label])) return;

            sheet.tagText = '';

            // A tap is enough to add a tag: don't raise the keyboard again just because a chip was selected.
            if (keyboard) input.focus({ preventScroll: true });
            else if (document.activeElement === input) input.blur();
          });
        },
        update(option, element) {
          element.option = option;
          element.textContent = `#${option.label}`;
          element.disabled = option.full;
          // Historically related suggestions stand out, and are still added only when tapped.
          element.classList.toggle('matched', option.matched);
          element.setAttribute('aria-label', option.matched ? `Add tag ${option.label}, ${option.reason}` : `Add tag ${option.label}`);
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
          element.addEventListener('click', event => {
            chooseDescription(element.option.label);

            if (event.pointerType === 'touch' || matchMedia('(hover: none)').matches) fields.querySelector('#description-input').blur();
          });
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
    const { mode = 'form', action, destructive = false, removal } = options;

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
      showSheet(dialog);
    }

    cancel.removeAttribute('autofocus');
    dialog.querySelector('.sheet-body').scrollTop = 0;
  }

  /** Reset the sheet's inputs for a record; schedules and new transactions carry the type, repeat and tags. */
  function prepare(record, { kind, recorded = false, anchor, frequency = '' }) {
    Object.assign(sheet, {
      amountResult: '', noAmountResult: true, amountResultError: false,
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
      queueMicrotask(() => { const body = dialog.querySelector('.sheet-body'); body.scrollTop = body.scrollHeight; });
    } finally {
      sheet.busy = false;
    }
  });

  /**
   * The one sheet that adds and edits everything, wherever it is opened. Every case shows the same fields in the same
   * order and leaves out what does not apply: [date card, amount, type, date and repeat, scope, the schedule's options,
   * description, tags, history]. A new or one-time transaction can pick a repeat, which makes it a schedule. A date of a
   * schedule, unpaid or paid, changes on its own or, under This and later dates, together with the schedule. A schedule
   * with no date to open shows its options directly.
   * @param {{transaction?: any, schedule?: any, focusAmount?: boolean, income?: boolean}} options
   */
  function openSheet({ transaction = null, schedule = null, focusAmount = false, income = false }) {
    const today = localToday();
    const currency = data.book.settings.currency;
    const series = schedule ?? (transaction?.seriesId ? data.book.schedules.find(item => item.id === transaction.seriesId) ?? null : null);
    const context = transaction ? (series ? 'date' : 'single') : (schedule ? 'schedule' : 'new');
    const record = transaction ?? schedule;
    const kind = record?.kind ?? (income ? 'income' : 'expense');
    const recorded = transaction?.status === 'posted';
    const running = series ? runningSchedule(series.id, today) : null;
    const oneTime = context === 'new' || context === 'single';
    const id = transaction?.id ?? crypto.randomUUID();
    const repeat = series ? repeatChoice(series) : (income ? 'monthly' : '');
    const anchor = context === 'schedule' ? series.anchor : ((recorded ? transaction.settledOn : transaction?.date) ?? today);

    prepare(record, { kind, recorded, anchor, frequency: repeat });
    Object.assign(sheet, { context, oneDate: context !== 'schedule', running: Boolean(running) && !recorded });

    const repeats = selection('repeat', oneTime ? [['', 'One time'], ...repeatChoices] : repeatChoices, repeat, { 'data-bind': 'repeat', 'data-disabled': 'repeatLocked' });
    const content = [
      ...series ? [dateCard(series, transaction)] : [],
      amountField(currency, record?.amount, !record || focusAmount),
      typeField(context === 'new'),
      node('div', { className: 'timing-grid' }, dateField('date', recorded ? today : undefined), field('Repeat', repeats)),
      ...context === 'date' ? [scopeField(series)] : [],
      customField(series), endField(series?.endsOn ?? ''), autopayField(Boolean(series?.autopay)),
      oneTime ? firstField(!transaction || recorded) : pausedField(Boolean(series?.paused)),
      descriptionField(), tagField(),
      ...historyField(transaction ?? schedule)
    ];

    show(record ? `Edit ${kind}` : 'Add transaction', content, async values => {
      const input = { ...details(values, currency), id, expectedVersion: transaction?.version ?? null };
      const when = values.get('date');
      const options = () => ({ ...repeatDetails(values), endsOn: values.get('endsOn') || null, autopay: values.has('autopay') });

      if (context === 'schedule') {
        await actions.changeSchedule({ ...input, id: series.id, expectedVersion: series.version, anchor: when, ...options(), paused: values.has('paused') });

        return 'Schedule saved.';
      }

      if (context === 'date' && values.get('scope') === 'later') {
        const change = { ...input, date: when, scheduleVersion: series.version, ...options(), paused: values.has('paused') };

        // An unpaid date of a running schedule moves the series from that date; otherwise the schedule changes from today.
        if (running && !recorded) await actions.changeFromOccurrence(change);
        else await actions.changeRecordAndSchedule(change);

        return values.has('paused') ? 'Schedule paused.' : 'Changes saved for this and later dates.';
      }

      if (oneTime && values.get('repeat')) {
        const repeating = { ...input, anchor: when, ...options(), recordFirst: values.get('recordFirst') === 'on' };

        if (transaction) {
          await actions.repeatTransaction({ id, expectedVersion: transaction.version }, { ...repeating, id: crypto.randomUUID(), expectedVersion: null });

          return 'Changed to a recurring schedule.';
        }

        await actions.changeSchedule(repeating);

        return 'Recurring schedule added.';
      }

      const book = await actions.saveTransaction({ ...input, date: when });

      if (transaction) return 'Changes saved.';

      const saved = book.transactions.find(item => item.id === id);

      if (saved?.status === 'pending') return input.kind === 'income' ? 'Income scheduled.' : 'Expense scheduled.';

      return input.kind === 'income' ? 'Income added.' : 'Expense added.';
    }, { removal: transaction ? transactionRemoval(transaction) : (schedule ? scheduleRemoval(schedule) : undefined) });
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
        const series = data.book.schedules.find(item => item.id === transaction.seriesId);

        if (series && form.elements.namedItem('scope')?.value === 'later') {
          confirmDelete(`Delete ${name} from ${on} on?`,
            `Delete ${name} on ${on} and every later date? Earlier dates and recorded payments stay. If nothing comes before ${on}, the schedule is deleted.`,
            'Later dates deleted.', () => actions.deleteScheduleFrom({ id: series.id, expectedVersion: series.version, from: transaction.occurrenceOn }));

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
   * The card on top of the sheet, described like its Recurring row: when the date is due and how it repeats, with Mark
   * paid for an unpaid date (early too, at the amount in the form), when it was paid for a recorded one, or how a
   * schedule opened on its own stands.
   */
  function dateCard(schedule, transaction) {
    const today = localToday();
    const income = schedule.kind === 'income';
    const stopped = schedule.paused ? ['Paused'] : schedule.endsOn && schedule.endsOn < today ? ['Ended'] : [];

    // A schedule opened on its own has no date: the card says how it stands and how a change applies.
    if (!transaction) {
      return node('section', { className: 'schedule-card', 'aria-label': 'This schedule' },
        node('p', {}, node('strong', { text: [...stopped, ...repeatDetail(schedule)].join(' · ') }),
          node('span', { className: 'muted', text: 'Changes apply from today. Earlier dates keep their details.' })));
    }

    if (transaction.status !== 'pending') {
      const when = `${income ? 'Received' : 'Paid'} ${dateLabel(transaction.settledOn, today)}`;

      return node('section', { className: 'schedule-card', 'aria-label': 'This date' },
        node('p', {}, node('strong', { text: [when, ...repeatDetail(schedule), ...stopped].join(' · ') })));
    }

    const late = daysBetween(transaction.date, today);
    const when = `${income ? 'Expected' : 'Due'} ${dateLabel(transaction.date, today)}${late > 0 ? `, ${late} ${late === 1 ? 'day' : 'days'} late` : ''}`;

    return node('section', { className: 'schedule-card', 'aria-label': 'This date' },
      node('p', {}, node('strong', { text: [when, ...repeatDetail(schedule), ...stopped].join(' · ') })),
      node('div', { className: 'card-actions' },
        button(income ? 'Mark received' : 'Mark paid', () => settleFromSheet(transaction), { className: 'primary small' })));
  }

  /** Mark the open date paid or received today at the amount typed in the sheet, which a varying bill or paycheck needs. */
  function settleFromSheet(transaction) {
    const input = form.elements.namedItem('amount');
    let amount;

    // This action is a button rather than a form submission. A rejected paste may leave the
    // previous valid amount in the field, but its custom validity must block recording it.
    if (!input.reportValidity()) return;

    try {
      amount = evaluateAmount(input.value, data.book.settings.currency);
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
   * Like a calendar series: this date only, or this date together with the schedule. Choosing the second opens the
   * repeat and the schedule's options in place.
   */
  function scopeField(series) {
    const choice = (value, label, checked = false) => node('label', { className: 'check-field' },
      node('input', { type: 'radio', name: 'scope', value, checked }), node('span', { text: label }));

    return node('fieldset', { className: 'field scope-choice', 'data-oninput': 'scopeInput' },
      node('legend', { text: 'Apply changes to' }),
      choice('one', 'This date only', true),
      choice('later', `This and later ${transactionName(series)} dates`),
      node('small', { className: 'muted', 'data-bind': 'scopeNote' }));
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

    if (current?.status === 'posted') openSheet({ transaction: current, focusAmount: true });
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

  /** A whole schedule goes from its own sheet; recorded payments stay. */
  function scheduleRemoval(schedule) {
    return {
      label: 'Delete',
      run: () => confirmDelete('Delete schedule?',
        `Delete the ${transactionName(schedule)} schedule? Unpaid occurrences are removed. Recorded payments stay in Activity. This cannot be undone.`,
        'Schedule deleted.', () => actions.deleteSchedule({ id: schedule.id, expectedVersion: schedule.version }))
    };
  }

  /** The same Add sheet, filled in as monthly income. */
  const addIncome = () => openSheet({ income: true });
  const editTransaction = (transaction = null, options = {}) => openSheet({ ...options, transaction });
  const editSchedule = schedule => openSheet({ schedule });

  return { editTransaction, addIncome, settle, skip, editSchedule };
}
