import { createCleanupGroup, repeat } from 'lume-js/addons';
import { icon, node } from './components.js';

/**
 * An Add tag button that opens a menu in place: a search and the tags still free. Picking a tag adds it and keeps
 * the menu open for the next. It reads the menu rows from `store[keys.choices]` (tagRows), the search from
 * `keys.search` and `keys.noMatch` to hide the "No tag matches" line.
 * @param {any} store
 * @param {{choices: string, search: string, noMatch: string}} keys
 * @param {{label: string, onAdd: (tag: string) => void}} options `label` names the list, for the search field.
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function tagAddMenu(store, keys, { label, onAdd }) {
  const options = node('div', { className: 'tag-add-options' });
  const search = node('input', { type: 'search', placeholder: 'Find a tag', 'aria-label': `Find a tag for ${label}`, 'data-bind': keys.search, autocomplete: 'off' });
  const element = node('details', { className: 'tag-add' },
    node('summary', { className: 'button filter-add' }, icon('plus'), node('span', { text: 'Add tag' }), icon('down')),
    node('div', { className: 'tag-add-menu' },
      node('div', { className: 'search-box' }, icon('search'), search),
      options,
      node('p', { className: 'muted', 'data-hidden': keys.noMatch, text: 'No tag matches.' })));

  let keyboardOpen = false;
  element.querySelector('summary').addEventListener('click', event => {
    keyboardOpen = event.detail === 0;
  });
  element.addEventListener('toggle', () => {
    if (!element.open) return;

    // Tapping Add tag should show choices first, not immediately cover them with a phone keyboard.
    if (keyboardOpen) search.focus({ preventScroll: true });

    // Reveal the search field inside its own scrolling area, never pan the page.
    for (let area = element.parentElement; area; area = area.parentElement) {
      if (!/^(auto|scroll)$/.test(getComputedStyle(area).overflowY) || area.scrollHeight <= area.clientHeight) continue;

      const field = search.getBoundingClientRect();
      const bounds = area.getBoundingClientRect();

      if (field.bottom > bounds.bottom - 8) area.scrollTop += field.bottom - bounds.bottom + 8;
      break;
    }
  });

  const stop = repeat(options, store, keys.choices, {
    key: row => row.key,
    element: 'button',
    create(row, button) {
      button.type = 'button';
      button.className = 'button tag-option';
      button.addEventListener('click', event => {
        const keyboard = button.matches(':focus-visible') && event.pointerType !== 'touch';

        onAdd(button.tag);
        store[keys.search] = '';

        if (keyboard) search.focus({ preventScroll: true });
        else if (document.activeElement === search) search.blur();
      });
    },
    update(row, button) {
      button.tag = row.tag;
      button.textContent = row.label;
    }
  });

  return { element, dispose: stop };
}

/**
 * Chosen tags as removable chips, then an Add tag menu (tagAddMenu). Chips come from `store[keys.chips]` (tagRows),
 * so Transactions and the chart sheet each feed it from their own store.
 * @param {any} store
 * @param {{chips: string, choices: string, search: string, noMatch: string}} keys
 * @param {{label: string, excluding?: boolean, onAdd: (tag: string) => void, onRemove: (tag: string) => void}} options
 * @returns {{element: HTMLElement, dispose: () => void}}
 */
export function tagChipField(store, keys, { label, excluding = false, onAdd, onRemove }) {
  const group = createCleanupGroup();
  const chips = node('ul', { className: 'filter-chips' });
  const menu = tagAddMenu(store, keys, { label, onAdd });

  group.add(menu.dispose);

  group.add(repeat(chips, store, keys.chips, {
    key: row => row.key,
    element: 'li',
    create(row, item) {
      const button = node('button', { type: 'button', className: `filter-chip${excluding ? ' excluding' : ''}` }, node('span'), icon('close'));

      button.addEventListener('click', () => onRemove(item.tag));
      item.append(button);
    },
    update(row, item) {
      const button = item.firstChild;

      item.tag = row.tag;
      button.firstChild.textContent = row.label;
      button.setAttribute('aria-label', `Remove ${row.label} from ${label}`);
    }
  }));

  return { element: node('div', { className: 'tag-chip-field' }, chips, menu.element), dispose: () => group.dispose() };
}

let filterCards = 0;

/**
 * One side of a filter as a card: a badge (plus for tags to keep, minus for tags that leave a record out), a title,
 * how many tags are chosen (bound to `countKey`), an optional line of help, then its controls.
 * @param {{tone: 'include'|'exclude', title: string, countKey: string, hint?: string}} options
 * @param {...(Node|null)} children
 * @returns {HTMLElement}
 */
export function filterCard({ tone, title, countKey, hint = '' }, ...children) {
  const id = `filter-card-${filterCards += 1}`;

  return node('section', { className: `filter-card ${tone}`, 'aria-labelledby': id },
    node('div', { className: 'filter-card-head' },
      node('span', { className: 'filter-badge', 'aria-hidden': 'true' }, icon(tone === 'include' ? 'plus' : 'minus')),
      node('h3', { id, text: title }),
      node('span', { className: 'filter-card-count muted', 'data-bind': countKey })),
    hint ? node('p', { className: 'muted filter-card-hint', text: hint }) : null,
    ...children);
}

/**
 * Any or All for the tags to keep, as the app's segmented control, bound to `bind` in the store that binds it.
 * @param {string} name A radio group name unique on the page.
 * @param {string} bind
 * @param {string} hiddenKey Hides the control while it means nothing (fewer than two tags).
 * @returns {HTMLElement}
 */
export function matchChoice(name, bind, hiddenKey) {
  const options = [['any', 'Match any'], ['all', 'Match all']].map(([value, text]) => node('label', {},
    node('input', { type: 'radio', name, value, 'data-bind': bind }), node('span', { text })));

  return node('fieldset', { className: 'type-field match-choice', 'data-hidden': hiddenKey },
    node('legend', { className: 'visually-hidden', text: 'Match' }),
    node('div', { className: 'segmented' }, ...options));
}
