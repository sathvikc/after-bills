import { dragOrder } from './reorder.js';
import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { ariaAttr, on } from 'lume-js/handlers';
import { ALL_TAGS_CHART, chartOrder, MAX_CHART_NAME, spendingTags, usualTagOrder } from '../domain/charts.js';
import { periodEnd, periodStart, stepPeriod } from '../domain/dates.js';
import { filterDetails, filterKeys, filterLabels, isFiltering, UNTAGGED } from '../domain/filters.js';
import { tagKey } from '../domain/records.js';
import { seriesColor } from '../state/palette.js';
import { actions, data, ui } from '../state/store.js';
import { tagChoices, tagRows } from '../state/view-state.js';
import { closeOnBackdrop, disposeSheet, emptyState, icon, node, segmentedChoice, showSheet } from './components.js';
import { filterCard, matchChoice, tagAddMenu, tagChipField } from './filters.js';
import { bindView } from './views.js';

/**
 * Open Transactions on the expenses for the chart's period that one row of the chart counted, or with key '' all
 * the chart counted, so the list adds up to the amount shown. Other filters are cleared so nothing hides a part of it.
 * @param {string} key A row key from chartRowKey, or '' for the whole chart.
 * @param {string} label What the filter sheet calls the choice.
 */
function openInTransactions(key, label) {
  const chart = data.book?.charts.find(item => item.id === ui.chartShownId);
  const [year, month] = ui.chartStart.split('-');

  if (!chart) return;

  Object.assign(ui, {
    chartRow: { chartId: chart.id, key, label: label || `${chart.name} chart` }, chartRowOn: true, filter: 'activity', activityKind: 'expense',
    tagFilter: filterDetails(null), search: '', transactionsYear: year, transactionsMonth: ui.chartUnit === 'month' ? month : ''
  });
  location.hash = '#transactions';
}

/** Open Transactions on exactly the expenses one row counted, so the list adds up to the amount it showed. */
function openRow(row) {
  const chart = data.book?.charts.find(item => item.id === ui.chartShownId);

  if (chart) openInTransactions(row.key, `${row.label} in ${chart.name}`);
}

/**
 * Scroll the chart strip sideways, never the page, so the picked chip is in view.
 * @param {HTMLElement} chip
 */
function revealChip(chip) {
  const strip = chip.closest('.chart-strip');

  if (!strip) return;

  const left = chip.offsetLeft;
  const right = left + chip.offsetWidth;

  if (left < strip.scrollLeft) strip.scrollLeft = left;
  else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
}

/** The whole chart in Transactions: every expense its total counts. */
function openChart() {
  openInTransactions('', '');
}

/** Step the chosen period back or forward by one. */
function step(by) {
  ui.chartStart = stepPeriod(ui.chartUnit, ui.chartStart, by);
  ui.paceAt = -1;
}

/** Switch between month and year, landing on the latest period inside the one on screen that is not in the future. */
function chooseUnit(unit) {
  const end = periodEnd(ui.chartUnit, ui.chartStart);

  ui.chartStart = periodStart(unit, end < ui.today ? end : ui.today);
  ui.chartUnit = unit;
  ui.paceAt = -1;
}

/** An SVG element; the line view is the only place the app draws one besides icons. */
function svgNode(tag, attributes = {}) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);

  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);

  return element;
}

function iconButton(label, symbol, handler, attributes = {}) {
  return node('button', { type: 'button', className: 'button icon-button', 'aria-label': label, 'data-onclick': handler, ...attributes }, icon(symbol));
}

// What the chart shows. The first two cover everything spent; the last covers only the picked tags.
const restChoices = [
  ['tags', 'Every tag', 'Everything you spent, one row per tag.'],
  ['other', 'Picked tags + Other', 'Everything you spent: a row per picked tag, the rest in one Other row.'],
  ['hide', 'Only picked tags', 'Just these tags. Their shares add up to 100% of their own total.']
];

/** A tag added to or taken off a draft list, matched by key. */
const withTag = (tags, tag) => [...tags, tag];
const withoutTag = (tags, tag) => tags.filter(item => tagKey(item) !== tagKey(tag));

/**
 * The chart's Advanced filters, folded away below its rows: tags that leave an expense out of the chart, then,
 * behind Require additional tags, tags it must also have with Any or All. They decide which expenses the chart
 * looks at; the picked tags above still decide its rows. Folding the section keeps what is set.
 * @param {any} draft The chart sheet's draft store.
 */
function advancedFilters(draft) {
  const exclude = tagChipField(draft, { chips: 'excludeChips', choices: 'excludeChoices', search: 'excludeSearch', noMatch: 'excludeNoMatch' }, {
    label: 'Exclude tags', excluding: true, onAdd: tag => { draft.filterExclude = withTag(draft.filterExclude, tag); }, onRemove: tag => { draft.filterExclude = withoutTag(draft.filterExclude, tag); }
  });
  const include = tagChipField(draft, { chips: 'includeChips', choices: 'includeChoices', search: 'includeSearch', noMatch: 'includeNoMatch' }, {
    label: 'Require tags', onAdd: tag => { draft.filterInclude = withTag(draft.filterInclude, tag); }, onRemove: tag => { draft.filterInclude = withoutTag(draft.filterInclude, tag); }
  });

  const element = node('details', { className: 'chart-advanced' },
    node('summary', {},
      node('span', { className: 'filter-badge', 'aria-hidden': 'true' }, icon('settings')),
      node('span', { className: 'chart-advanced-title' }, node('strong', { text: 'Advanced filters' }), node('small', { className: 'muted', 'data-bind': 'advancedSummary' })),
      icon('down')),
    node('div', { className: 'chart-advanced-body' },
      filterCard({ tone: 'exclude', title: 'Exclude tags', countKey: 'excludeCount', hint: 'Leaves the whole expense out of this chart if it has any of these tags.' }, exclude.element),
      node('button', { type: 'button', className: 'button inline-link require-toggle', 'data-onclick': 'toggleRequire', 'data-aria-expanded': 'requireOpen' },
        icon('plus'), node('span', { text: 'Require additional tags' }), icon('down')),
      node('div', { 'data-hidden': 'requireHidden' },
        filterCard({ tone: 'include', title: 'Require tags', countKey: 'includeCount', hint: 'Keeps only expenses that also have these tags.' },
          matchChoice('chart-match', 'filterMatch', 'matchHidden'), include.element)),
      node('small', { className: 'muted', text: 'A tag required or excluded here gets no row of its own. Shares cover only what these filters keep.' })));

  return { element, dispose: () => { exclude.dispose(); include.dispose(); } };
}

/** A decorative pointer grip; the adjacent arrows remain the keyboard alternative. */
function dragGrip() {
  return node('span', { className: 'chart-drag-grip', 'aria-hidden': true, title: 'Drag to reorder' }, icon('grip'));
}

/** Move an item into an insertion index, refusing changes since the drag began. */
function movedOrder(items, keyOf, key, next, expected) {
  if (items.length !== expected.length || items.some((item, index) => keyOf(item) !== expected[index])) return null;

  const from = expected.indexOf(key);

  if (from < 0 || next < 0 || next >= items.length || from === next) return null;

  const result = [...items];
  result.splice(next, 0, result.splice(from, 1)[0]);

  return result;
}

/** The sheet that names a chart and orders its tags. Its draft lives in its own store until Save. */
function chartSheet(notify) {
  const draft = state({
    id: '', name: '', picked: /** @type {string[]} */ ([]), hidden: /** @type {string[]} */ ([]), rest: 'other', title: '', isNew: true, noDelete: true, error: '', noError: true, busy: false,
    pickedRows: [], announcement: '', availableRows: [], pickHint: '', noPickHint: false, tagsLabel: '', tagsHint: '', notPicked: false,
    pickChoices: [], pickSearch: '', pickNoMatch: true,
    // The chart's filter, kept apart from the tags that lay out its rows, and the controls derived from it.
    filterInclude: /** @type {string[]} */ ([]), filterExclude: /** @type {string[]} */ ([]), filterMatch: 'any', requireOpen: false, requireHidden: true,
    includeChips: [], excludeChips: [], includeChoices: [], excludeChoices: [], includeSearch: '', excludeSearch: '',
    includeNoMatch: true, excludeNoMatch: true, includeCount: '', excludeCount: '', matchHidden: true, advancedSummary: ''
  });

  const picked = node('ol', { className: 'chart-picked' });
  const available = node('div', { className: 'tag-suggestions' });
  const pick = tagAddMenu(draft, { choices: 'pickChoices', search: 'pickSearch', noMatch: 'pickNoMatch' }, {
    label: 'this chart', onAdd: tag => { draft.picked = withTag(draft.picked, tag); }
  });
  const advanced = advancedFilters(draft);

  const dialog = node('dialog', { className: 'sheet', 'aria-labelledby': 'chart-sheet-title' },
    node('form', { method: 'dialog', 'data-onsubmit': 'save' },
      node('div', { className: 'sheet-header' },
        node('h2', { id: 'chart-sheet-title', 'data-bind': 'title' }),
        iconButton('Close', 'close', 'close')),
      node('div', { className: 'sheet-body' },
        node('div', { className: 'form-stack' },
          node('label', { className: 'field' }, node('span', { text: 'Name' }),
            node('input', { type: 'text', 'data-bind': 'name', maxlength: MAX_CHART_NAME, placeholder: 'e.g. Spending', autocomplete: 'off', required: true })),
          node('fieldset', { className: 'rest-field' },
            node('legend', { text: 'Show' }),
            ...restChoices.map(([value, label, hint]) => node('label', { className: 'check-field' },
              node('input', { type: 'radio', name: 'chart-rest', value, 'data-bind': 'rest' }),
              node('span', { text: label }),
              node('small', { className: 'muted', text: hint })))),
          node('div', { className: 'field', role: 'group', 'aria-labelledby': 'chart-tags-label' },
            node('span', { id: 'chart-tags-label', 'data-bind': 'tagsLabel' }),
            node('small', { className: 'muted', 'data-bind': 'tagsHint' }),
            picked,
            node('div', { className: 'chart-pick', 'data-hidden': 'notPicked' }, pick.element),
            node('p', { className: 'muted', 'data-bind': 'pickHint', 'data-hidden': 'noPickHint' }),
            available),
          advanced.element,
        node('p', { className: 'visually-hidden', role: 'status', 'data-bind': 'announcement' })),
        node('p', { className: 'notice danger', role: 'alert', hidden: true, 'data-hidden': 'noError', 'data-bind': 'error' })),
      node('div', { className: 'sheet-actions' },
        node('button', { type: 'button', className: 'button ghost remove-action', 'data-hidden': 'noDelete', 'data-onclick': 'remove', 'data-disabled': 'busy', text: 'Delete' }),
        node('button', { type: 'button', className: 'button secondary', 'data-onclick': 'close', 'data-disabled': 'busy', text: 'Cancel' }),
        node('button', { type: 'submit', className: 'button primary', 'data-disabled': 'busy', text: 'Save chart' }))));

  async function run(operation, message) {
    draft.busy = true;

    try {
      await operation();
      dialog.close();
      notify(message);
    } catch (failure) {
      draft.error = failure.message;
      queueMicrotask(() => { const body = dialog.querySelector('.sheet-body'); body.scrollTop = body.scrollHeight; });
    } finally {
      draft.busy = false;
    }
  }

  Object.assign(draft, {
    close: () => dialog.close(),
    save(event) {
      event.preventDefault();
      const everyTag = draft.rest === 'tags';
      const filter = { include: draft.filterInclude, exclude: draft.filterExclude, match: draft.filterMatch };
      // Showing every tag, the whole order on screen is saved, so it never shifts as you add transactions.
      const chart = { id: draft.id, name: draft.name, tags: everyTag ? draft.pickedRows.map(row => row.tag) : draft.picked, rest: draft.rest, hidden: everyTag ? draft.hidden : [], filter };

      run(async () => {
        await actions.saveChart(chart);
        ui.chartId = chart.id;
      }, 'Chart saved.');
    },
    remove: () => run(() => actions.deleteChart(draft.id), 'Chart deleted.'),
    toggleRequire() {
      draft.requireOpen = !draft.requireOpen;
    }
  });

  const group = createCleanupGroup();

  closeOnBackdrop(dialog, () => !draft.busy);
  group.add(bindDom(dialog, draft, { immediate: true, handlers: [on('click', 'submit'), ariaAttr('expanded')] }));
  group.add(pick.dispose);
  group.add(advanced.dispose);

  group.add(effect(() => {
    const tags = data.book ? (draft.rest === 'tags' ? usualTagOrder(data.book) : spendingTags(data.book)) : [];
    const chosen = new Set(draft.picked.map(tagKey));
    const everyTag = draft.rest === 'tags';
    // Showing every tag, the list is the chart's whole counting order: the saved order, then new tags in your usual order.
    // The filter plays no part here: the rows are laid out the same whatever it keeps.
    const order = chartOrder({ tags: draft.picked, rest: draft.rest, hidden: draft.hidden }, tags);

    draft.pickedRows = order.map((tag, index) => ({ key: tagKey(tag), tag, index, first: index === 0, last: index === order.length - 1 }));
    draft.availableRows = (everyTag ? draft.hidden : []).map(tag => ({ key: tagKey(tag), tag }));
    const choices = everyTag ? [] : tagChoices(tags, chosen, draft.pickSearch);

    // Locals only: an effect that reads what it writes runs forever.
    draft.pickChoices = choices;
    draft.pickNoMatch = choices.length > 0;
    draft.notPicked = everyTag;
    draft.tagsLabel = everyTag ? 'Counting order' : 'Picked tags, in order';
    draft.tagsHint = everyTag
      ? 'Drag the handles or use the arrows. An expense with several tags counts toward the one highest here. ✕ hides a tag: its expenses count toward their next tag, or Other when they have no other tag.'
      : 'Drag the handles or use the arrows. An expense with several of these tags counts toward the one highest here.';
    draft.pickHint = everyTag ? 'Hidden. Tap a tag to show it again:' : '';
    draft.noPickHint = !everyTag || !draft.hidden.length;
  }));

  group.add(effect(() => {
    const include = draft.filterInclude;
    const exclude = draft.filterExclude;
    const offered = data.book ? [...spendingTags(data.book), UNTAGGED] : [];
    const taken = filterKeys({ include, exclude });
    const labels = filterLabels(filterDetails({ include, exclude, match: draft.filterMatch }));

    draft.includeChips = tagRows(include);
    draft.excludeChips = tagRows(exclude);
    const includeChoices = tagChoices(offered, taken, draft.includeSearch);
    const excludeChoices = tagChoices(offered, taken, draft.excludeSearch);

    draft.includeChoices = includeChoices;
    draft.excludeChoices = excludeChoices;
    draft.includeNoMatch = includeChoices.length > 0;
    draft.excludeNoMatch = excludeChoices.length > 0;
    draft.includeCount = `${include.length} selected`;
    draft.excludeCount = `${exclude.length} selected`;
    draft.matchHidden = include.length < 2;
    draft.requireHidden = !draft.requireOpen;
    // Folded, the section still says what it does, e.g. "Not #Work · Only #Travel".
    draft.advancedSummary = isFiltering({ include, exclude, match: 'any' })
      ? [...(exclude.length ? [labels.at(-1)] : []), ...(include.length ? [`Only ${labels[0]}`] : [])].join(' · ')
      : 'Optional · No restrictions';
  }));

  // Editing the draft clears a stale error.
  for (const key of ['picked', 'rest', 'filterInclude', 'filterExclude', 'filterMatch']) {
    group.add(watch(draft, key, () => { draft.error = ''; }, { immediate: false }));
  }

  group.add(watch(draft, 'error', error => { draft.noError = !error; }));

  const tagOrderKeys = () => draft.pickedRows.map(row => row.key);
  function moveTag(key, next, expected) {
    if (draft.busy) return;

    const tags = movedOrder(draft.pickedRows.map(row => row.tag), tagKey, key, next, expected);

    if (!tags) return;

    draft.picked = tags;
    draft.announcement = `#${tags[next]}, position ${next + 1} of ${tags.length}.`;
  }

  group.add(dragOrder(picked, { keys: tagOrderKeys, move: moveTag, enabled: () => !draft.busy }));
  group.add(repeat(picked, draft, 'pickedRows', {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      // Moving works on the order shown; everything down to the moved rows becomes your own order and is saved.
      const move = (by, button, other) => {
        const order = tagOrderKeys();
        const index = order.indexOf(element.dataset.orderKey);

        if (index < 0) return;

        const keyboard = button.matches(':focus-visible');
        moveTag(element.dataset.orderKey, index + by, order);

        if (keyboard) queueMicrotask(() => (button.disabled ? other : button).focus({ preventScroll: true }));
      };

      const up = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move up' }, icon('up'));
      const down = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move down' }, icon('down'));
      const remove = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Remove' }, icon('close'));

      up.addEventListener('click', () => move(-1, up, down));
      down.addEventListener('click', () => move(1, down, up));
      remove.addEventListener('click', () => {
        if (draft.rest === 'tags') draft.hidden = [...draft.hidden, element.tag];

        draft.picked = draft.picked.filter(tag => tag !== element.tag);
      });
      element.append(dragGrip(), node('span', { className: 'chart-swatch' }), node('span', { className: 'chart-picked-name' }), up, down, remove);
    },
    update(row, element) {
      const [up, down, remove] = element.querySelectorAll('button');

      element.tag = row.tag;
      element.dataset.orderKey = row.key;
      element.querySelector('.chart-swatch').style.setProperty('--swatch', seriesColor(row.index));
      element.querySelector('.chart-picked-name').textContent = `#${row.tag}`;
      up.disabled = row.first;
      down.disabled = row.last;
      for (const [button, verb] of [[up, 'up'], [down, 'down'], [remove, 'Remove']]) {
        button.setAttribute('aria-label', verb === 'Remove' ? (draft.rest === 'tags' ? `Hide #${row.tag}` : `Remove #${row.tag}`) : `Move #${row.tag} ${verb}`);
      }
    }
  }));

  group.add(repeat(available, draft, 'availableRows', {
    key: row => row.key,
    element: 'button',
    create(row, element) {
      element.type = 'button';
      element.className = 'button tag-suggestion';
      element.addEventListener('click', () => { draft.hidden = draft.hidden.filter(tag => tag !== element.tag); });
    },
    update(row, element) {
      element.tag = row.tag;
      element.textContent = `#${row.tag}`;
    }
  }));

  return {
    dialog,
    dispose: () => { disposeSheet(dialog); group.dispose(); },
    /** @param {import('../domain/charts.js').Chart} [chart] */
    open(chart) {
      Object.assign(draft, chart
        ? { id: chart.id, name: chart.name, picked: [...chart.tags], hidden: [...(chart.hidden ?? [])], rest: chart.rest, title: 'Edit chart', isNew: false, noDelete: chart.id === ALL_TAGS_CHART.id }
        : { id: crypto.randomUUID(), name: '', picked: [], hidden: [], rest: 'other', title: 'New chart', isNew: true, noDelete: true });

      const filter = filterDetails(chart?.filter);

      Object.assign(draft, {
        filterInclude: [...filter.include], filterExclude: [...filter.exclude], filterMatch: filter.match, requireOpen: filter.include.length > 0,
        pickSearch: '', includeSearch: '', excludeSearch: '', error: '', announcement: ''
      });
      // The menus and Advanced filters start folded; what is set shows in the section's summary.
      for (const menu of dialog.querySelectorAll('details')) menu.open = false;
      showSheet(dialog);
      dialog.querySelector('.sheet-body').scrollTop = 0;
    }
  };
}

/** An accessible chart- or display-order draft with drag handles and move buttons. */
function orderSheet(notify, legend = false) {
  const draft = state({ rows: [], busy: false, error: '', noError: true, announcement: '', unchanged: true });
  const list = node('ol', { className: 'chart-order-list' });
  const titleId = legend ? 'chart-legend-order-title' : 'chart-order-title';
  const dialog = node('dialog', { className: 'sheet', 'aria-labelledby': titleId },
    node('form', { 'data-onsubmit': 'save' },
      node('div', { className: 'sheet-header' },
        node('h2', { id: titleId, text: legend ? 'Reorder chart rows' : 'Reorder charts' }),
        iconButton('Close', 'close', 'close', { 'data-disabled': 'busy' })),
      node('div', { className: 'sheet-body' },
        node('p', { className: 'muted', text: legend ? 'Drag handles or use arrows. This changes display order only, not which tag counts an expense.' : 'Drag chart handles or use the arrows to change the tab order.' }),
        list,
        node('p', { className: 'visually-hidden', role: 'status', 'data-bind': 'announcement' }),
        node('p', { className: 'notice danger', role: 'alert', 'data-hidden': 'noError', 'data-bind': 'error' })),
      node('div', { className: 'sheet-actions' },
        node('button', { type: 'button', className: 'button secondary', text: 'Cancel', 'data-onclick': 'close', 'data-disabled': 'busy' }),
        node('button', { type: 'submit', className: 'button primary', text: 'Save order', 'data-disabled': 'saveDisabled' }))));
  const group = createCleanupGroup();
  let expected = [];
  let legendChartId, revision;

  function setRows(charts) {
    draft.rows = charts.map(({ id, name }, index) => ({ id, name, first: index === 0, last: index === charts.length - 1 }));
    draft.unchanged = charts.every(({ id }, index) => id === expected[index]);
  }

  Object.assign(draft, {
    close: () => dialog.close(),
    async save(event) {
      event.preventDefault();
      if (draft.busy || draft.unchanged) return;

      draft.busy = true;

      try {
        // Preserve the visible selection even if it was previously a fallback to the first chart.
        const selected = ui.chartShownId;

        if (legend) await actions.reorderChartDisplay({ id: legendChartId, keys: draft.rows.map(row => row.id), expected, revision });
        else {
          await actions.reorderCharts(draft.rows.map(row => row.id), expected);
          ui.chartId = selected;
        }
        dialog.close();
        notify(legend ? 'Display order saved.' : 'Chart order saved.');
      } catch (failure) {
        draft.error = failure.message;
        queueMicrotask(() => { const body = dialog.querySelector('.sheet-body'); body.scrollTop = body.scrollHeight; });
      } finally {
        draft.busy = false;
      }
    }
  });

  closeOnBackdrop(dialog, () => !draft.busy);
  dialog.addEventListener('cancel', event => {
    if (draft.busy) event.preventDefault();
  });
  group.add(bindDom(dialog, draft, { immediate: true, handlers: [on('click', 'submit')] }));
  group.add(effect(() => {
    draft.noError = !draft.error;
    draft.saveDisabled = draft.busy || draft.unchanged;
  }));
  const chartOrderKeys = () => draft.rows.map(row => row.id);
  function moveChart(key, next, expected) {
    if (draft.busy) return;

    const reordered = movedOrder(draft.rows, row => row.id, key, next, expected);

    if (!reordered) return;

    setRows(reordered);
    draft.announcement = `${reordered[next].name}, position ${next + 1} of ${reordered.length}.`;
  }

  group.add(dragOrder(list, { keys: chartOrderKeys, move: moveChart, enabled: () => !draft.busy }));
  group.add(repeat(list, draft, 'rows', {
    key: row => row.id,
    element: 'li',
    create(row, element) {
      const label = node('span', { className: 'chart-picked-name' });
      const up = node('button', { type: 'button', className: 'button icon-button' }, icon('up'));
      const down = node('button', { type: 'button', className: 'button icon-button' }, icon('down'));

      const move = (by, button, other) => {
        const order = chartOrderKeys();
        const index = order.indexOf(element.chartId);
        const next = index + by;

        if (draft.busy || index < 0 || next < 0 || next >= order.length) return;

        const keyboard = button.matches(':focus-visible');
        moveChart(element.chartId, next, order);

        if (keyboard) queueMicrotask(() => {
          (button.disabled ? other : button).focus({ preventScroll: true });
        });
      };

      up.addEventListener('click', () => move(-1, up, down));
      down.addEventListener('click', () => move(1, down, up));
      element.append(dragGrip(), label, up, down);
    },
    update(row, element) {
      const [up, down] = element.querySelectorAll('button');

      element.chartId = row.id;
      element.dataset.orderKey = row.id;
      element.querySelector('.chart-picked-name').textContent = row.name;
      up.disabled = row.first;
      down.disabled = row.last;
      up.setAttribute('aria-label', `Move ${row.name} up`);
      down.setAttribute('aria-label', `Move ${row.name} down`);
    }
  }));

  return {
    dialog,
    dispose: () => { disposeSheet(dialog); group.dispose(); },
    open() {
      const charts = legend ? ui.chartRows.map(row => ({ id: row.key, name: row.label })) : data.book?.charts ?? [];

      if (charts.length < 2) return;

      legendChartId = ui.chartShownId;
      revision = data.book?.revision;
      expected = charts.map(chart => chart.id);
      Object.assign(draft, { error: '', announcement: '' });
      setRows(charts);
      showSheet(dialog);
      dialog.querySelector('.sheet-body').scrollTop = 0;
    }
  };
}

/**
 * Charts: a month's income and spending, and the chosen chart's tags as a donut and a list.
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createChartsView(notify) {
  const group = createCleanupGroup();
  const sheet = chartSheet(notify);
  const order = orderSheet(notify);
  const legendOrder = orderSheet(notify, true);
  const choices = node('div', { className: 'chart-choices', role: 'radiogroup', 'aria-label': 'Chart' });
  const rows = node('ul', { className: 'chart-rows' });
  const units = node('div', { className: 'segmented', role: 'radiogroup', 'aria-label': 'Period' });
  const periods = node('select', { 'data-bind': 'chartStart', 'aria-label': 'Jump to period' });
  // A view saved by another version of the app falls back to the donut.
  if (!['share', 'pace', 'bars'].includes(ui.chartView)) ui.chartView = 'share';

  const views = segmentedChoice('chart-view', 'Chart view', [['share', 'Share', 'charts'], ['pace', 'Pace', 'activity'], ['bars', 'Bars', 'bars']], ui.chartView, { bind: 'chartView' });
  const lines = svgNode('svg', { class: 'pace-lines', viewBox: '0 0 100 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const lastLine = svgNode('path', { class: 'pace-last' });
  const nowLine = svgNode('path', { class: 'pace-now' });
  const marker = svgNode('line', { class: 'pace-at', y1: '0', y2: '40' });
  const bars = node('div', { className: 'chart-bars', 'data-hidden': 'notBars' });

  views.classList.add('chart-views');
  lines.append(marker, lastLine, nowLine);

  // Tapping or dragging across the lines reads that day (or month) into the line above them.
  const pick = event => {
    const box = lines.getBoundingClientRect();

    ui.paceAt = Math.max(0, Math.round((event.clientX - box.left) / box.width * ui.paceSteps));
  };

  lines.addEventListener('pointerdown', pick);
  lines.addEventListener('pointermove', event => { if (event.buttons) pick(event); });

  const pace = node('div', { className: 'pace', role: 'img', 'data-aria-label': 'paceSummary', 'data-hidden': 'notPace' },
    node('p', { className: 'pace-readout' }, node('span', { className: 'pace-key', 'data-bind': 'paceNow' }), node('span', { className: 'pace-key then', 'data-bind': 'paceThen' })),
    lines,
    node('div', { className: 'pace-axis' }, node('span', { 'data-bind': 'paceFirst' }), node('span', { 'data-bind': 'paceLast' })));

  const donut = node('div', { className: 'donut', role: 'img', 'data-aria-label': 'chartSummary', 'data-hidden': 'notShare' },
    node('div', { className: 'donut-hole' }, node('strong', { 'data-bind': 'chartTotal' }), node('span', { 'data-bind': 'chartCaption' })));

  const summary = node('dl', { className: 'chart-totals' },
    node('div', {}, node('dt', { text: 'Received' }), node('dd', { 'data-bind': 'chartReceived' })),
    node('div', {}, node('dt', { text: 'Spent' }), node('dd', { 'data-bind': 'chartSpent' })),
    node('div', {}, node('dt', { text: 'Left' }), node('dd', { 'data-bind': 'chartNet', 'data-class-negative': 'chartNetNegative' })));

  const empty = emptyState('activity', 'No spending', 'Expenses you record in this period appear here.');

  empty.querySelector('p').setAttribute('data-bind', 'chartEmpty');

  const layout = node('div', { className: 'stack charts-view' },
    node('section', { className: 'panel chart-panel', 'aria-labelledby': 'chart-period' },
      node('h2', { id: 'chart-period', className: 'visually-hidden', 'data-bind': 'chartPeriodLabel' }),
      units,
      node('div', { className: 'period-stepper' },
        iconButton('Previous', 'back', 'chartPrevious', { 'data-disabled': 'chartAtEarliest' }),
        node('span', { className: 'select-shell' }, periods),
        iconButton('Next', 'chevron', 'chartNext', { 'data-disabled': 'chartAtLatest' })),
      summary,
      node('div', { className: 'chart-body', 'data-hidden': 'noCharts' },
        node('div', { className: 'chart-switcher' },
          node('div', { className: 'chart-strip' }, choices,
            node('button', { type: 'button', className: 'chart-new', 'data-onclick': 'newChart' }, icon('plus'), 'New')),
          node('button', { type: 'button', className: 'button ghost chart-order', 'data-onclick': 'orderCharts', 'data-hidden': 'cannotReorderCharts', 'aria-label': 'Reorder charts' }, icon('list'), 'Order')),
        node('div', { className: 'chart-actions' }, views,
          node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'openChart', 'aria-label': 'Show these transactions' }, icon('transactions'), 'List'),
          node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'editChart' }, icon('edit'), 'Edit')),
        node('div', { 'data-hidden': 'noSpending' },
          node('div', { className: 'chart-view' }, donut, pace, bars),
          node('div', { className: 'chart-legend-actions', 'data-hidden': 'cannotReorderRows' },
            node('small', { className: 'muted', text: 'Display order only' }),
            node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'orderRows', 'aria-label': 'Reorder chart rows' }, icon('list'), 'Order rows')),
          rows),
        node('div', { 'data-hidden': 'hasSpending' },
          empty)),
      node('div', { 'data-hidden': 'hasCharts' },
        emptyState('charts', 'No charts yet', 'See where each month went by tag, or pick tags in the order they should count.'),
        node('div', { className: 'empty-action' },
          node('button', { type: 'button', className: 'button primary', 'data-onclick': 'addAllTags' }, icon('plus'), 'All tags'),
          node('button', { type: 'button', className: 'button secondary', 'data-onclick': 'newChart' }, icon('plus'), 'New chart')))));

  Object.assign(ui, {
    chartPrevious: () => step(-1),
    chartNext: () => step(1),
    newChart: () => sheet.open(),
    orderCharts: () => order.open(),
    orderRows: () => legendOrder.open(),
    async addAllTags() {
      try {
        await actions.saveChart({ ...ALL_TAGS_CHART, tags: [] });
        ui.chartId = ALL_TAGS_CHART.id;
      } catch (failure) {
        notify(failure.message);
      }
    },
    openChart,
    editChart() {
      const charts = data.book?.charts ?? [];
      const chart = charts.find(item => item.id === ui.chartId) ?? charts[0];

      if (chart) sheet.open(chart);
    }
  });

  let tabSaving = false;
  const tabKeys = () => ui.chartChoices.map(choice => choice.value);
  group.add(dragOrder(choices, {
    keys: tabKeys, horizontal: true, enabled: () => !tabSaving,
    async move(key, next, expected) {
      const ids = movedOrder(tabKeys(), id => id, key, next, expected);

      if (!ids) return;

      tabSaving = true;
      const selected = ui.chartShownId;

      try {
        await actions.reorderCharts(ids, expected);
        ui.chartId = selected;
        notify('Chart order saved.');
      } catch (failure) {
        notify(failure.message, { error: true });
      } finally {
        tabSaving = false;
      }
    }
  }));

  let rowsSaving = false;
  const legendKeys = () => ui.chartRows.map(row => row.key);
  const legendContext = () => JSON.stringify([ui.chartShownId, ui.chartUnit, ui.chartStart, data.book?.revision]);
  group.add(dragOrder(rows, {
    keys: legendKeys, context: legendContext, enabled: () => !rowsSaving,
    async move(key, next, expected) {
      const keys = movedOrder(legendKeys(), id => id, key, next, expected);

      if (!keys) return;

      rowsSaving = true;
      try {
        await actions.reorderChartDisplay({ id: ui.chartShownId, keys, expected, revision: data.book?.revision });
        notify('Display order saved.');
      } catch (failure) {
        notify(failure.message, { error: true });
      } finally {
        rowsSaving = false;
      }
    }
  }));

  group.add(repeat(choices, ui, 'chartChoices', {
    key: choice => choice.value,
    element: 'label',
    create(choice, element) {
      const input = node('input', { type: 'radio', name: 'chart', value: choice.value });

      input.addEventListener('change', () => { ui.chartId = input.value; });
      element.append(input, dragGrip(), node('span', { className: 'chart-choice-label' }));
    },
    update(choice, element) {
      element.querySelector('input').checked = choice.selected;
      element.dataset.orderKey = choice.value;
      element.querySelector('.chart-choice-label').textContent = choice.label;
      element.classList.toggle('single-chart', ui.cannotReorderCharts);

      if (choice.selected) revealChip(element);
    }
  }));

  group.add(repeat(units, ui, 'chartUnitChoices', {
    key: choice => choice.value,
    element: 'label',
    create(choice, element) {
      const input = node('input', { type: 'radio', name: 'chart-unit', value: choice.value });

      input.addEventListener('change', () => chooseUnit(input.value));
      element.append(input, node('span', { text: choice.label }));
    },
    update(choice, element) {
      element.querySelector('input').checked = choice.selected;

      if (choice.selected) revealChip(element);
    }
  }));

  group.add(repeat(periods, ui, 'chartPeriodOptions', {
    key: option => option.value,
    element: 'option',
    create(option, element) {
      element.value = option.value;
    },
    update(option, element) {
      element.textContent = option.label;
    }
  }));

  // Options added after binding can leave the select showing another value; put the chosen period back.
  group.add(ui.$subscribe('chartPeriodOptions', () => queueMicrotask(() => { periods.value = ui.chartStart; })));

  group.add(repeat(rows, ui, 'chartRows', {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const open = node('button', { type: 'button', className: 'chart-row' },
        node('span', { className: 'chart-swatch', 'aria-hidden': 'true' }),
        node('span', { className: 'chart-row-name' }),
        node('span', { className: 'chart-row-share' }),
        node('strong', { className: 'chart-row-amount' }),
        icon('chevron'),
        node('span', { className: 'chart-bar', 'aria-hidden': 'true' }, node('span')));

      open.addEventListener('click', () => openRow(element.row));
      element.append(dragGrip(), open);
    },
    update(row, element) {
      element.row = row;
      element.dataset.orderKey = row.key;
      element.classList.toggle('single-chart', ui.cannotReorderRows);
      const open = element.querySelector('.chart-row');

      open.setAttribute('aria-label', `${row.label}, ${row.money}, ${row.share}. Show transactions`);
      element.style.setProperty('--swatch', row.color);
      element.querySelector('.chart-bar span').style.width = row.width;
      element.querySelector('.chart-row-name').textContent = row.label;
      element.querySelector('.chart-row-share').textContent = row.share;
      element.querySelector('.chart-row-amount').textContent = row.money;
    }
  }));

  group.add(repeat(bars, ui, 'chartBars', {
    key: bar => bar.from,
    element: 'div',
    create(bar, element) {
      element.className = 'bar';
      element.setAttribute('role', 'img');
      element.append(node('span', { className: 'bar-fill' }), node('span', { className: 'bar-label' }));
    },
    update(bar, element) {
      element.setAttribute('aria-label', bar.name);
      element.classList.toggle('current', bar.current);
      element.querySelector('.bar-fill').style.height = bar.height;
      element.querySelector('.bar-fill').style.background = bar.fill;
      element.querySelector('.bar-label').textContent = bar.label;
    }
  }));

  group.add(watch(ui, 'pacePath', path => nowLine.setAttribute('d', path)));
  group.add(watch(ui, 'paceLastPath', path => lastLine.setAttribute('d', path)));
  group.add(watch(ui, 'paceAtX', x => { marker.setAttribute('x1', x); marker.setAttribute('x2', x); }));
  group.add(watch(ui, 'chartGradient', gradient => donut.style.setProperty('--donut', gradient || 'none')));
  group.add(bindView(layout));
  // The sheet binds to its own draft store, so it joins the page only after the page's bindings exist.
  layout.append(sheet.dialog, order.dialog, legendOrder.dialog);
  group.add(() => sheet.dispose());
  group.add(() => order.dispose());
  group.add(() => legendOrder.dispose());

  return { layout, dispose: () => group.dispose() };
}
