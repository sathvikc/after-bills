import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { on } from 'lume-js/handlers';
import { ALL_TAGS_CHART, chartOrder, MAX_CHART_NAME, spendingTags, usualTagOrder } from '../domain/charts.js';
import { periodEnd, periodStart, stepPeriod } from '../domain/dates.js';
import { tagKey } from '../domain/records.js';
import { seriesColor } from '../state/palette.js';
import { actions, data, ui } from '../state/store.js';
import { CHART_ROW } from '../state/view-state.js';
import { closeOnBackdrop, emptyState, icon, node, segmentedChoice } from './components.js';
import { bindView } from './views.js';

/**
 * Open Transactions on the expenses for the chart's period with these tags ticked in the Tags filter; none means every expense.
 * @param {string[]} tags Tag filter values (tag keys, UNTAGGED or CHART_ROW).
 */
function openInTransactions(tags) {
  const [year, month] = ui.chartStart.split('-');

  Object.assign(ui, { filter: 'activity', activityKind: 'expense', tags, search: '', transactionsYear: year, transactionsMonth: ui.chartUnit === 'month' ? month : '' });
  location.hash = '#transactions';
}

/** Open Transactions on exactly the expenses one row counted, so the list adds up to the amount it showed. */
function openRow(row) {
  const chart = data.book?.charts.find(item => item.id === ui.chartShownId);

  if (!chart) return;

  ui.chartRow = { chartId: chart.id, key: row.key, label: `${row.label} in ${chart.name}` };
  openInTransactions([CHART_ROW]);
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

/** The whole chart in Transactions: a chart of only its picked tags ticks them all; the others cover every expense. */
function openChart() {
  const chart = data.book?.charts.find(item => item.id === ui.chartShownId);

  openInTransactions(chart?.rest === 'hide' ? chart.tags.map(tagKey) : []);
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

/** The sheet that names a chart and orders its tags. Its draft lives in its own store until Save. */
function chartSheet(notify) {
  const draft = state({
    id: '', name: '', picked: /** @type {string[]} */ ([]), hidden: /** @type {string[]} */ ([]), rest: 'other', title: '', isNew: true, noDelete: true, error: '', noError: true, busy: false,
    pickedRows: [], availableRows: [], pickHint: '', noPickHint: false, tagsLabel: '', tagsHint: ''
  });

  const picked = node('ol', { className: 'chart-picked' });
  const available = node('div', { className: 'tag-suggestions' });

  const dialog = node('dialog', { className: 'sheet', 'aria-labelledby': 'chart-sheet-title' },
    node('form', { method: 'dialog', 'data-onsubmit': 'save' },
      node('div', { className: 'sheet-header' },
        node('h2', { id: 'chart-sheet-title', 'data-bind': 'title' }),
        iconButton('Close', 'close', 'close')),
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
          node('p', { className: 'muted', 'data-bind': 'pickHint', 'data-hidden': 'noPickHint' }),
          available)),
      node('p', { className: 'notice danger', role: 'alert', hidden: true, 'data-hidden': 'noError', 'data-bind': 'error' }),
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
    } finally {
      draft.busy = false;
    }
  }

  Object.assign(draft, {
    close: () => dialog.close(),
    save(event) {
      event.preventDefault();
      const everyTag = draft.rest === 'tags';
      // Showing every tag, the whole order on screen is saved, so it never shifts as you add transactions.
      const chart = { id: draft.id, name: draft.name, tags: everyTag ? draft.pickedRows.map(row => row.tag) : draft.picked, rest: draft.rest, hidden: everyTag ? draft.hidden : [] };

      run(async () => {
        await actions.saveChart(chart);
        ui.chartId = chart.id;
      }, 'Chart saved.');
    },
    remove: () => run(() => actions.deleteChart(draft.id), 'Chart deleted.')
  });

  const group = createCleanupGroup();

  closeOnBackdrop(dialog, () => !draft.busy);
  group.add(bindDom(dialog, draft, { immediate: true, handlers: [on('click', 'submit')] }));

  group.add(effect(() => {
    const tags = data.book ? (draft.rest === 'tags' ? usualTagOrder(data.book) : spendingTags(data.book)) : [];
    const chosen = new Set(draft.picked.map(tagKey));
    const everyTag = draft.rest === 'tags';
    // Showing every tag, the list is the chart's whole counting order: the saved order, then new tags in your usual order.
    const order = chartOrder({ tags: draft.picked, rest: draft.rest, hidden: draft.hidden }, tags);

    draft.pickedRows = order.map((tag, index) => ({ key: tagKey(tag), tag, index, first: index === 0, last: index === order.length - 1 }));
    draft.availableRows = (everyTag ? draft.hidden : tags.filter(tag => !chosen.has(tagKey(tag)))).map(tag => ({ key: tagKey(tag), tag }));
    draft.tagsLabel = everyTag ? 'Counting order' : 'Picked tags, in order';
    draft.tagsHint = everyTag
      ? 'An expense with several tags counts toward the one highest here. ✕ hides a tag: its expenses count toward their next tag, or Other when they have no other tag.'
      : 'An expense with several of these tags counts toward the one highest here.';
    draft.pickHint = everyTag ? 'Hidden. Tap a tag to show it again:' : draft.picked.length ? 'Tap to add more:' : 'Tap tags to add them:';
    draft.noPickHint = everyTag && !draft.hidden.length;
  }));

  // Editing the draft clears a stale error.
  group.add(watch(draft, 'picked', () => { draft.error = ''; }, { immediate: false }));
  group.add(watch(draft, 'rest', () => { draft.error = ''; }, { immediate: false }));
  group.add(watch(draft, 'error', error => { draft.noError = !error; }));

  group.add(repeat(picked, draft, 'pickedRows', {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      // Moving works on the order shown; everything down to the moved rows becomes your own order and is saved.
      const move = by => {
        const tags = draft.pickedRows.map(item => item.tag);
        const index = tags.indexOf(element.tag);

        [tags[index], tags[index + by]] = [tags[index + by], tags[index]];
        draft.picked = tags;
      };

      const up = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move up' }, icon('up'));
      const down = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move down' }, icon('down'));
      const remove = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Remove' }, icon('close'));

      up.addEventListener('click', () => move(-1));
      down.addEventListener('click', () => move(1));
      remove.addEventListener('click', () => {
        if (draft.rest === 'tags') draft.hidden = [...draft.hidden, element.tag];

        draft.picked = draft.picked.filter(tag => tag !== element.tag);
      });
      element.append(node('span', { className: 'chart-swatch' }), node('span', { className: 'chart-picked-name' }), up, down, remove);
    },
    update(row, element) {
      const [up, down, remove] = element.querySelectorAll('button');

      element.tag = row.tag;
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
      element.addEventListener('click', () => {
        if (draft.rest === 'tags') draft.hidden = draft.hidden.filter(tag => tag !== element.tag);
        else draft.picked = [...draft.picked, element.tag];
      });
    },
    update(row, element) {
      element.tag = row.tag;
      element.textContent = `#${row.tag}`;
    }
  }));

  return {
    dialog,
    dispose: () => group.dispose(),
    /** @param {{id: string, name: string, tags: string[]}} [chart] */
    open(chart) {
      Object.assign(draft, chart
        ? { id: chart.id, name: chart.name, picked: [...chart.tags], hidden: [...(chart.hidden ?? [])], rest: chart.rest, title: 'Edit chart', isNew: false, noDelete: chart.id === ALL_TAGS_CHART.id }
        : { id: crypto.randomUUID(), name: '', picked: [], hidden: [], rest: 'other', title: 'New chart', isNew: true, noDelete: true });
      draft.error = '';
      dialog.showModal();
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
        node('div', { className: 'chart-strip' }, choices,
          node('button', { type: 'button', className: 'chart-new', 'data-onclick': 'newChart' }, icon('plus'), 'New')),
        node('div', { className: 'chart-actions' }, views,
          node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'openChart', 'aria-label': 'Show these transactions' }, icon('transactions'), 'List'),
          node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'editChart' }, icon('edit'), 'Edit')),
        node('div', { 'data-hidden': 'noSpending' }, node('div', { className: 'chart-view' }, donut, pace, bars), rows),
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

  group.add(repeat(choices, ui, 'chartChoices', {
    key: choice => choice.value,
    element: 'label',
    create(choice, element) {
      const input = node('input', { type: 'radio', name: 'chart', value: choice.value });

      input.addEventListener('change', () => { ui.chartId = input.value; });
      element.append(input, node('span'));
    },
    update(choice, element) {
      element.querySelector('input').checked = choice.selected;

      if (choice.selected) revealChip(element);
      element.querySelector('span').textContent = choice.label;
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
      element.append(open);
    },
    update(row, element) {
      element.row = row;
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
  layout.append(sheet.dialog);
  group.add(() => sheet.dispose());

  return { layout, dispose: () => group.dispose() };
}
