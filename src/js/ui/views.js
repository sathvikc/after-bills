import { formatMoney } from '../domain/money.js';
import { actions, ui } from '../state/store.js';
import { button, dateLabel, emptyState, entryName, entryRows, icon, node, panel } from './components.js';
import { settingsView } from './settings.js';

function link(text, href, withArrow = true) {
  return node('a', { className: 'text-link', href }, text, withArrow ? icon('arrow') : null);
}

function amountCard(label, amount, symbol, currency, style) {
  return node('section', { className: 'amount-card' },
    node('span', { className: `tile ${style}` }, icon(symbol)),
    node('div', {}, node('h2', { text: label }), node('strong', { text: formatMoney(amount, currency) })));
}

function hero(view, currency, today) {
  const cutoff = dateLabel(view.through, today);
  return node('section', { className: 'balance-hero', 'aria-labelledby': 'balance-label' },
    node('div', { className: 'balance-content' },
      node('h2', { id: 'balance-label', text: 'Available to spend' }),
      node('p', { className: `hero-amount${view.available < 0n ? ' shortfall' : ''}`, text: formatMoney(view.available, currency) }),
      node('p', { className: 'hero-caption', text: view.hasPayday ? `After bills through your next payday, ${cutoff}.` : `After bills due through ${cutoff}.` })),
    node('div', { className: 'horizon' },
      node('span', { className: 'horizon-icon' }, icon('upcoming')),
      node('div', {},
        node('span', { className: 'horizon-label', text: view.hasPayday ? 'Next payday' : 'Spending window' }),
        node('strong', { text: view.hasPayday ? cutoff : 'Next 30 days' }))));
}

function billOutlook(view, context) {
  const { today } = context;
  const upcoming = view.outstanding.slice(0, 3);
  return panel('Bill outlook', node('div', { className: 'panel-body outlook-body' },
    node('p', { className: 'muted outlook-date', text: `Bills due through ${dateLabel(view.through, today)}` }),
    upcoming.length ? entryRows(upcoming, { ...context, scheduled: true, compact: true })
      : emptyState('upcoming', 'No bills in this window', 'Scheduled bills will show up here before they’re due.'),
    !view.hasPayday ? link('Set next payday', '#settings') : null
  ), link('Upcoming', '#upcoming'), 'outlook-panel');
}

function overview(editor) {
  const summary = node('div', { className: 'summary' });
  const activity = node('div', { className: 'activity-body' });
  const outlook = node('div');
  const search = node('input', {
    type: 'search', placeholder: 'Search activity', 'aria-label': 'Search activity', value: ui.search
  });
  search.addEventListener('input', () => { ui.search = search.value; });
  const searchBox = node('div', { className: 'search-box' }, icon('search'), search);
  const layout = node('div', { className: 'stack' }, summary,
    node('div', { className: 'overview-grid' }, panel('Activity', activity, searchBox, 'activity-panel'), outlook));
  return {
    layout,
    update(ledger, view, today) {
      const { currency } = ledger.settings;
      const context = { currency, today, editor };
      summary.replaceChildren(hero(view, currency, today),
        node('div', { className: 'metrics' },
          amountCard('Cash balance', view.cash, 'wallet', currency, 'income'),
          amountCard('Reserved for bills', view.reserved, 'reserve', currency, 'reserve')));
      search.disabled = !view.history.length && !view.searching;
      activity.replaceChildren(view.history.length ? entryRows(view.history, context) : emptyState('activity',
        view.searching ? 'No matching entries' : 'No activity yet',
        view.searching ? 'Try another description, category, or date.' : 'Add an expense or income to start your ledger.'));
      outlook.replaceChildren(billOutlook(view, context));
    }
  };
}

function upcoming(editor) {
  const layout = node('div', { className: 'stack' });
  return {
    layout,
    update(ledger, view, today) {
      const context = { currency: ledger.settings.currency, today, editor, scheduled: true };
      const groups = [
        ['Overdue', view.pending.filter(entry => entry.date < today)],
        ['Scheduled', view.pending.filter(entry => entry.date >= today)]
      ];
      const content = groups.filter(([, entries]) => entries.length).map(([title, entries]) =>
        panel(title, entryRows(entries, context)));
      if (!content.length) content.push(panel('Scheduled',
        emptyState('upcoming', 'Nothing scheduled', 'Add an entry with a future date or create a recurring schedule.')));
      layout.replaceChildren(...content);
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

function recurring(editor) {
  const layout = node('div', { className: 'stack' });
  const add = button('Add schedule', () => editor.editSchedule());
  return {
    layout,
    update(ledger, view, today) {
      const schedules = [...ledger.schedules].sort((a, b) =>
        Number(a.paused) - Number(b.paused) || entryName(a).localeCompare(entryName(b)));
      const content = schedules.length
        ? node('ul', { className: 'item-list' }, ...schedules.map(schedule => scheduleRow(schedule, ledger.settings.currency, today, editor)))
        : emptyState('recurring', 'No recurring schedules', 'Create a weekly or monthly schedule for regular bills or income.');
      layout.replaceChildren(panel('Schedules', content, add));
    }
  };
}

export function createView(page, editor) {
  switch (page) {
    case 'upcoming': return upcoming(editor);
    case 'recurring': return recurring(editor);
    case 'settings': return settingsView();
    default: return overview(editor);
  }
}
