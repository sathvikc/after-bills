import { backupFileName } from '../domain/backup.js';
import { daysBetween } from '../domain/dates.js';
import { formatMoney, typedMoney } from '../domain/money.js';
import { remotes } from '../state/remotes.js';
import { actions, data, ui } from '../state/store.js';
import { frequencies, tagKey } from '../domain/records.js';
import { dateLabel, entryName, tagDetail } from '../state/view-state.js';

export { dateLabel, entryName, tagDetail };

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
  ledger: 'M6 3h14v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z M7 3v18m4-13h5m-5 4h5',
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
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
  charts: 'M12 3a9 9 0 1 0 9 9h-9z M15 2.6a9 9 0 0 1 6.4 6.4H15z',
  system: 'M3 4h18v13H3z m9 13v4m-4 0h8',
  light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  dark: 'M20.9 13.5A9 9 0 0 1 10.5 3.1a9 9 0 1 0 10.4 10.4z',
  check: 'm5 12 4 4L19 6',
  warning: 'M12 8v5m0 3h.01M12 3l10 18H2z',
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
 * places itself. Attach it before the field is bound, so bindings read the formatted text.
 * @param {HTMLInputElement} input
 * @param {() => string} currency
 * @param {{signed?: boolean}} [options]
 * @returns {HTMLInputElement}
 */
export function bankAmount(input, currency, options) {
  input.inputMode = 'numeric';
  input.addEventListener('input', () => {
    input.value = typedMoney(input.value, currency(), options);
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
  return node('fieldset', { className: 'type-field' },
    node('legend', { className: 'visually-hidden', text: label }),
    node('div', { className: 'segmented' }, ...choices.map(([value, text, symbol]) =>
      node('label', {}, node('input', { type: 'radio', name, value, checked: value === selected, 'data-bind': bind }),
        node('span', {}, symbol ? icon(symbol) : null, text)))));
}

/**
 * Close a modal sheet when the backdrop is tapped. The press must start and end on the backdrop, so
 * selecting text in a field and releasing outside the sheet does not close it.
 * @param {HTMLDialogElement} dialog
 * @param {() => boolean} [canClose] Return false to keep the sheet open, e.g. while it saves.
 */
export function closeOnBackdrop(dialog, canClose = () => true) {
  let pressed = false;

  dialog.addEventListener('pointerdown', event => { pressed = event.target === dialog; });
  dialog.addEventListener('click', event => {
    if (pressed && event.target === dialog && canClose()) dialog.close();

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

  return node('label', { className: 'field' }, node('span', { text: label }), input,
    hint ? node('small', { className: 'muted', text: hint }) : null);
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
  return data.ledger.settings.currency;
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

function labelParts() {
  const name = node('strong');
  const detail = node('span', { className: 'muted item-detail' });
  const badge = node('span', { className: 'badge', hidden: true });

  return { name, detail, badge, label: node('span', { className: 'item-label' }, name, detail, badge) };
}

/**
 * Repeat options for recorded entries: one button per row that opens the entry.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 */
export function recordRows(editor) {
  return {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const parts = labelParts();
      const tile = node('span', { className: 'tile round', 'aria-hidden': 'true' });
      const amount = node('strong', { className: 'item-amount' });
      const date = node('span', { className: 'muted item-date' });
      const edit = button('', () => editor.editEntry(element.row.record), { className: 'entry-control' });

      element.className = 'record-row';
      edit.append(tile, parts.label, node('span', { className: 'item-side' }, amount, date));
      element.append(edit);
      element.parts = { ...parts, tile, amount, date, edit };
    },
    update(row, element) {
      const { record } = row;
      const { name, detail, tile, amount, date, edit } = element.parts;
      const income = record.kind === 'income';
      const when = dateLabel(record.settledOn, ui.today);
      const text = [tagDetail(record), record.seriesId && 'Recurring'].filter(Boolean).join(' · ');
      const money = `${income ? '+' : '-'}${formatMoney(record.amount, currency())}`;

      element.row = row;
      recordTile(tile, record);
      name.textContent = entryName(record);
      detail.textContent = text;
      detail.hidden = !text;
      amount.textContent = money;
      amount.classList.toggle('positive', income);
      date.textContent = when;
      edit.setAttribute('aria-label', `${entryName(record)}, ${income ? 'received' : 'spent'} ${formatMoney(record.amount, currency())}, ${when}${text ? `, ${text}` : ''}. Edit`);
    }
  };
}

/** "-$15.49" for money out, "+$4,125.00" for money in. */
const signedMoney = record => `${record.kind === 'income' ? '+' : '-'}${formatMoney(record.amount, currency())}`;

/** The Activity row shape: one button holding the icon, title, tags line, and amount over a date. */
function entryButton(handler) {
  const parts = labelParts();
  const tile = node('span', { className: 'tile round', 'aria-hidden': 'true' });
  const amount = node('strong', { className: 'item-amount' });
  const date = node('span', { className: 'muted item-date' });
  const edit = button('', handler, { className: 'entry-control' });

  edit.append(tile, parts.label, node('span', { className: 'item-side' }, amount, date));

  return { ...parts, tile, amount, date, edit };
}

/**
 * Repeat options for unpaid entries: an Activity-style row that opens the entry (Skip date lives in its sheet),
 * and a round check that marks it paid or received in one tap.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 */
export function pendingRows(editor) {
  return {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const parts = entryButton(() => editor.editEntry(element.row.record));
      // The icon is the check, like a to-do circle: it sits where every row's icon sits, so the layout matches Activity.
      const mark = node('span', { className: 'tile round', 'aria-hidden': 'true' });
      const settle = node('button', { type: 'button', className: 'button settle-tile' }, mark, node('span', { className: 'settle-mark', 'aria-hidden': 'true' }, icon('check')));

      settle.addEventListener('click', event => editor.settle(element.row.record, event.currentTarget));
      element.className = 'record-row pending-row';
      element.append(parts.edit, settle);
      element.parts = { ...parts, settle, mark };
    },
    update(row, element) {
      const { record } = row;
      const { name, detail, tile, amount, date, edit, settle, mark } = element.parts;
      const income = record.kind === 'income';
      const today = ui.today;
      const title = entryName(record);
      const late = daysBetween(record.date, today);
      const when = late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} late` : dateLabel(record.date, today);
      const autopay = record.seriesId && data.ledger.schedules.find(schedule => schedule.id === record.seriesId)?.autopay;
      const text = [tagDetail(record), autopay && 'Autopay'].filter(Boolean).join(' · ');

      element.row = row;
      recordTile(tile, record);
      recordTile(mark, record);
      name.textContent = title;
      detail.textContent = text;
      detail.hidden = !text;
      amount.textContent = signedMoney(record);
      amount.classList.toggle('positive', income);
      date.textContent = when;
      date.classList.toggle('late', late > 0);
      edit.setAttribute('aria-label', `${title}, ${formatMoney(record.amount, currency())}, ${late > 0 ? when : `due ${when}`}${text ? `, ${text}` : ''}. Edit`);
      settle.setAttribute('aria-label', `${income ? 'Mark received' : 'Mark paid'}: ${title}`);
    }
  };
}

/**
 * Repeat options for recurring schedules: an Activity-style row with how often and the tags, the amount and the
 * next date. It opens the schedule sheet, where it can also be paused or resumed.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 */
export function scheduleRows(editor) {
  return {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const parts = entryButton(() => editor.editSchedule(element.row.record));

      element.className = 'record-row schedule-row';
      element.append(parts.edit);
      element.parts = parts;
    },
    update(row, element) {
      const schedule = row.record;
      const { name, detail, tile, amount, date, edit } = element.parts;
      const today = ui.today;
      const ended = Boolean(schedule.endsOn && schedule.endsOn < today);
      const title = entryName(schedule);
      const frequency = frequencies.find(([value]) => value === schedule.frequency)[1];
      const text = [frequency, tagDetail(schedule)].filter(Boolean).join(' · ');
      const when = ended ? `Ended ${dateLabel(schedule.endsOn, today)}` : schedule.paused ? 'Paused' : row.next ? `Next ${dateLabel(row.next, today)}` : '';

      element.row = row;
      element.classList.toggle('stopped', ended || schedule.paused);
      recordTile(tile, schedule);
      name.textContent = title;
      detail.textContent = text;
      amount.textContent = signedMoney(schedule);
      amount.classList.toggle('positive', schedule.kind === 'income');
      date.textContent = when;
      edit.setAttribute('aria-label', `${title}, ${formatMoney(schedule.amount, currency())}, ${text}${when ? `, ${when}` : ''}. Edit schedule`);
    }
  };
}

/** Repeat options for the Home preview of unpaid bills, laid out like Activity rows: tags under the title, date under the amount. */
export function previewRows(editor) {
  return {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const parts = labelParts();
      const amount = node('strong', { className: 'item-amount' });
      const date = node('span', { className: 'muted item-date' });
      const tile = node('span', { className: 'tile round', 'aria-hidden': 'true' });
      const edit = button('', () => editor.editEntry(element.record), { className: 'entry-control' });

      element.className = 'record-row';
      edit.append(tile, parts.label, node('span', { className: 'item-side' }, amount, date));
      element.append(edit);
      element.parts = { ...parts, amount, date, tile, edit };
    },
    update({ record }, element) {
      const { name, detail, badge, amount, date, tile, edit } = element.parts;
      const today = ui.today;
      const overdue = record.date < today;
      const when = dateLabel(record.date, today);
      const text = [tagDetail(record), record.seriesId && 'Recurring'].filter(Boolean).join(' · ');
      const money = formatMoney(record.amount, currency());

      element.record = record;
      recordTile(tile, record);
      name.textContent = entryName(record);
      detail.textContent = text;
      detail.hidden = !text;
      badge.className = 'badge overdue';
      badge.textContent = 'Overdue';
      badge.hidden = !overdue;
      amount.textContent = money;
      date.textContent = when;
      edit.setAttribute('aria-label', `${entryName(record)}, ${money}, ${overdue ? 'overdue since ' : 'due '}${when}${text ? `, ${text}` : ''}. Edit`);
    }
  };
}

// TEMPORARY, with the launch log in app.js: what each field of the launch log file means.
const launchLegend = {
  at: 'When it happened, in milliseconds since 1970 (UTC).',
  launches: 'One per launch that started visible. Times are milliseconds from the start of navigation.',
  navigation: 'navigate, reload or back_forward.',
  controlled: 'Whether the offline service worker served this launch.',
  standalone: 'Whether it ran as the Home Screen app.',
  workerStart: 'When the service worker started handling the page; 0 when none did.',
  responseEnd: 'When the HTML page had arrived.',
  domInteractive: 'When the HTML was parsed.',
  boot: 'When app.js started, after every module had loaded.',
  ledgerRead: 'When the ledger had been read from IndexedDB.',
  firstFrame: 'The first frame after the ledger read: the screen is no longer blank.',
  files: 'The five files that finished last: start and end times, bytes over the network (0 from the cache).',
  resumes: 'Returns from the background: hiddenFor is how long it was away, firstFrame how long the next frame took. restored means the back-forward cache brought the page back.'
};

/**
 * TEMPORARY: the launch log written next to a backup, so a slow iPhone launch can be traced from the file.
 * @param {Date} at
 * @returns {Promise<File|null>} Null when nothing was recorded on this device.
 */
async function launchLogFile(at) {
  if (!ui.launches.length && !ui.resumes.length) return null;

  const storage = await navigator.storage?.estimate?.().catch(() => null);
  const log = {
    kind: 'after-bills-launch-log',
    exportedAt: at.toISOString(),
    timezoneOffsetMinutes: at.getTimezoneOffset(),
    userAgent: navigator.userAgent,
    screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio },
    cores: navigator.hardwareConcurrency ?? null,
    storage: storage ? { usage: storage.usage, quota: storage.quota } : null,
    persisted: await navigator.storage?.persisted?.().catch(() => null) ?? null,
    legend: launchLegend,
    launches: ui.launches,
    resumes: ui.resumes
  };

  return new File([JSON.stringify(log, null, 2)], backupFileName(at).replace('-backup-', '-launch-log-'), { type: 'application/json' });
}

/**
 * Export the ledger as a dated JSON file, with the launch log beside it while that exists. The share sheet is how
 * an iOS Home Screen app saves to Files; elsewhere the files download. The files are shared alone, because iOS saves
 * a title or text as an extra .txt file; if sharing is refused, they download instead. A finished export resets the
 * backup reminder.
 * @returns {Promise<string|null>} The message to show, or null when the user closed the share sheet.
 */
export async function exportBackupFile() {
  const at = new Date();
  const name = backupFileName(at);
  const file = new File([await actions.exportBackup()], name, { type: 'application/json' });
  const log = await launchLogFile(at);
  const files = log ? [file, log] : [file];

  let shared = false;

  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      shared = true;
    } catch (failure) {
      // Closing the sheet cancels; any other refusal falls back to a download.
      if (failure instanceof DOMException && failure.name === 'AbortError') return null;
    }
  }

  if (!shared) {
    for (const each of files) {
      const url = URL.createObjectURL(each);
      const link = node('a', { href: url, download: each.name });

      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  ui.lastExportOn = ui.today;
  ui.lastBackupAt = at.toISOString();

  return log ? `Backup exported as ${name}, with ${log.name}.` : `Backup exported as ${name}.`;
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
