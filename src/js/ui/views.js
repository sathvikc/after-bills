import { formatMoney } from '../domain/money.js';
import { actions, ui } from '../state/store.js';
import { searchRecords } from '../state/view-state.js';
import { button, dateLabel, emptyState, entryName, entryRows, icon, node, panel } from './components.js';

const filters = [
  ['activity', 'Activity'],
  ['upcoming', 'Upcoming'],
  ['recurring', 'Recurring']
];

function amountCard(label, amount, symbol, currency, style) {
  return node('div', { className: 'amount-card' },
    node('span', { className: `tile ${style}` }, icon(symbol)),
    node('div', {}, node('p', { className: 'metric-label', text: label }), node('strong', { text: formatMoney(amount, currency) })));
}

function balanceSummary(view, currency, today) {
  const cutoff = dateLabel(view.through, today);
  const paydayText = view.hasPayday ? `Payday · ${cutoff}` : 'Set payday';
  return node('section', { className: 'balance-summary', 'aria-labelledby': 'balance-label' },
    node('div', { className: 'balance-content' },
      node('h2', { id: 'balance-label', text: 'Available to spend', tabindex: '-1' }),
      node('p', { className: `hero-amount${view.available < 0n ? ' shortfall' : ''}`, text: formatMoney(view.available, currency) }),
      node('p', { className: 'balance-caption', text: view.hasPayday ? 'After bills through your next payday' : `After bills due through ${cutoff}` })),
    node('a', { className: 'payday-link', href: '#settings',
      'aria-label': view.hasPayday ? `Payday ${cutoff}. Open payday settings` : paydayText },
      icon('upcoming'), paydayText, icon('chevron')));
}

function previewBills(view, currency, today) {
  const bills = view.pending.filter(entry => entry.kind === 'expense').slice(0, 3);
  const link = node('a', { href: '#upcoming', className: 'quiet-link', 'aria-label': 'View upcoming entries' }, 'View all', icon('chevron'));
  const list = bills.length ? node('ul', { className: 'item-list bill-preview' }, ...bills.map(entry =>
    node('li', { className: 'preview-row' },
      node('div', { className: 'item-label' },
        node('strong', { text: entryName(entry) }),
        node('p', { className: 'muted item-detail', text: entry.date < today ? `Overdue · ${dateLabel(entry.date, today)}` : dateLabel(entry.date, today) })),
      node('strong', { className: 'item-amount', text: formatMoney(entry.amount, currency) }))))
    : node('p', { className: 'muted panel-body preview-empty', text: 'No unpaid bills scheduled.' });
  return panel('Upcoming bills', list, { action: link, className: 'preview-panel' });
}

export function createHomeView(editor) {
  const layout = node('div', { className: 'home-view' });
  let previous;
  return {
    layout,
    update(ledger, view, today) {
      if (view === previous) return;
      const { currency } = ledger.settings;
      const recent = view.history.slice(0, 3);
      const activityLink = node('a', { href: '#ledger', className: 'quiet-link', 'aria-label': 'View all activity' }, 'View all', icon('chevron'));
      const activity = recent.length ? entryRows(recent, { currency, today, editor })
        : node('p', { className: 'muted panel-body preview-empty', text: 'Your latest entries will appear here.' });
      layout.replaceChildren(
        balanceSummary(view, currency, today),
        node('div', { className: 'metrics' },
          amountCard('Cash balance', view.cash, 'wallet', currency, 'income'),
          amountCard('Reserved for bills', view.reserved, 'reserve', currency, 'reserve')),
        previewBills(view, currency, today),
        panel('Recent activity', activity, { action: activityLink, className: 'preview-panel' })
      );
      previous = view;
    }
  };
}

function scheduleRow(schedule, currency, today, editor) {
  const income = schedule.kind === 'income';
  const status = schedule.paused ? 'Paused' : 'Active';
  const error = node('p', { className: 'error-text', role: 'alert', hidden: true });
  const pause = button(schedule.paused ? 'Resume' : 'Pause', async () => {
    pause.disabled = true;
    error.hidden = true;
    try {
      await actions.changeSchedule({
        ...schedule, currency, expectedVersion: schedule.version, paused: !schedule.paused
      });
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      pause.disabled = false;
    }
  }, { className: 'secondary small' });
  const edit = button('Edit', () => editor.editSchedule(schedule), { className: 'ghost small' });
  edit.setAttribute('aria-label', `Edit schedule for ${entryName(schedule)}`);
  pause.setAttribute('aria-label', `${pause.textContent} schedule for ${entryName(schedule)}`);
  const frequency = schedule.frequency === 'weekly' ? 'Weekly' : 'Monthly';
  return node('li', { className: 'item-row schedule-row' },
    node('span', { className: `tile ${income ? 'income' : 'expense'}` }, icon('recurring')),
    node('div', { className: 'item-label' },
      node('strong', { text: entryName(schedule) }),
      node('p', { className: 'muted item-detail', text: `${frequency} · From ${dateLabel(schedule.anchor, today)}` }),
      node('span', { className: `badge${schedule.paused ? '' : ' active'}`, text: status })),
    node('strong', { className: 'item-amount', text: formatMoney(schedule.amount, currency) }),
    node('div', { className: 'row-actions' }, pause, edit), error);
}

function ledgerResults(ledger, view, context, filter, search) {
  const { currency, today, editor } = context;
  switch (filter) {
    case 'upcoming': {
      const items = searchRecords(view.pending, search);
      const groups = [
        ['Overdue', items.filter(entry => entry.date < today)],
        ['Scheduled', items.filter(entry => entry.date >= today)]
      ];
      return [
        items.length,
        ...groups.filter(([, entries]) => entries.length).map(([title, entries]) =>
          node('section', { className: 'ledger-group' }, node('h3', { text: title }),
            entryRows(entries, { ...context, scheduled: true }))),
        !items.length ? emptyState('upcoming', 'Nothing upcoming', 'Entries with future dates appear here.') : null
      ];
    }
    case 'recurring': {
      const schedules = [...searchRecords(ledger.schedules, search)].sort((a, b) =>
        Number(a.paused) - Number(b.paused) || entryName(a).localeCompare(entryName(b)));
      return [schedules.length, schedules.length
        ? node('ul', { className: 'item-list' }, ...schedules.map(schedule => scheduleRow(schedule, currency, today, editor)))
        : emptyState('recurring', 'No recurring schedules', 'Choose a repeat option when you add an entry.')];
    }
    default: {
      const entries = searchRecords(view.history, search);
      return [entries.length, entries.length
        ? entryRows(entries, context)
        : emptyState('activity', 'No activity yet', 'Add an expense or income to start your ledger.')];
    }
  }
}

export function createLedgerView(editor, selectFilter) {
  const results = node('div', { id: 'ledger-results' });
  const status = node('p', { className: 'visually-hidden', role: 'status' });
  const search = node('input', {
    type: 'search', placeholder: 'Search ledger', 'aria-label': 'Search ledger', value: ui.search
  });
  search.addEventListener('input', () => { ui.search = search.value; });
  const searchBox = node('div', { className: 'search-box' }, icon('search'), search);
  const choices = filters.map(([value, label]) => [
    value, button(label, () => selectFilter(value), { className: 'filter-button' })
  ]);
  for (const [, choice] of choices) choice.setAttribute('aria-controls', results.id);
  const filterGroup = node('div', { className: 'ledger-filters', role: 'group', 'aria-label': 'Filter ledger' },
    ...choices.map(([, choice]) => choice));
  const listing = node('section', { className: 'panel ledger-panel', 'aria-label': 'Ledger entries' },
    node('div', { className: 'ledger-tools' }, searchBox, filterGroup), status, results);
  const layout = node('div', { className: 'ledger-view' }, listing);
  let previous, lastFilter, lastQuery;
  return {
    layout,
    update(ledger, view, today, filter, query) {
      if (view === previous && filter === lastFilter && query === lastQuery) return;
      previous = view;
      lastFilter = filter;
      lastQuery = query;
      if (search.value !== query) search.value = query;
      for (const [value, choice] of choices) choice.setAttribute('aria-pressed', String(value === filter));
      const context = { currency: ledger.settings.currency, today, editor };
      const [count, ...content] = ledgerResults(ledger, view, context, filter, query);
      if (results.contains(document.activeElement)) {
        choices.find(([value]) => value === filter)[1].focus({ preventScroll: true });
      }
      results.replaceChildren(...(!count && query.trim()
        ? [emptyState('search', 'No matching entries', 'Try a different search.')]
        : content.filter(Boolean)));
      status.textContent = count === 1 ? '1 result' : `${count} results`;
    }
  };
}
