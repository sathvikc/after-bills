import { state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { formatMoney } from '../domain/money.js';
import { data, ui } from '../state/store.js';
import { closeOnBackdrop, emptyState, icon, node, pendingRows, recordRows, scheduleRows, segmentedChoice } from './components.js';
import { bindView } from './views.js';

const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, index, 1)));

function filterSheet() {
  const view = segmentedChoice('transactions-view', 'Show', [['activity', 'Activity'], ['upcoming', 'Upcoming'], ['recurring', 'Recurring']], ui.filter, { bind: 'draftFilter' });
  const kind = segmentedChoice('activity-kind', 'Type', [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']], ui.activityKind, { bind: 'draftKind' });
  const tags = node('div', { className: 'tag-filter' });
  const years = node('select', { 'data-bind': 'draftYear', 'aria-label': 'Year' });
  const months = node('select', { 'data-bind': 'draftMonth', 'aria-label': 'Month', 'data-disabled': 'monthLocked' },
    node('option', { value: '', text: 'All months' }),
    ...monthNames.map((name, index) => node('option', { value: String(index + 1).padStart(2, '0'), text: name })));

  return {
    tags,
    years,
    dialog: node('dialog', { id: 'transactions-filters', className: 'sheet filter-sheet', 'aria-labelledby': 'filter-title' },
      node('div', { className: 'filter-sheet-body' },
        node('div', { className: 'sheet-header' },
          node('h2', { id: 'filter-title', text: 'Filters' }),
          node('button', { type: 'button', className: 'button icon-button', 'aria-label': 'Close filters', 'data-onclick': 'closeFilters' }, icon('close'))),
        node('div', { className: 'filter-group' }, node('p', { className: 'filter-label', text: 'Show' }), view),
        node('div', { className: 'filter-group', 'data-hidden': 'typeHidden' }, node('p', { className: 'filter-label', text: 'Type' }), kind),
        node('div', { className: 'filter-group', role: 'group', 'aria-labelledby': 'period-filter-label', 'data-hidden': 'periodHidden' },
          node('p', { id: 'period-filter-label', className: 'filter-label', text: 'When' }),
          node('div', { className: 'period-filter' },
            node('span', { className: 'select-shell' }, years), node('span', { className: 'select-shell' }, months))),
        node('div', { className: 'filter-group tag-group' },
          node('p', { className: 'filter-label', text: 'Tags' }),
          node('details', { className: 'tag-dropdown', 'data-hidden': 'noTags' },
            node('summary', {}, node('span', { 'data-bind': 'tagChoiceLabel' })),
            node('p', { className: 'muted', text: 'Shows transactions with any chosen tag.' }),
            tags),
          node('p', { className: 'muted', 'data-hidden': 'hasTags', text: 'Add tags to transactions to filter by them.' })),
        node('div', { className: 'sheet-actions' },
          node('button', { type: 'button', className: 'button ghost', 'data-onclick': 'clearDraft', 'data-disabled': 'draftNoFilters', text: 'Clear' }),
          node('button', { type: 'button', className: 'button primary', 'data-onclick': 'applyFilters', text: 'Done' }))))
  };
}

function groupList(editor, notify) {
  const rows = { record: () => recordRows(editor), pending: () => pendingRows(editor), schedule: () => scheduleRows(editor) };

  return {
    key: group => group.key,
    element: 'section',
    create(group, element) {
      const title = node('span');
      const spent = node('span', { className: 'month-spent' });
      const received = node('span', { className: 'month-received' });
      const totals = node('span', { className: 'month-totals' }, spent, received);
      const list = node('ul', { className: 'item-list' });

      element.heading = node('h2', { className: 'month-heading' }, title, totals);
      element.className = 'transactions-group';
      element.append(element.heading, list);
      element.parts = { title, spent, received };
      element.rows = createRows(list, rows[group.type]());
    },
    update(group, element) {
      const { currency } = data.book.settings;

      element.heading.hidden = !group.title;
      element.parts.title.textContent = group.title;

      const { spent, received } = element.parts;

      // Signed figures read as "-$1,817.40" and "+$8,250.00"; the hidden words say which is which.
      spent.hidden = !group.spent;
      received.hidden = !group.received;
      // Recurring totals are a month's worth: "-$2,280.00/mo".
      const per = group.perMonth ? '/mo' : '';

      spent.replaceChildren(`-${formatMoney(group.spent ?? 0n, currency)}${per}`, node('span', { className: 'visually-hidden', text: group.perMonth ? ' a month in bills' : ' spent' }));
      received.replaceChildren(`+${formatMoney(group.received ?? 0n, currency)}${per}`, node('span', { className: 'visually-hidden', text: group.perMonth ? ' a month in income' : ' received' }));

      element.rows.rows = group.rows;
    }
  };
}

/** Each group keeps its own keyed row list, fed by the group's own small store. */
function createRows(list, options) {
  const rows = state({ rows: [] });

  repeat(list, rows, 'rows', options);

  return rows;
}

/**
 * Transactions: search, a filter sheet for the view (Activity, Upcoming, Recurring), type and tag, and the grouped results.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 * @param {(filter: string) => void} selectFilter
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createTransactionsView(editor, selectFilter, notify) {
  const group = createCleanupGroup();
  const results = node('div', { id: 'transactions-results' });
  const empty = node('div');
  const sheet = filterSheet();

  const filterButton = node('button', {
    type: 'button', className: 'button filter-toggle', 'aria-haspopup': 'dialog', 'data-aria-label': 'filterLabel', 'data-onclick': 'openFilters'
  }, icon('filter'), node('span', { className: 'filter-count', 'data-bind': 'filterCount', 'data-hidden': 'noFilters', 'aria-hidden': 'true' }));

  const tools = node('div', { className: 'transactions-tools' },
    node('div', { className: 'search-row' },
      node('div', { className: 'search-box' }, icon('search'),
        node('input', { type: 'search', placeholder: 'Search transactions', 'aria-label': 'Search transactions', 'data-bind': 'search' })),
      filterButton),
    node('p', { className: 'filter-summary', 'data-hidden': 'noFilters' },
      node('span', { className: 'muted', text: 'Showing ' }), node('span', { 'data-bind': 'filterSummary' }),
      node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'clearFilters', text: 'Clear' })),
);

  const listing = node('section', { className: 'panel transactions-panel', 'aria-label': 'Transactions' },
    tools, node('p', { className: 'visually-hidden', role: 'status', 'data-bind': 'resultStatus' }), results, empty,
    node('p', { className: 'muted upcoming-hint', 'data-hidden': 'noUpcomingHint' }, 'Showing this month and next. To see later dates, ',
      node('button', { type: 'button', className: 'button inline-link', 'data-onclick': 'openFilters', text: 'choose a month' }), '.'));

  const layout = node('div', { className: 'transactions-view' }, listing, sheet.dialog);
  let focusedResults = false;

  Object.assign(ui, {
    openFilters() {
      Object.assign(ui, {
        draftFilter: ui.filter, draftKind: ui.activityKind, draftTags: [...ui.tags], draftYear: ui.transactionsYear, draftMonth: ui.transactionsMonth
      });
      sheet.dialog.showModal();
    },
    closeFilters: () => sheet.dialog.close(),
    applyFilters() {
      Object.assign(ui, {
        filter: ui.draftFilter, activityKind: ui.draftKind, tags: ui.draftTags, transactionsYear: ui.draftYear, transactionsMonth: ui.draftYear ? ui.draftMonth : ''
      });
      sheet.dialog.close();
    },
    clearDraft() {
      Object.assign(ui, { draftFilter: 'activity', draftKind: 'all', draftTags: [], draftYear: '', draftMonth: '' });
    },
    clearFilters() {
      ui.filter = 'activity';
      ui.activityKind = 'all';
      ui.tags = [];
      ui.transactionsYear = '';
      ui.transactionsMonth = '';
    }
  });

  closeOnBackdrop(sheet.dialog);

  sheet.dialog.addEventListener('close', () => filterButton.focus());
  results.addEventListener('focusin', () => { focusedResults = true; });
  tools.addEventListener('focusin', () => { focusedResults = false; });

  group.add(repeat(sheet.tags, ui, 'tagOptions', {
    key: option => option.value,
    element: 'label',
    create(option, element) {
      const input = node('input', { type: 'checkbox', value: option.value });

      input.addEventListener('change', () => {
        if (!input.value) {
          // "All tags" clears the choice; unticking it while it is on leaves it on.
          ui.draftTags = [];
          input.checked = true;

          return;
        }

        ui.draftTags = input.checked ? [...ui.draftTags, input.value] : ui.draftTags.filter(tag => tag !== input.value);
      });
      element.append(input, node('span'));
    },
    update(option, element) {
      element.querySelector('input').checked = option.checked;
      element.querySelector('span').textContent = option.label;
    }
  }));

  group.add(repeat(sheet.years, ui, 'yearOptions', {
    key: option => option.value,
    element: 'option',
    create(option, element) {
      element.value = option.value;
      element.textContent = option.label;
    }
  }));

  // Options added after binding can leave the select showing another value; put the chosen year back.
  group.add(ui.$subscribe('yearOptions', () => queueMicrotask(() => { sheet.years.value = ui.draftYear; })));

  group.add(repeat(results, ui, 'groups', groupList(editor, notify)));

  group.add(repeat(empty, ui, 'emptyStates', {
    key: state => state.key,
    element: 'div',
    create(state, element) {
      element.append(emptyState(state.symbol, state.title, state.text));
    }
  }));

  group.add(bindView(layout));

  // A row that held focus can leave the list (paid, skipped, filtered out); keep focus on the active view.
  group.add(ui.$subscribe('groups', () => setTimeout(() => {
    if (focusedResults && (document.activeElement === document.body || !document.activeElement)) {
      filterButton.focus({ preventScroll: true });
    }
  })));

  // The view lives in the address, so Back and the Home links land on it.
  group.add(watch(ui, 'filter', filter => selectFilter(filter), { immediate: false }));
  // The chart filter belongs to one visit; opening Transactions again starts unfiltered.

  return { layout, dispose: () => group.dispose() };
}
