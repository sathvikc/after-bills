import { bindDom, effect, state } from 'lume-js';
import { createCleanupGroup, repeat, watch } from 'lume-js/addons';
import { on } from 'lume-js/handlers';
import { MAX_CHART_NAME, MAX_CHART_TAGS } from '../domain/charts.js';
import { ledgerTags, tagKey } from '../domain/records.js';
import { actions, data, ui } from '../state/store.js';
import { emptyState, icon, node } from './components.js';
import { bindView } from './views.js';

// Short names keep both selects readable between the arrows on a phone.
const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(2026, index, 1)));

/** Step the chosen month, or the year when the whole year is shown. */
function step(by) {
  const year = Number(ui.chartYear);

  if (!ui.chartMonth) {
    ui.chartYear = String(year + by);

    return;
  }

  const date = new Date(year, Number(ui.chartMonth) - 1 + by, 1);

  ui.chartYear = String(date.getFullYear());
  ui.chartMonth = String(date.getMonth() + 1).padStart(2, '0');
}

function iconButton(label, symbol, handler, attributes = {}) {
  return node('button', { type: 'button', className: 'button icon-button', 'aria-label': label, 'data-onclick': handler, ...attributes }, icon(symbol));
}

/** The sheet that names a chart and orders its tags. Its draft lives in its own store until Save. */
function chartSheet(notify) {
  const draft = state({
    id: '', name: '', picked: /** @type {string[]} */ ([]), title: '', isNew: true, error: '', noError: true, busy: false,
    pickedRows: [], availableRows: [], full: false, pickHint: ''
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
        node('div', { className: 'field', role: 'group', 'aria-labelledby': 'chart-tags-label' },
          node('span', { id: 'chart-tags-label', text: 'Tags, in order' }),
          node('small', { className: 'muted', text: 'An entry counts toward the first tag here that it carries. Spending with none of them shows as Other.' }),
          picked,
          node('p', { className: 'muted', 'data-hidden': 'full', 'data-bind': 'pickHint' }),
          available)),
      node('p', { className: 'notice danger', role: 'alert', hidden: true, 'data-hidden': 'noError', 'data-bind': 'error' }),
      node('div', { className: 'sheet-actions' },
        node('button', { type: 'button', className: 'button ghost remove-action', 'data-hidden': 'isNew', 'data-onclick': 'remove', 'data-disabled': 'busy', text: 'Delete' }),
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
      const chart = { id: draft.id, name: draft.name, tags: draft.picked };

      run(async () => {
        await actions.saveChart(chart);
        ui.chartId = chart.id;
      }, 'Chart saved.');
    },
    remove: () => run(() => actions.deleteChart(draft.id), 'Chart deleted.')
  });

  const group = createCleanupGroup();

  group.add(bindDom(dialog, draft, { immediate: true, handlers: [on('click', 'submit')] }));

  group.add(effect(() => {
    const tags = data.ledger ? ledgerTags(data.ledger) : [];
    const chosen = new Set(draft.picked.map(tagKey));
    const full = draft.picked.length >= MAX_CHART_TAGS;

    draft.pickedRows = draft.picked.map((tag, index) => ({ key: tagKey(tag), tag, first: index === 0, last: index === draft.picked.length - 1 }));
    draft.availableRows = full ? [] : tags.filter(tag => !chosen.has(tagKey(tag))).map(tag => ({ key: tagKey(tag), tag }));
    draft.full = full;
    draft.pickHint = draft.picked.length ? 'Tap to add more:' : 'Tap tags to add them:';
  }));

  // Editing the draft clears a stale error.
  group.add(watch(draft, 'picked', () => { draft.error = ''; }, { immediate: false }));
  group.add(watch(draft, 'error', error => { draft.noError = !error; }));

  group.add(repeat(picked, draft, 'pickedRows', {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      const move = by => {
        const tags = [...draft.picked];
        const index = tags.indexOf(element.tag);

        [tags[index], tags[index + by]] = [tags[index + by], tags[index]];
        draft.picked = tags;
      };

      const up = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move up' }, icon('up'));
      const down = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Move down' }, icon('down'));
      const remove = node('button', { type: 'button', className: 'button icon-button small', 'aria-label': 'Remove' }, icon('close'));

      up.addEventListener('click', () => move(-1));
      down.addEventListener('click', () => move(1));
      remove.addEventListener('click', () => { draft.picked = draft.picked.filter(tag => tag !== element.tag); });
      element.append(node('span', { className: 'chart-swatch' }), node('span', { className: 'chart-picked-name' }), up, down, remove);
    },
    update(row, element) {
      const index = draft.picked.indexOf(row.tag);
      const [up, down, remove] = element.querySelectorAll('button');

      element.tag = row.tag;
      element.querySelector('.chart-swatch').style.setProperty('--swatch', `var(--series-${index + 1})`);
      element.querySelector('.chart-picked-name').textContent = `#${row.tag}`;
      up.disabled = row.first;
      down.disabled = row.last;
      for (const [button, verb] of [[up, 'up'], [down, 'down'], [remove, 'Remove']]) {
        button.setAttribute('aria-label', verb === 'Remove' ? `Remove #${row.tag}` : `Move #${row.tag} ${verb}`);
      }
    }
  }));

  group.add(repeat(available, draft, 'availableRows', {
    key: row => row.key,
    element: 'button',
    create(row, element) {
      element.type = 'button';
      element.className = 'button tag-suggestion';
      element.addEventListener('click', () => { draft.picked = [...draft.picked, element.tag]; });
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
        ? { id: chart.id, name: chart.name, picked: [...chart.tags], title: 'Edit chart', isNew: false }
        : { id: crypto.randomUUID(), name: '', picked: [], title: 'New chart', isNew: true });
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
  const years = node('select', { 'data-bind': 'chartYear', 'aria-label': 'Year' });
  const donut = node('div', { className: 'donut', role: 'img', 'data-aria-label': 'chartSummary' },
    node('div', { className: 'donut-hole' }, node('strong', { 'data-bind': 'chartSpent' }), node('span', { text: 'spent' })));

  const summary = node('dl', { className: 'chart-totals' },
    node('div', {}, node('dt', { text: 'Received' }), node('dd', { 'data-bind': 'chartReceived' })),
    node('div', {}, node('dt', { text: 'Spent' }), node('dd', { 'data-bind': 'chartSpent' })),
    node('div', {}, node('dt', { text: 'Left' }), node('dd', { 'data-bind': 'chartNet', 'data-class-negative': 'chartNetNegative' })));

  const layout = node('div', { className: 'stack charts-view' },
    node('section', { className: 'panel chart-panel', 'aria-labelledby': 'chart-month' },
      node('h2', { id: 'chart-month', className: 'visually-hidden', 'data-bind': 'chartMonthLabel' }),
      node('div', { className: 'month-switcher' },
        iconButton('Previous', 'back', 'chartPrevious'),
        node('div', { className: 'period-filter' },
          node('span', { className: 'select-shell' }, years),
          node('span', { className: 'select-shell' }, node('select', { 'data-bind': 'chartMonth', 'aria-label': 'Month' },
            node('option', { value: '', text: 'Full year' }),
            ...monthNames.map((name, index) => node('option', { value: String(index + 1).padStart(2, '0'), text: name }))))),
        iconButton('Next', 'chevron', 'chartNext', { 'data-disabled': 'chartAtLatest' })),
      summary,
      node('div', { className: 'chart-body', 'data-hidden': 'noCharts' },
        node('div', { className: 'chart-toolbar' }, node('div', { 'data-hidden': 'singleChart' }, choices),
          node('div', { className: 'chart-actions' },
            node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'editChart' }, icon('edit'), 'Edit'),
            node('button', { type: 'button', className: 'button ghost small', 'data-onclick': 'newChart' }, icon('plus'), 'New'))),
        node('div', { 'data-hidden': 'noSpending' }, donut, rows),
        node('div', { 'data-hidden': 'hasSpending' },
          emptyState('activity', 'No spending', 'Expenses you record in this period appear here.'))),
      node('div', { 'data-hidden': 'hasCharts' },
        emptyState('charts', 'No charts yet', 'Pick tags in the order they should count, and see where each month went.'),
        node('div', { className: 'empty-action' },
          node('button', { type: 'button', className: 'button primary', 'data-onclick': 'newChart' }, icon('plus'), 'New chart')))));

  Object.assign(ui, {
    chartPrevious: () => step(-1),
    chartNext: () => step(1),
    newChart: () => sheet.open(),
    editChart() {
      const charts = data.ledger?.charts ?? [];

      sheet.open(charts.find(chart => chart.id === ui.chartId) ?? charts[0]);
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
      element.querySelector('span').textContent = choice.label;
    }
  }));

  group.add(repeat(years, ui, 'chartYearOptions', {
    key: option => option.value,
    element: 'option',
    create(option, element) {
      element.value = option.value;
      element.textContent = option.label;
    }
  }));

  // Options added after binding can leave the select showing another value; put the chosen year back.
  group.add(ui.$subscribe('chartYearOptions', () => queueMicrotask(() => { years.value = ui.chartYear; })));

  group.add(repeat(rows, ui, 'chartRows', {
    key: row => row.key,
    element: 'li',
    create(row, element) {
      element.append(
        node('span', { className: 'chart-swatch', 'aria-hidden': 'true' }),
        node('span', { className: 'chart-row-name' }),
        node('span', { className: 'chart-row-share' }),
        node('strong', { className: 'chart-row-amount' }),
        node('span', { className: 'chart-bar', 'aria-hidden': 'true' }, node('span')));
    },
    update(row, element) {
      element.style.setProperty('--swatch', row.color);
      element.querySelector('.chart-bar span').style.width = row.width;
      element.querySelector('.chart-row-name').textContent = row.label;
      element.querySelector('.chart-row-share').textContent = row.share;
      element.querySelector('.chart-row-amount').textContent = row.money;
    }
  }));

  group.add(watch(ui, 'chartGradient', gradient => donut.style.setProperty('--donut', gradient || 'none')));
  group.add(bindView(layout));
  // The sheet binds to its own draft store, so it joins the page only after the page's bindings exist.
  layout.append(sheet.dialog);
  group.add(() => sheet.dispose());

  return { layout, dispose: () => group.dispose() };
}
