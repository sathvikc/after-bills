import { formatMoney } from '../domain/money.js';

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
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  upcoming: 'M8 2v4m8-4v4M3 9h18 M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 14h2m4 0h2m-8 3h2',
  recurring: 'm17 2 4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3',
  settings: 'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10 M9 4v4m9 2v4m-8 2v4',
  wallet: 'M4 6V5a2 2 0 0 1 2-2h11 M4 6h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1z M21 10h-6a3 3 0 0 0 0 6h6m-5-3h.01',
  reserve: 'M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8m-8 4h8',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  income: 'M17 7 7 17m0-7v7h7',
  expense: 'M7 17 17 7m-7 0h7v7',
  close: 'm6 6 12 12M18 6 6 18',
  search: 'M15.5 15.5 21 21m-4-10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
  activity: 'M4 4v16h16M7 14l4-4 3 3 5-6',
  check: 'm5 12 4 4L19 6',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4 m-4 4v2'
};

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

export function dateLabel(date, today) {
  return (date.slice(0, 4) === today.slice(0, 4) ? shortDate : longDate).format(new Date(date));
}

export function button(text, handler, { className = 'secondary', disabled = false } = {}) {
  const element = node('button', { type: 'button', className: `button ${className}`, text, disabled });
  element.addEventListener('click', handler);
  return element;
}

export function emptyState(symbol, title, detail) {
  return node('div', { className: 'empty-state' },
    node('span', { className: 'tile empty-icon' }, icon(symbol)),
    node('strong', { text: title }), node('p', { text: detail }));
}

export function panel(title, body, action = null, className = '') {
  return node('section', { className: `panel ${className}` },
    node('div', { className: 'panel-header' }, node('h2', { text: title }), action), body);
}

export function entryName(entry) {
  return entry.description || (entry.kind === 'income' ? 'Income' : 'Expense');
}

export function entryRows(entries, { currency, today, editor, scheduled = false, compact = false }) {
  const list = node('ul', { className: 'item-list' });
  for (const entry of entries) {
    const income = entry.kind === 'income';
    const when = scheduled ? entry.date : entry.settledOn;
    const overdue = scheduled && when < today;
    const detail = [
      dateLabel(when, today), entry.category, entry.seriesId && 'Recurring'
    ].filter(Boolean).join(' · ');
    const name = entryName(entry);
    const edit = button('Edit', () => editor.editEntry(entry), { className: 'ghost small' });
    edit.setAttribute('aria-label', `Edit ${name}`);
    const settle = scheduled && !compact
      ? button(income ? 'Mark received' : 'Mark paid', () => editor.settle(entry), { className: 'secondary small' })
      : null;
    const skip = scheduled && !compact && entry.seriesId
      ? button('Skip', () => editor.skip(entry), { className: 'ghost small' })
      : null;
    const signed = income ? entry.amount : -entry.amount;
    const amountLabel = scheduled ? formatMoney(entry.amount, currency) : `${income ? '+' : ''}${formatMoney(signed, currency)}`;
    list.append(node('li', { className: `item-row${compact ? ' compact' : ''}` },
      node('span', { className: `tile item-icon ${income ? 'income' : 'expense'}` }, icon(compact ? (income ? 'income' : 'upcoming') : entry.kind)),
      node('div', { className: 'item-label' }, node('strong', { text: name }),
        node('p', { className: 'muted item-detail', text: detail }),
        overdue ? node('span', { className: 'badge overdue', text: 'Overdue' }) : null),
      node('strong', { className: income ? 'item-amount positive' : 'item-amount', text: amountLabel }),
      compact ? null : node('div', { className: 'row-actions' }, settle, edit, skip)
    ));
  }
  return list;
}

export function field(label, control, hint) {
  return node('label', { className: 'field' }, node('span', { text: label }), control,
    hint ? node('small', { className: 'muted', text: hint }) : null);
}

export function options(values, current) {
  return values.map(([value, text]) => node('option', { value, text, selected: value === current }));
}

export function selection(name, values, current, attributes = {}) {
  return node('select', { name, ...attributes }, ...options(values, current));
}
