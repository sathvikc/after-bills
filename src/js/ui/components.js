import { backupFileName } from '../domain/backup.js';
import { daysBetween } from '../domain/dates.js';
import { formatMoney, isAmountMath, pastedMoney, typedAmountMath, typedMoney } from '../domain/money.js';
import { remotes } from '../state/remotes.js';
import { actions, data, ui } from '../state/store.js';
import { frequencyLabel, tagKey } from '../domain/records.js';
import { changeTime, dateLabel, describeChange, fieldsLine, lateLabel, tagDetail, transactionName } from '../state/view-state.js';

export { dateLabel, transactionName, tagDetail };

/**
 * Create an element. Text is assigned as text, never parsed as HTML.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {{className?: string, text?: string, [attribute: string]: any}} [props]
 * @param {...(Node|string|null|undefined)} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function node(tag, { className, text, ...attributes } = {}, ...children) {
  const element = document.createElement(tag);

  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;

  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false && value != null) element.setAttribute(name, value === true ? '' : value);
  }

  element.append(...children.filter(child => child != null));

  return element;
}

const paths = {
  upcoming: 'M8 2v4m8-4v4M3 9h18 M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 14h2m4 0h2m-8 3h2',
  recurring: 'm17 2 4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3',
  home: 'm3 10 9-7 9 7v10h-6v-6H9v6H3z',
  transactions: 'M6 3h14v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z M7 3v18m4-13h5m-5 4h5',
  settings: 'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10 M9 4v4m9 2v4m-8 2v4',
  wallet: 'M4 6V5a2 2 0 0 1 2-2h11 M4 6h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1z M21 10h-6a3 3 0 0 0 0 6h6m-5-3h.01',
  reserve: 'M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8m-8 4h8',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  income: 'M17 7 7 17m0-7v7h7',
  expense: 'M7 17 17 7m-7 0h7v7',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M15.5 15.5 21 21m-4-10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
  activity: 'M4 4v16h16M7 14l4-4 3 3 5-6',
  bars: 'M4 20h16 M7 16v-4 M12 16V6 M17 16V9',
  chevron: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  grip: 'M8 5h1.5M14.5 5H16M8 12h1.5M14.5 12H16M8 19h1.5M14.5 19H16',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  tag: 'M3 12V4h8l10 10-8 8z M7.5 7.5h.01',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
  charts: 'M12 3a9 9 0 1 0 9 9h-9z M15 2.6a9 9 0 0 1 6.4 6.4H15z',
  system: 'M3 4h18v13H3z m9 13v4m-4 0h8',
  light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  dark: 'M20.9 13.5A9 9 0 0 1 10.5 3.1a9 9 0 1 0 10.4 10.4z',
  check: 'm5 12 4 4L19 6',
  history: 'M3 12a9 9 0 1 0 2.6-6.4L3 8 M3 3v5h5 M12 7v5l3 2',
  warning: 'M12 8v5m0 3h.01M12 3l10 18H2z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v6 M12 7.5h.01',
  archive: 'M4 8V4h16v4z M5 8v12h14V8 M10 12h4',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4 M12 15v2',
  filter: 'M4 6h16M7 12h10m-7 6h4',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6m4-6v6',
  housing: 'm3 10 9-7 9 7v10h-6v-6H9v6H3z',
  utilities: 'M13 2 4 14h7l-1 8 9-12h-7z',
  groceries: 'M3 4h2l2.4 11h10.2L20 8H6.2 M9 20h.01M17 20h.01',
  transport: 'M4 16v-4l2-5h12l2 5v4z M4 16v3m16-3v3 M7.5 12.5h.01M16.5 12.5h.01',
  health: 'M12 20s-7-4.4-9-9a4.5 4.5 0 0 1 9-3 4.5 4.5 0 0 1 9 3c-2 4.6-9 9-9 9z',
  dining: 'M7 3v8m-3-8v5a3 3 0 0 0 6 0V3 M7 11v10 M17 3c-2 2-2 6 0 8v10',
  shopping: 'M5 8h14l-1 13H6z M9 8V6a3 3 0 0 1 6 0v2',
  loan: 'M3 6h18v12H3z M3 10h18 M7 15h4',
  subscriptions: 'm17 2 4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3',
  tag: 'M3 12V4h8l10 10-8 8z M7.5 7.5h.01',
  savings: 'M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 7v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7 M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5',
  investments: 'M3 17l6-6 4 4 8-8 M15 7h6v6 M3 21h18'
};

/**
 * Make a field take amounts like a banking app: digits fill from the right and the decimal point
 * places itself. Attach it before the field is bound, so bindings read the formatted text. With `math`, the field also
 * takes a sum like "142.00 − 35.00": each amount after + or − fills bank-style, and a count after × or ÷ stays as typed.
 * @param {HTMLInputElement} input
 * @param {() => string} currency
 * @param {{signed?: boolean, math?: boolean}} [options]
 * @returns {HTMLInputElement}
 */
export function bankAmount(input, currency, options) {
  input.inputMode = 'numeric';
  let formattedPaste = false;
  let beforePaste;
  let lastValue = input.value;

  const reject = failure => {
    input.setCustomValidity(failure.message);
    input.reportValidity();
  };

  input.addEventListener('focus', () => { lastValue = input.value; });
  input.addEventListener('beforeinput', event => {
    beforePaste = event.inputType === 'insertFromPaste'
      ? { value: input.value, start: input.selectionStart, end: input.selectionEnd, text: event.data ?? (event.dataTransfer?.getData('text/plain') || undefined) }
      : undefined;
  });
  input.addEventListener('input', event => {
    input.setCustomValidity('');
    if (formattedPaste) return;

    const previous = beforePaste?.value ?? lastValue;
    const selection = beforePaste;
    beforePaste = undefined;

    try {
      if (event.inputType === 'insertFromPaste') {
        let text = event.data ?? selection?.text;

        // Some platforms report a paste only on the native input event. Recover the inserted text
        // from beforeinput's selection when available; never interpret a combined old/new field.
        if (text == null && selection && selection.start != null && selection.end != null) {
          const prefix = selection.value.slice(0, selection.start);
          const suffix = selection.value.slice(selection.end);

          if (input.value.startsWith(prefix) && input.value.endsWith(suffix) && input.value.length >= prefix.length + suffix.length) {
            text = input.value.slice(prefix.length, input.value.length - suffix.length);
          }
        }

        if (text == null && !previous) text = input.value;
        if (text == null) throw new Error('Clear the amount and paste again.');

        input.value = pastedMoney(text, currency(), options);
      } else if (options?.math && isAmountMath(input.value)) {
        input.value = typedAmountMath(input.value, currency());
      } else {
        input.value = typedMoney(input.value, currency(), options);
      }
      lastValue = input.value;
    } catch (failure) {
      if (event.inputType === 'insertFromPaste') {
        input.value = previous;
        lastValue = previous;
        if (selection?.start != null && selection.end != null) input.setSelectionRange(selection.start, selection.end);
      }
      reject(failure);
    }
  });
  input.addEventListener('paste', event => {
    if (!event.clipboardData) return;

    event.preventDefault();
    beforePaste = undefined;
    lastValue = input.value;

    try {
      input.value = pastedMoney(event.clipboardData.getData('text/plain'), currency(), options);
      lastValue = input.value;
      formattedPaste = true;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    } catch (failure) {
      reject(failure);
    } finally {
      formattedPaste = false;
    }
  });

  return input;
}

/**
 * A decorative inline SVG icon, hidden from assistive technology.
 * @param {string} name A key of the icon path table.
 * @returns {SVGSVGElement}
 */
export function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');

  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(namespace, 'path');

  path.setAttribute('d', paths[name]);
  svg.append(path);

  return svg;
}

/**
 * @param {string} text
 * @param {(event: MouseEvent) => void} handler
 * @param {{className?: string, disabled?: boolean}} [options]
 * @returns {HTMLButtonElement}
 */
export function button(text, handler, { className = 'secondary', disabled = false } = {}) {
  const element = node('button', { type: 'button', className: `button ${className}`, text, disabled });

  if (handler) element.addEventListener('click', handler);

  return element;
}

/**
 * @param {string} symbol
 * @param {string} title
 * @param {string} detail
 * @returns {HTMLElement}
 */
export function emptyState(symbol, title, detail) {
  return node('div', { className: 'empty-state' },
    node('span', { className: 'tile empty-icon' }, icon(symbol)),
    node('strong', { text: title }), node('p', { text: detail }));
}

/**
 * A titled section with an optional header action.
 * @param {string} title
 * @param {Node} body
 * @param {{action?: Node, className?: string, symbol?: string, attributes?: Record<string, string>}} [options]
 * @returns {HTMLElement}
 */
export function panel(title, body, { action, className = '', symbol, attributes = {} } = {}) {
  return node('section', { className: `panel ${className}`, ...attributes },
    node('div', { className: 'panel-header' },
      node('h2', {}, symbol ? icon(symbol) : null, title), action), body);
}

/**
 * A radio group styled as a segmented control. With `bind`, each radio carries `data-bind` so
 * bindDom keeps the checked radio and the store key in sync.
 * @param {string} name
 * @param {string} label Accessible group name.
 * @param {string[][]} choices `[value, text, symbol?]` tuples.
 * @param {string} selected
 * @param {{bind?: string}} [options]
 * @returns {HTMLFieldSetElement}
 */
export function segmentedChoice(name, label, choices, selected, { bind } = {}) {
  const options = choices.map(([value, text, symbol]) => {
    const input = node('input', { type: 'radio', name, value, checked: value === selected, 'data-bind': bind });
    const caption = node('span', {}, symbol ? icon(symbol) : null, text);

    return node('label', {}, input, caption);
  });

  return node('fieldset', { className: 'type-field' },
    node('legend', { className: 'visually-hidden', text: label }),
    node('div', { className: 'segmented' }, ...options));
}

let sheetScroll;
const openSheets = new Map();

/** Freeze the background before the native dialog focuses a field, and restore it after the last sheet closes. */
function lockSheetScroll() {
  if (sheetScroll) return;

  const root = document.documentElement;

  sheetScroll = { x: window.scrollX, y: window.scrollY };
  root.style.setProperty('--sheet-page-top', `${-sheetScroll.y}px`);
  root.style.setProperty('--sheet-page-left', `${-sheetScroll.x}px`);
  root.classList.add('sheet-open');
}

function unlockSheetScroll() {
  if (!sheetScroll || openSheets.size) return;

  const { x, y } = sheetScroll;
  const root = document.documentElement;

  sheetScroll = undefined;
  root.classList.remove('sheet-open');
  root.style.removeProperty('--sheet-page-top');
  root.style.removeProperty('--sheet-page-left');
  window.scrollTo({ left: x, top: y, behavior: 'instant' });
}

/**
 * Show a sheet without letting vertical gestures move the background. Native dialogs make the background
 * inert, but not necessarily immobile (notably WebKit with an onscreen keyboard).
 * @param {HTMLDialogElement} dialog
 */
export function showSheet(dialog) {
  if (dialog.open) return;

  openSheets.get(dialog)?.();
  lockSheetScroll();
  let x, y, inside, viewportFrame;
  const viewport = window.visualViewport;

  const fitViewport = () => {
    viewportFrame = undefined;

    if (!dialog.open) return;

    // A zoomed page also has a smaller visual viewport; leave its layout and pinch zoom alone.
    const keyboard = viewport && Math.abs(viewport.scale - 1) < .02 && window.innerHeight - viewport.height > 80;

    dialog.toggleAttribute('data-keyboard', Boolean(keyboard));

    if (!keyboard) {
      dialog.style.removeProperty('--sheet-visual-height');
      dialog.style.removeProperty('--sheet-visual-bottom');

      return;
    }

    dialog.style.setProperty('--sheet-visual-height', `${viewport.height}px`);
    dialog.style.setProperty('--sheet-visual-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);

    // Keep the focused control visible inside the sheet without asking the root viewport to scroll.
    const active = document.activeElement;

    if (!dialog.contains(active) || !active.matches('input:not([type="radio"], [type="checkbox"]), textarea, select')) return;

    const body = active.closest('.sheet-body');

    if (!body || !dialog.contains(body)) return;

    const bounds = body.getBoundingClientRect();
    const field = active.getBoundingClientRect();
    const top = Math.max(bounds.top, viewport.offsetTop) + 8;
    const bottom = Math.min(bounds.bottom, viewport.offsetTop + viewport.height) - 8;

    if (field.bottom > bottom) body.scrollTop += field.bottom - bottom;
    else if (field.top < top) body.scrollTop -= top - field.top;
  };
  const fitSoon = () => {
    if (viewportFrame === undefined) viewportFrame = requestAnimationFrame(fitViewport);
  };

  const start = event => {
    if (event.touches.length !== 1) {
      y = undefined;

      return;
    }

    ({ clientX: x, clientY: y } = event.touches[0]);
    const box = dialog.getBoundingClientRect();

    inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };
  const move = event => {
    if (event.touches.length !== 1 || y === undefined) return;

    const touch = event.touches[0];
    const dx = touch.clientX - x;
    const dy = touch.clientY - y;

    x = touch.clientX;
    y = touch.clientY;

    if (!inside) {
      if (event.cancelable) event.preventDefault();

      return;
    }

    if (Math.abs(dy) <= Math.abs(dx) || !dy) return;

    // Let a nested list or the sheet body scroll normally when it has room in the gesture's direction.
    // At an edge, block only that single-finger vertical chain; do not block pinch zoom or horizontal controls.
    for (let element = event.target instanceof Element ? event.target : null; element && dialog.contains(element); element = element.parentElement) {
      const scrollable = /^(auto|scroll)$/.test(getComputedStyle(element).overflowY);
      const remaining = element.scrollHeight - element.clientHeight;

      if (scrollable && remaining > 1 && (dy > 0 ? element.scrollTop > 0 : element.scrollTop < remaining - 1)) return;
    }

    if (event.cancelable) event.preventDefault();
  };
  const cleanup = () => {
    if (dialog.open) return;

    dialog.removeEventListener('close', cleanup);
    dialog.removeEventListener('touchstart', start);
    dialog.removeEventListener('touchmove', move);
    dialog.removeEventListener('focusin', fitSoon);
    viewport?.removeEventListener('resize', fitSoon);
    viewport?.removeEventListener('scroll', fitSoon);
    window.removeEventListener('resize', fitSoon);

    if (viewportFrame !== undefined) cancelAnimationFrame(viewportFrame);

    dialog.removeAttribute('data-keyboard');
    dialog.style.removeProperty('--sheet-visual-height');
    dialog.style.removeProperty('--sheet-visual-bottom');
    openSheets.delete(dialog);
    unlockSheetScroll();
  };

  openSheets.set(dialog, cleanup);
  dialog.addEventListener('close', cleanup);
  dialog.addEventListener('touchstart', start, { passive: true });
  dialog.addEventListener('touchmove', move, { passive: false });
  dialog.addEventListener('focusin', fitSoon);
  viewport?.addEventListener('resize', fitSoon);
  viewport?.addEventListener('scroll', fitSoon);
  window.addEventListener('resize', fitSoon);

  try {
    dialog.showModal();
    fitSoon();
  } catch (failure) {
    cleanup();

    throw failure;
  }
}

/**
 * Close this sheet synchronously when its view is disposed so a removed dialog cannot retain the page's scroll lock.
 * @param {HTMLDialogElement} dialog
 */
export function disposeSheet(dialog) {
  if (dialog.open) dialog.close();

  openSheets.get(dialog)?.();
}

/**
 * Close a modal sheet when the backdrop is tapped. The press must start and end on the backdrop, so
 * selecting text in a field and releasing outside the sheet does not close it.
 * @param {HTMLDialogElement} dialog
 * @param {() => boolean} [canClose] Return false to keep the sheet open, e.g. while it saves.
 */
export function closeOnBackdrop(dialog, canClose = () => true) {
  let pressed = false;

  const outside = event => {
    const box = dialog.getBoundingClientRect();

    return event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  };

  dialog.addEventListener('pointerdown', event => { pressed = outside(event); });
  dialog.addEventListener('pointercancel', () => { pressed = false; });
  dialog.addEventListener('click', event => {
    if (pressed && outside(event) && canClose()) dialog.close();

    pressed = false;
  });
}

/**
 * A labelled form control with an optional hint.
 * @param {string} label
 * @param {HTMLElement} control
 * @param {string} [hint]
 * @returns {HTMLLabelElement}
 */
export function field(label, control, hint) {
  const input = control.localName === 'select' ? node('span', { className: 'select-shell' }, control) : control;

  const caption = node('span', { text: label });
  const note = hint ? node('small', { className: 'muted', text: hint }) : null;

  return node('label', { className: 'field' }, caption, input, note);
}

function options(values, current) {
  return values.map(([value, text]) => node('option', { value, text, selected: value === current }));
}

/**
 * @param {string} name
 * @param {string[][]} values `[value, text]` pairs.
 * @param {string} current
 * @param {Record<string, unknown>} [attributes]
 * @returns {HTMLSelectElement}
 */
export function selection(name, values, current, attributes = {}) {
  return node('select', { name, ...attributes }, ...options(values, current));
}

function currency() {
  return data.book.settings.currency;
}

/** Common tag names, in any case, that get their own icon; every other tag gets the generic tag icon. */
const tagIcons = new Map(Object.entries({
  housing: ['housing', 'home', 'rent', 'mortgage'],
  utilities: ['utilities', 'electricity', 'power', 'water', 'internet', 'phone', 'mobile'],
  groceries: ['groceries', 'grocery'],
  transport: ['transport', 'car', 'gas', 'fuel', 'parking', 'uber', 'taxi'],
  health: ['health', 'medical', 'pharmacy', 'doctor', 'insurance'],
  dining: ['dining', 'food', 'restaurant', 'coffee', 'lunch', 'dinner'],
  shopping: ['shopping', 'clothes', 'gifts'],
  loan: ['emi', 'loan', 'credit card', 'card'],
  subscriptions: ['subscriptions', 'subscription', 'streaming'],
  wallet: ['salary', 'pay', 'paycheck', 'bonus', 'income'],
  savings: ['savings', 'saving', 'emergency fund', 'deposit', 'fd', 'rd'],
  investments: ['investments', 'investment', 'invest', 'stocks', 'mutual funds', 'sip', 'retirement', '401k', 'ira', 'brokerage', 'crypto']
}).flatMap(([symbol, names]) => names.map(name => [name, symbol])));

/** A tinted circle with the icon of the first tag that has one, the generic tag icon, or the income or expense arrow without tags. */
function recordTile(tile, record) {
  const tags = record.tags ?? [];
  const known = tags.map(tag => tagIcons.get(tagKey(tag))).find(Boolean);

  tile.className = `tile round ${record.kind === 'income' ? 'income' : 'expense'}`;
  tile.replaceChildren(icon(known ?? (tags.length ? 'tag' : record.kind)));
}

/**
 * How a schedule repeats, as every row and sheet words it: "Monthly · Autopay".
 * @param {{frequency: string, every?: number, autopay?: boolean}} schedule
 * @returns {string[]}
 */
export function repeatDetail(schedule) {
  return [frequencyLabel(schedule), schedule.autopay && 'Autopay'].filter(Boolean);
}

/** How the record, or the schedule it came from, repeats; empty for a one-time transaction. */
function repeatText(record) {
  const schedule = record.frequency ? record : record.seriesId && data.book.schedules.find(item => item.id === record.seriesId);

  return schedule ? repeatDetail(schedule).join(' · ') : '';
}

/** "-$15.49" for money out, "+$4,125.00" for money in. */
const signedMoney = record => `${record.kind === 'income' ? '+' : '-'}${formatMoney(record.amount, currency())}`;

/**
 * The one row shape every list uses, as a button: the icon, then name and amount, the date (when no day header
 * gives it) with how it repeats across from the side note, and the tags on their own line.
 */
function transactionButton(handler) {
  const tile = node('span', { className: 'tile round', 'aria-hidden': 'true' });
  const name = node('strong', { className: 'item-name' });
  const amount = node('strong', { className: 'item-amount' });
  const date = node('span', { className: 'item-date' });
  const repeat = node('span', { className: 'item-repeat' });
  const side = node('span', { className: 'muted item-side' });
  const detail = node('span', { className: 'muted item-detail' });
  const edit = button('', handler, { className: 'transaction-control' });

  edit.append(tile, node('span', { className: 'item-grid' }, name, amount, node('span', { className: 'muted item-when' }, date, repeat), side, detail));

  return { tile, name, amount, date, repeat, side, detail, edit };
}

/** A schedule's side note and how a screen reader says it: when it ended, Paused, or its next unpaid date. */
function scheduleStatus(schedule, next, today) {
  if (schedule.endsOn && schedule.endsOn < today) return { text: `Ended ${dateLabel(schedule.endsOn, today)}`, stopped: true };
  if (schedule.paused) return { text: 'Paused', stopped: true };

  return { text: next ? dateLabel(next, today) : '', spoken: next ? `next ${dateLabel(next, today)}` : '', stopped: false };
}

/** A recorded transaction's side note: the cash balance right after it. */
function balanceStatus(balance) {
  const text = balance == null ? '' : formatMoney(balance, currency());

  return { text, spoken: text && `balance ${text}` };
}

/**
 * A row of the Changes list, the same shape for every change: the record as it is now (as it was, once deleted), then
 * the time, then each field the change touched with its value before and after. It opens the
 * record; once that is gone the row only reads.
 */
function changeRow(row, element) {
  const { record: change, target, today } = row;
  const parts = element.parts;
  const shown = target?.status === 'skipped' || !target ? change.after ?? change.before : target;
  const described = describeChange(change, currency(), today);
  const title = described.title;
  // A deleted record is struck through, so the row needs no word for what happened; the screen reader still hears it.
  const name = transactionName(shown);
  const time = changeTime(change);
  const detail = fieldsLine(described);

  element.row = row;
  recordTile(parts.tile, shown);
  parts.name.textContent = name;
  parts.amount.textContent = signedMoney(shown);
  parts.amount.classList.toggle('positive', shown.kind === 'income');
  parts.date.textContent = time;
  parts.date.classList.remove('late');
  parts.repeat.textContent = '';
  parts.side.textContent = '';
  parts.side.hidden = true;
  parts.detail.textContent = detail;
  parts.detail.hidden = !detail;
  parts.edit.disabled = !target;
  parts.edit.setAttribute('aria-label', `${name}, ${title} at ${time}${detail ? `, ${detail}` : ''}.${target ? ' Open' : ''}`);
  element.classList.toggle('gone', !target);
}

/**
 * Repeat options for every transaction list. A row from `listRow` says its type: a recorded transaction shows
 * the balance after it, an unpaid one gets a round check over its icon that marks it paid or received, and a
 * schedule shows its next date. A schedule with an unpaid date gets the same check for that date and opens the same
 * sheet as the date does in Upcoming; one without opens the schedule sheet. A change opens what it changed.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 */
export function transactionRows(editor) {
  return {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const open = () => {
        const { type, record, occurrence, target } = element.row;

        if (type === 'change') {
          if (target?.periods) editor.editSchedule(target);
          else if (target) editor.editTransaction(target);
        } else if (type === 'schedule' && !occurrence) {
          editor.editSchedule(record);
        } else {
          editor.editTransaction(occurrence ?? record);
        }
      };
      const parts = transactionButton(open);

      element.className = row.type === 'record' ? 'record-row' : `record-row ${row.type}-row`;
      element.append(parts.edit);

      if (row.type === 'pending' || row.type === 'schedule') {
        // The icon is the check, like a to-do circle: it sits where every row's icon sits.
        parts.mark = node('span', { className: 'tile round', 'aria-hidden': 'true' });
        parts.settle = node('button', { type: 'button', className: 'button settle-tile' }, parts.mark,
          node('span', { className: 'settle-mark', 'aria-hidden': 'true' }, icon('check')));
        // The tapped row fills its check and fades before it leaves, so the row that slides up is clearly another one.
        parts.settle.addEventListener('click', async () => {
          if (parts.settle.disabled || element.settlingId) return;

          // Capture the occurrence at activation: a recurring row can be reused for its next date.
          const transaction = element.row.occurrence ?? element.row.record;

          element.settlingId = transaction.id;
          parts.settle.disabled = true;
          element.classList.add('settling');

          try {
            await new Promise(resolve => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280));
            await editor.settle(transaction, parts.settle);
          } finally {
            delete element.settlingId;
            parts.settle.disabled = false;
            element.classList.remove('settling');
          }
        });
        element.append(parts.settle);
      }

      element.parts = parts;
    },
    update(row, element) {
      if (row.type === 'change') {
        changeRow(row, element);

        return;
      }

      const { type, record, date, today } = row;
      const parts = element.parts;
      const title = transactionName(record);
      const money = formatMoney(record.amount, currency());
      const late = type === 'pending' ? daysBetween(record.date, today) : 0;
      const when = !date ? '' : late > 0 ? lateLabel(late) : dateLabel(date, today);
      const tags = tagDetail(record);
      const repeats = repeatText(record);
      const side = type === 'record' ? balanceStatus(row.balance) : type === 'schedule' ? scheduleStatus(record, row.next, today) : { text: '' };

      element.row = row;
      recordTile(parts.tile, record);
      parts.name.textContent = title;
      parts.amount.textContent = signedMoney(record);
      parts.amount.classList.toggle('positive', record.kind === 'income');
      parts.date.textContent = when;
      parts.date.classList.toggle('late', late > 0);
      parts.repeat.textContent = repeats && (when ? ` · ${repeats}` : repeats);
      parts.side.textContent = side.text;
      parts.side.hidden = !side.text;
      parts.detail.textContent = tags;
      parts.detail.hidden = !tags;

      // The accessible name always carries the date, which sighted users may read from the day header.
      const on = type === 'record' ? dateLabel(record.settledOn, today) : type === 'pending' ? (late > 0 ? lateLabel(late) : `due ${dateLabel(record.date, today)}`) : '';
      // A schedule says whether it is income or a bill, since its sign alone is not read out.
      const amount = type === 'record' ? `${record.kind === 'income' ? 'received' : 'spent'} ${money}`
        : type === 'schedule' ? `${record.kind === 'income' ? 'income' : 'bill'} ${money}` : money;
      const label = [title, amount, on, side.spoken ?? side.text, repeats, tags].filter(Boolean).join(', ');

      parts.edit.setAttribute('aria-label', `${label}. ${type === 'schedule' && !row.occurrence ? 'Edit schedule' : 'Edit'}`);
      element.classList.toggle('stopped', Boolean(side.stopped));

      if (parts.mark) {
        // A schedule row shows the check only while it has an unpaid date; it then lays out like an unpaid row.
        const settles = type === 'pending' || Boolean(row.occurrence);
        const due = type === 'schedule' && row.occurrence ? `, ${dateLabel(row.occurrence.date, today)}` : '';

        element.classList.toggle('pending-row', settles);
        element.classList.toggle('settling', Boolean(settles && element.settlingId === (row.occurrence ?? record).id));
        parts.settle.hidden = !settles;
        recordTile(parts.mark, record);
        parts.settle.setAttribute('aria-label', `${record.kind === 'income' ? 'Mark received' : 'Mark paid'}: ${title}${due}`);
      }
    }
  };
}

/**
 * A list heading, the same for a month and a day: the title, then signed spent and received totals, with "/mo"
 * for a month's worth of schedules. Hidden words say which figure is which.
 * @param {'h2'|'h3'} tag
 * @param {string} className
 */
export function listHeading(tag, className) {
  const title = node('span', { className: 'heading-title' });
  const spent = node('span', { className: 'heading-spent' });
  const received = node('span', { className: 'heading-received positive' });
  const element = node(tag, { className }, title, node('span', { className: 'heading-totals' }, spent, received));

  return {
    element,
    /** @param {{title: string, spent?: bigint, received?: bigint, perMonth?: boolean}} group */
    fill(group) {
      const per = group.perMonth ? '/mo' : '';

      element.hidden = !group.title;
      title.textContent = group.title;
      spent.hidden = !group.spent;
      received.hidden = !group.received;
      spent.replaceChildren(`-${formatMoney(group.spent ?? 0n, currency())}${per}`, node('span', { className: 'visually-hidden', text: group.perMonth ? ' a month in bills' : ' spent' }));
      received.replaceChildren(`+${formatMoney(group.received ?? 0n, currency())}${per}`, node('span', { className: 'visually-hidden', text: group.perMonth ? ' a month in income' : ' received' }));
    }
  };
}

/**
 * Export the book as a dated JSON file. The share sheet is how an iOS Home Screen app saves to Files; elsewhere the
 * file downloads. The file is shared alone, because iOS saves a title or text as an extra .txt file; if sharing is
 * refused, it downloads instead. A finished export resets the backup reminder.
 * @returns {Promise<string|null>} The message to show, or null when the user closed the share sheet.
 */
export async function exportBackupFile() {
  const at = new Date();
  const name = backupFileName(at);
  const file = new File([await actions.exportBackup()], name, { type: 'application/json' });

  let shared = false;

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      shared = true;
    } catch (failure) {
      // Closing the sheet cancels; any other refusal falls back to a download.
      if (failure instanceof DOMException && failure.name === 'AbortError') return null;
    }
  }

  if (!shared) {
    const url = URL.createObjectURL(file);
    const link = node('a', { href: url, download: name });

    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  ui.lastExportOn = ui.today;
  ui.lastBackupAt = at.toISOString();

  return `Backup exported as ${name}.`;
}

/**
 * Back up to the connected remote, or as a file when none is connected. A finished backup resets the reminder.
 * @returns {Promise<string|null>} The message to show, or null when the user closed the share sheet.
 */
export async function backUp() {
  const target = await actions.connectedRemote();

  if (!target) return exportBackupFile();

  await actions.backupToRemote();

  return `Backed up to your ${remotes[target].label}.`;
}
