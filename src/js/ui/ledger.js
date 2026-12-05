import { state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { formatMoney } from '../domain/money.js';
import { data, ui } from '../state/store.js';
import { closeOnBackdrop, emptyState, icon, node, pendingRows, recordRows, scheduleRows, segmentedChoice } from './components.js';
import { bindView } from './views.js';

const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, index, 1)));

function filterSheet() {
  const view = segmentedChoice('ledger-view', 'Show', [['activity', 'Activity'], ['upcoming', 'Upcoming'], ['recurring', 'Recurring']], ui.filter, { bind: 'filter' });
  const kind = segmentedChoice('activity-kind', 'Type', [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']], ui.activityKind, { bind: 'activityKind' });
  const tags = node('div', { className: 'tag-filter' });
  const years = node('select', { 'data-bind': 'ledgerYear', 'aria-label': 'Year' });
  const months = node('select', { 'data-bind': 'ledgerMonth', 'aria-label': 'Month', 'data-disabled': 'monthLocked' },
    node('option', { value: '', text: 'All months' }),
    ...monthNames.map((name, index) => node('option', { value: String(index + 1).padStart(2, '0'), text: name })));

  return {
    tags,
    years,
    dialog: node('dialog', { id: 'ledger-filters', className: 'sheet filter-sheet', 'aria-labelledby': 'filter-title' },
      node('div', { className: 'filter-sheet-body' },
        node('div', { className: 'sheet-header' },
          node('h2', { id: 'filter-title', text: 'Filters' }),
          node('button', { type: 'button', className: 'button icon-button', 'aria-label': 'Close filters', 'data-onclick': 'closeFilters' }, icon('close'))),
        node('div', { className: 'filter-group' }, node('p', { className: 'filter-label', text: 'Show' }), view),
        // A chart row opened from Charts. It uses the chart's counting rule, so it is not one of the tag choices below.
        node('div', { className: 'filter-group', hidden: true, 'data-hidden': 'noFocus' },
          node('p', { className: 'filter-label', text: 'From chart' }),
          node('p', { className: 'focus-filter' }, icon('charts'), node('span', { 'data-bind': 'focusLabel' }),
            node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'clearFocus', 'aria-label': 'Remove chart filter' }, icon('close'), 'Remove')),
          node('small', { className: 'muted', text: 'Only the expenses this chart row counted, each once.' })),
        node('div', { className: 'filter-group', 'data-hidden': 'typeHidden' }, node('p', { className: 'filter-label', text: 'Type' }), kind),
        node('div', { className: 'filter-group', role: 'group', 'aria-labelledby': 'period-filter-label', 'data-hidden': 'periodHidden' },
          node('p', { id: 'period-filter-label', className: 'filter-label', text: 'When' }),
          node('div', { className: 'period-filter' },
            node('span', { className: 'select-shell' }, years), node('span', { className: 'select-shell' }, months))),
        node('div', { className: 'filter-group tag-group' },
          node('p', { className: 'filter-label', text: 'Tags' }),
          node('details', { className: 'tag-dropdown', 'data-hidden': 'noTags' },
            node('summary', {}, node('span', { 'data-bind': 'tagChoiceLabel' })),
            node('p', { className: 'muted', text: 'Shows entries with any chosen tag.' }),
            tags),
          node('p', { className: 'muted', 'data-hidden': 'hasTags', text: 'Add tags to entries to filter by them.' })),
        node('div', { className: 'sheet-actions' },
          node('button', { type: 'button', className: 'button ghost', 'data-onclick': 'clearFilters', 'data-disabled': 'noFilters', text: 'Clear' }),
          node('button', { type: 'button', className: 'button primary', 'data-onclick': 'closeFilters', text: 'Done' }))))
  };
}

function groupList(editor, notify) {
  const rows = { record: () => recordRows(editor), pending: () => pendingRows(editor), schedule: () => scheduleRows(editor, notify) };

  return {
    key: group => group.key,
    element: 'section',
    create(group, element) {
      const title = node('span');
      const spent = node('span', { className: 'month-spent' });
      const received = node('span', { className: 'month-received' });
      const totals = node('span', { className: 'month-totals' }, spent, received);
      const list = node('ul', { className: 'item-list' });

      element.heading = node('h2', { className: group.type === 'record' ? 'month-heading' : '' }, title, totals);
      element.className = 'ledger-group';
      element.append(element.heading, list);
      element.parts = { title, spent, received };
      element.rows = createRows(list, rows[group.type]());
    },
    update(group, element) {
      const { currency } = data.ledger.settings;

      element.heading.hidden = !group.title;
      element.parts.title.textContent = group.title;

      const { spent, received } = element.parts;

      // Signed figures read as "-$1,817.40" and "+$8,250.00"; the hidden words say which is which.
      spent.hidden = !group.spent;
      received.hidden = !group.received;
      spent.replaceChildren(`-${formatMoney(group.spent ?? 0n, currency)}`, node('span', { className: 'visually-hidden', text: ' spent' }));
      received.replaceChildren(`+${formatMoney(group.received ?? 0n, currency)}`, node('span', { className: 'visually-hidden', text: ' received' }));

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
 * Ledger: search, a filter sheet for the view (Activity, Upcoming, Recurring), type and tag, and the grouped results.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 * @param {(filter: string) => void} selectFilter
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createLedgerView(editor, selectFilter, notify) {
  const group = createCleanupGroup();
  const results = node('div', { id: 'ledger-results' });
  const empty = node('div');
  const sheet = filterSheet();

  const filterButton = node('button', {
    type: 'button', className: 'button filter-toggle', 'aria-haspopup': 'dialog', 'data-aria-label': 'filterLabel', 'data-onclick': 'openFilters'
  }, icon('filter'), node('span', { className: 'filter-count', 'data-bind': 'filterCount', 'data-hidden': 'noFilters', 'aria-hidden': 'true' }));

  const tools = node('div', { className: 'ledger-tools' },
    node('div', { className: 'search-row' },
      node('div', { className: 'search-box' }, icon('search'),
        node('input', { type: 'search', placeholder: 'Search ledger', 'aria-label': 'Search ledger', 'data-bind': 'search' })),
      filterButton),
    node('p', { className: 'filter-summary', 'data-hidden': 'noFilters' },
      node('span', { className: 'muted', text: 'Showing ' }), node('span', { 'data-bind': 'filterSummary' }),
      node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'clearFilters', text: 'Clear' })),
);

  const listing = node('section', { className: 'panel ledger-panel', 'aria-label': 'Ledger entries' },
    tools, node('p', { className: 'visually-hidden', role: 'status', 'data-bind': 'resultStatus' }), results, empty);

  const layout = node('div', { className: 'ledger-view' }, listing, sheet.dialog);
  let focusedResults = false;

  Object.assign(ui, {
    openFilters: () => sheet.dialog.showModal(),
    closeFilters: () => sheet.dialog.close(),
    clearFilters() {
      ui.filter = 'activity';
      ui.activityKind = 'all';
      ui.tags = [];
      ui.ledgerYear = '';
      ui.ledgerMonth = '';
      ui.chartFocus = null;
    },
    clearFocus: () => { ui.chartFocus = null; }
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
        ui.tags = input.checked ? [...ui.tags, input.value] : ui.tags.filter(tag => tag !== input.value);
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
  group.add(ui.$subscribe('yearOptions', () => queueMicrotask(() => { sheet.years.value = ui.ledgerYear; })));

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
  // The chart filter belongs to one visit; opening Ledger again starts unfiltered.
  group.add(() => { ui.chartFocus = null; });

  return { layout, dispose: () => group.dispose() };
}
