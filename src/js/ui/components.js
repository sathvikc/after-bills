import { formatMoney } from '../domain/money.js';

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
  chevron: 'm9 6 6 6-6 6',
  system: 'M3 4h18v13H3z m9 13v4m-4 0h8',
  light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  dark: 'M20.9 13.5A9 9 0 0 1 10.5 3.1a9 9 0 1 0 10.4 10.4z',
  check: 'm5 12 4 4L19 6',
  warning: 'M12 8v5m0 3h.01M12 3l10 18H2z',
  archive: 'M4 8V4h16v4z M5 8v12h14V8 M10 12h4'
};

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

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * A short date, with the year only when it differs from this year.
 * @param {string} date
 * @param {string} today
 * @returns {string}
 */
export function dateLabel(date, today) {
  return (date.slice(0, 4) === today.slice(0, 4) ? shortDate : longDate).format(new Date(date));
}

/**
 * @param {string} text
 * @param {(event: MouseEvent) => void} handler
 * @param {{className?: string, disabled?: boolean}} [options]
 * @returns {HTMLButtonElement}
 */
export function button(text, handler, { className = 'secondary', disabled = false } = {}) {
  const element = node('button', { type: 'button', className: `button ${className}`, text, disabled });

  element.addEventListener('click', handler);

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
 * @param {{action?: Node, className?: string, symbol?: string}} [options]
 * @returns {HTMLElement}
 */
export function panel(title, body, { action, className = '', symbol } = {}) {
  return node('section', { className: `panel ${className}` },
    node('div', { className: 'panel-header' },
      node('h2', {}, symbol ? icon(symbol) : null, title), action), body);
}

/**
 * A radio group styled as a segmented control.
 * @param {string} name
 * @param {string} label Accessible group name.
 * @param {string[][]} choices `[value, text, symbol?]` tuples.
 * @param {string} selected
 * @returns {HTMLFieldSetElement}
 */
export function segmentedChoice(name, label, choices, selected) {
  return node('fieldset', { className: 'type-field' },
    node('legend', { className: 'visually-hidden', text: label }),
    node('div', { className: 'segmented' }, ...choices.map(([value, text, symbol]) =>
      node('label', {}, node('input', { type: 'radio', name, value, checked: value === selected }),
        node('span', {}, symbol ? icon(symbol) : null, text)))));
}

/**
 * The description, then the category, then the type.
 * @param {{description: string, category: string, kind: string}} entry
 * @returns {string}
 */
export function entryName(entry) {
  return entry.description || entry.category || (entry.kind === 'income' ? 'Income' : 'Expense');
}

/** The category is shown in the details only when it is not already the name. */
export function categoryDetail(entry) {
  return entry.description ? entry.category : '';
}

/**
 * Tags as "#Car #EMI", or an empty string without any.
 * @param {{tags?: string[]}} record
 * @returns {string}
 */
export function tagDetail(record) {
  return (record.tags ?? []).map(tag => `#${tag}`).join(' ');
}

/**
 * Rows for recorded entries, or for unpaid ones with their actions when `scheduled`.
 * @param {import('../domain/records.js').Entry[]} entries
 * @param {{currency: string, today: string, editor: ReturnType<typeof import('./editor.js').createEditor>, scheduled?: boolean}} context
 * @returns {HTMLUListElement}
 */
export function entryRows(entries, { currency, today, editor, scheduled = false }) {
  const list = node('ul', { className: 'item-list' });

  for (const entry of entries) {
    const income = entry.kind === 'income';
    const when = scheduled ? entry.date : entry.settledOn;
    const overdue = scheduled && when < today;

    const detail = [
      categoryDetail(entry), tagDetail(entry), dateLabel(when, today), entry.seriesId && 'Recurring'
    ].filter(Boolean).join(' · ');

    const name = entryName(entry);

    const label = node('span', { className: 'item-label' },
      node('strong', { text: name }), node('span', { className: 'muted item-detail', text: detail }),
      overdue ? node('span', { className: 'badge overdue', text: 'Overdue' }) : null);

    const signed = income ? entry.amount : -entry.amount;
    const amountLabel = scheduled ? formatMoney(entry.amount, currency) : `${income ? '+' : ''}${formatMoney(signed, currency)}`;
    const amount = node('strong', { className: income ? 'item-amount positive' : 'item-amount', text: amountLabel });

    if (!scheduled) {
      const edit = button('', () => editor.editEntry(entry), { className: 'entry-control' });

      edit.setAttribute('aria-label', `Edit ${name}, ${amountLabel}, ${detail}`);
      edit.append(label, amount, icon('chevron'));
      list.append(node('li', { className: 'record-row' }, edit));
      continue;
    }

    const tile = node('span', { className: `tile item-icon ${income ? 'income' : 'expense'}` }, icon(entry.kind));
    const edit = button('Edit', () => editor.editEntry(entry), { className: 'ghost small' });

    edit.setAttribute('aria-label', `Edit ${name}`);
    const settle = button(income ? 'Mark received' : 'Mark paid', event => editor.settle(entry, event.currentTarget), { className: 'secondary small' });

    const skip = entry.seriesId
      ? button('Skip', () => editor.skip(entry), { className: 'ghost small' })
      : null;

    settle.setAttribute('aria-label', `${settle.textContent} for ${name}`);
    skip?.setAttribute('aria-label', `Skip ${name} on ${dateLabel(when, today)}`);

    list.append(node('li', { className: 'item-row pending-row' }, tile, label, amount,
      node('div', { className: 'row-actions' }, settle, edit, skip)));

  }

  return list;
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
