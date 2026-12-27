import { state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { filterDetails, isSimple } from '../domain/filters.js';
import { tagKey } from '../domain/records.js';
import { ui } from '../state/store.js';
import { closeOnBackdrop, disposeSheet, emptyState, icon, listHeading, node, segmentedChoice, showSheet, transactionRows } from './components.js';
import { filterCard, matchChoice, tagChipField } from './filters.js';
import { bindView } from './views.js';

const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2026, index, 1)));

/** A tag added to or taken off one of the draft lists, matched by key. */
const withTag = (tags, tag) => [...tags, tag];
const withoutTag = (tags, tag) => tags.filter(item => tagKey(item) !== tagKey(tag));

/**
 * The Tags section. Simple is the tag list as it always was: tick tags, see transactions with any of them.
 * Advanced replaces it in place with tags to include, Any or All, and tags to exclude.
 */
function tagSection() {
  const simple = node('div', { className: 'tag-filter' });
  const include = tagChipField(ui, { chips: 'includeChips', choices: 'includeChoices', search: 'includeSearch', noMatch: 'includeNoMatch' }, {
    label: 'Include tags', onAdd: tag => { ui.draftInclude = withTag(ui.draftInclude, tag); }, onRemove: tag => { ui.draftInclude = withoutTag(ui.draftInclude, tag); }
  });
  const exclude = tagChipField(ui, { chips: 'excludeChips', choices: 'excludeChoices', search: 'excludeSearch', noMatch: 'excludeNoMatch' }, {
    label: 'Exclude tags', excluding: true, onAdd: tag => { ui.draftExclude = withTag(ui.draftExclude, tag); }, onRemove: tag => { ui.draftExclude = withoutTag(ui.draftExclude, tag); }
  });

  const element = node('div', { className: 'filter-group tag-group' },
    node('div', { className: 'filter-heading' },
      node('p', { className: 'filter-label', text: 'Tags' }),
      node('div', { 'data-hidden': 'noTags' },
        node('button', { type: 'button', className: 'button inline-link mode-action', 'data-hidden': 'tagsAdvancedShown', 'data-onclick': 'showAdvancedTags' }, icon('settings'), 'Advanced'),
        node('button', { type: 'button', className: 'button inline-link mode-action', 'data-hidden': 'tagsSimpleShown', 'data-onclick': 'showSimpleTags' }, icon('list'), 'Simple'))),
    node('p', { className: 'notice tags-note', role: 'status', 'data-hidden': 'noTagsNote', 'data-bind': 'tagsNote' }),
    node('div', { 'data-hidden': 'noTags' },
      node('details', { className: 'tag-dropdown', 'data-hidden': 'tagsAdvancedShown' },
        node('summary', {}, icon('tag'), node('span', { 'data-bind': 'tagChoiceLabel' })),
        node('p', { className: 'muted', text: 'Shows transactions with any chosen tag.' }),
        simple),
      node('div', { className: 'filter-cards', 'data-hidden': 'tagsSimpleShown' },
        filterCard({ tone: 'include', title: 'Include tags', countKey: 'includeCount' }, matchChoice('tags-match', 'draftMatch', 'matchHidden'), include.element),
        filterCard({ tone: 'exclude', title: 'Exclude tags', countKey: 'excludeCount', hint: 'Removes the whole transaction if it has any of these tags.' }, exclude.element))),
    node('p', { className: 'muted', 'data-hidden': 'hasTags', text: 'Add tags to transactions to filter by them.' }));

  return { element, simple, dispose: () => { include.dispose(); exclude.dispose(); } };
}

function filterSheet() {
  const view = segmentedChoice('transactions-view', 'Show', [['activity', 'Activity'], ['upcoming', 'Upcoming'], ['recurring', 'Recurring'], ['changes', 'Changes']], ui.filter, { bind: 'draftFilter' });
  const kind = segmentedChoice('activity-kind', 'Type', [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']], ui.activityKind, { bind: 'draftKind' });
  const tags = tagSection();
  const years = node('select', { 'data-bind': 'draftYear', 'aria-label': 'Year' });
  const months = node('select', { 'data-bind': 'draftMonth', 'aria-label': 'Month', 'data-disabled': 'monthLocked' },
    node('option', { value: '', text: 'All months' }),
    ...monthNames.map((name, index) => node('option', { value: String(index + 1).padStart(2, '0'), text: name })));

  return {
    tags,
    years,
    dialog: node('dialog', { id: 'transactions-filters', className: 'sheet filter-sheet', 'aria-labelledby': 'filter-title' },
      node('div', { className: 'sheet-header' },
        node('h2', { id: 'filter-title', text: 'Filters' }),
        node('button', { type: 'button', className: 'button icon-button', 'aria-label': 'Close filters', 'data-onclick': 'closeFilters' }, icon('close'))),
      node('div', { className: 'sheet-body filter-sheet-body' },
        node('button', { type: 'button', className: 'filter-fold', 'data-hidden': 'sectionsOpen', 'data-onclick': 'unfoldSections', 'aria-label': 'Change what and when' },
          node('span', { 'data-bind': 'draftBasics' }), node('span', { className: 'filter-fold-action', text: 'Change' })),
        node('div', { className: 'filter-basics', 'data-hidden': 'sectionsFolded' },
          node('div', { className: 'filter-group' }, node('p', { className: 'filter-label', text: 'Show' }), view),
          node('div', { className: 'filter-group', 'data-hidden': 'typeHidden' }, node('p', { className: 'filter-label', text: 'Type' }), kind),
          node('div', { className: 'filter-group', role: 'group', 'aria-labelledby': 'period-filter-label', 'data-hidden': 'periodHidden' },
            node('p', { id: 'period-filter-label', className: 'filter-label', text: 'When' }),
            node('div', { className: 'period-filter' },
              node('span', { className: 'select-shell' }, years), node('span', { className: 'select-shell' }, months))),
          node('div', { className: 'filter-group', 'data-hidden': 'noChartRow' },
            node('p', { className: 'filter-label', text: 'From Charts' }),
            node('label', { className: 'check-field' },
              node('input', { type: 'checkbox', 'data-bind': 'draftChartRowOn' }), node('span', { 'data-bind': 'chartRowLabel' })))),
        tags.element),
      node('div', { className: 'sheet-actions' },
        node('button', { type: 'button', className: 'button ghost', 'data-onclick': 'clearDraft', 'data-disabled': 'draftNoFilters', text: 'Clear' }),
        node('p', { className: 'draft-preview', role: 'status' },
          node('strong', { 'data-bind': 'draftMatches' }), node('span', { className: 'muted', 'data-bind': 'draftTotal', 'data-hidden': 'noDraftTotal' })),
        node('button', { type: 'button', className: 'button primary', 'data-onclick': 'applyFilters', text: 'Done' })))
  };
}

/**
 * Repeat options for one level of the list: a section with a heading over a keyed list of its children. Months
 * hold days and days hold rows, so both levels share this and differ only in their tags and child options.
 */
function headedList({ element, heading, className, list, children, childOptions }) {
  return {
    key: group => group.key,
    element,
    create(group, section) {
      const head = listHeading(heading, `list-heading ${className}-heading`);
      const items = node(list, { className: list === 'ul' ? 'item-list' : `${className}-days` });

      section.className = className;
      section.append(head.element, items);
      section.head = head;
      section.keyed = keyedList(items, childOptions());
    },
    update(group, section) {
      section.head.fill(group);
      section.keyed.items = group[children];
    }
  };
}

/** A keyed list fed by its own small store, so each section updates only its own children. */
function keyedList(container, options) {
  const store = state({ items: [] });

  repeat(container, store, 'items', options);

  return store;
}

/**
 * Transactions: search, a filter sheet for the view (Activity, Upcoming, Recurring, Changes), type and tag, and the grouped results.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 * @param {(filter: string) => void} selectFilter
 */
export function createTransactionsView(editor, selectFilter) {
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
    tools, node('p', { className: 'muted', 'data-hidden': 'noMixedHint', text: 'These expenses match multiple chart tags. Edit a transaction to adjust its tags, or return to Charts to edit the chart.' }),
    node('p', { className: 'visually-hidden', role: 'status', 'data-bind': 'resultStatus' }), results, empty,
    node('p', { className: 'muted upcoming-hint', 'data-hidden': 'noUpcomingHint' }, 'Showing this month and next. To see later dates, ',
      node('button', { type: 'button', className: 'button inline-link', 'data-onclick': 'openFilters', text: 'choose a month' }), '.'));

  const layout = node('div', { className: 'transactions-view' }, listing, sheet.dialog);
  let focusedResults = false;

  const emptyTags = { draftInclude: [], draftExclude: [], draftMatch: 'any', includeSearch: '', excludeSearch: '', tagsNote: '' };

  Object.assign(ui, {
    openFilters() {
      const { include, exclude, match } = ui.tagFilter;

      Object.assign(ui, {
        draftFilter: ui.filter, draftKind: ui.activityKind, draftChartRowOn: ui.chartRowOn, draftYear: ui.transactionsYear, draftMonth: ui.transactionsMonth,
        ...emptyTags, draftInclude: [...include], draftExclude: [...exclude], draftMatch: match,
        // A filter the tag list cannot show opens in Advanced, so nothing in it is hidden.
        draftTagsAdvanced: ui.tagsAdvanced || !isSimple(ui.tagFilter), draftFolded: true
      });
      for (const menu of sheet.dialog.querySelectorAll('details')) menu.open = false;
      showSheet(sheet.dialog);
    },
    closeFilters: () => sheet.dialog.close(),
    applyFilters() {
      Object.assign(ui, {
        filter: ui.draftFilter, activityKind: ui.draftKind, chartRowOn: ui.draftChartRowOn, transactionsYear: ui.draftYear, transactionsMonth: ui.draftYear ? ui.draftMonth : '',
        tagFilter: filterDetails({ include: ui.draftInclude, exclude: ui.draftExclude, match: ui.draftMatch }), tagsAdvanced: ui.draftTagsAdvanced
      });
      sheet.dialog.close();
    },
    clearDraft() {
      Object.assign(ui, { draftFilter: 'activity', draftKind: 'all', draftChartRowOn: false, draftYear: '', draftMonth: '', ...emptyTags });
    },
    clearFilters() {
      Object.assign(ui, {
        filter: 'activity', activityKind: 'all', tagFilter: filterDetails(null), chartRowOn: false, transactionsYear: '', transactionsMonth: ''
      });
    },
    unfoldSections() {
      ui.draftFolded = false;
    },
    showAdvancedTags() {
      Object.assign(ui, { draftTagsAdvanced: true, draftFolded: true, tagsNote: '' });
    },
    // Simple keeps the included tags and says what it had to clear: excluded tags and All have no place in the list.
    showSimpleTags() {
      const cleared = [
        ui.draftExclude.length ? (ui.draftExclude.length === 1 ? '1 excluded tag' : `${ui.draftExclude.length} excluded tags`) : '',
        ui.draftMatch === 'all' && ui.draftInclude.length > 1 ? 'Match all' : ''
      ].filter(Boolean);

      Object.assign(ui, {
        draftTagsAdvanced: false, draftExclude: [], draftMatch: 'any', excludeSearch: '', includeSearch: '',
        tagsNote: cleared.length ? `Cleared ${cleared.join(' and ')}. Simple shows transactions with any chosen tag.` : ''
      });
    }
  });

  closeOnBackdrop(sheet.dialog);

  sheet.dialog.addEventListener('close', () => filterButton.focus());
  results.addEventListener('focusin', () => { focusedResults = true; });
  tools.addEventListener('focusin', () => { focusedResults = false; });

  group.add(sheet.tags.dispose);
  group.add(() => disposeSheet(sheet.dialog));

  group.add(repeat(sheet.tags.simple, ui, 'tagOptions', {
    key: option => option.value,
    element: 'label',
    create(option, element) {
      const input = node('input', { type: 'checkbox' });

      input.addEventListener('change', () => {
        if (!element.value) {
          // "All tags" clears the choice; unticking it while it is on leaves it on.
          ui.draftInclude = [];
          input.checked = true;

          return;
        }

        ui.draftInclude = input.checked ? withTag(ui.draftInclude, element.value) : withoutTag(ui.draftInclude, element.value);
      });
      element.append(input, node('span'));
    },
    update(option, element) {
      element.value = option.value;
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

  // Month (or Bills, Overdue) sections of day sections of rows; both headings stick while their section scrolls.
  const days = () => headedList({ element: 'section', heading: 'h3', className: 'day-group', list: 'ul', children: 'rows', childOptions: () => transactionRows(editor) });

  group.add(repeat(results, ui, 'groups', headedList({ element: 'section', heading: 'h2', className: 'transactions-group', list: 'div', children: 'days', childOptions: days })));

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
