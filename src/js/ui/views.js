import { formatMoney, moneyInput, parseMoney } from '../domain/money.js';
import { frequencies, ledgerTags, tagKey } from '../domain/records.js';
import { actions, hideSetup, ui } from '../state/store.js';
import { groupByMonth, searchRecords } from '../state/view-state.js';
import { button, categoryDetail, dateLabel, emptyState, entryName, entryRows, icon, node, panel, segmentedChoice, selection, tagDetail } from './components.js';

const filters = [
  ['activity', 'Activity'],
  ['upcoming', 'Upcoming'],
  ['recurring', 'Recurring']
];

function balanceMetric(label, amount, currency) {
  return node('div', { className: 'balance-metric' },
    node('dt', { text: label }), node('dd', { text: formatMoney(amount, currency) }));
}

/** Say how short the cash is, how many bills cause it, and where to review them. */
function shortfallNote(view, currency, today) {
  const bills = view.pending.filter(entry => entry.kind === 'expense' && entry.date <= view.through).length;
  const count = bills === 1 ? '1 bill is due' : `${bills} bills are due`;

  return node('p', { className: 'shortfall-note' },
    `Short ${formatMoney(-view.available, currency)} before ${dateLabel(view.through, today)}. ${count}. `,
    node('a', { href: '#upcoming', text: 'Review bills' }));
}

/** Without a paycheck the window is a flat 30 days; say so and offer the fix. The setup card covers this until hidden. */
function paydayHint(view, editor) {
  if (view.hasPayday || !ui.setupHidden) return null;

  const add = button('Add paycheck', () => editor.addPaycheck(), { className: 'payday-hint-action' });

  return node('p', { className: 'payday-hint' }, 'No payday set, so bills are reserved 30 days ahead. ', add);
}

function balanceSummary(view, currency, today, editor) {
  const cutoff = dateLabel(view.through, today);
  const short = view.available < 0n;

  return node('section', { className: 'balance-summary', 'aria-labelledby': 'balance-label' },
    node('div', {},
      node('h2', { id: 'balance-label', text: 'Available to spend', tabindex: '-1' }),
      node('p', { className: `hero-amount${short ? ' shortfall' : ''}`, text: formatMoney(view.available, currency) }),
      node('p', { className: 'balance-caption', text: view.hasPayday ? `After bills through payday, ${cutoff}` : `After bills due through ${cutoff}` }),
      paydayHint(view, editor), short ? shortfallNote(view, currency, today) : null),
    node('dl', { className: 'balance-metrics' },
      balanceMetric('Cash balance', view.cash, currency),
      balanceMetric('Reserved for bills', view.reserved, currency)));
}

function setupStep(done, title, text, action) {
  return node('li', { className: `setup-step${done ? ' done' : ''}` },
    node('span', { className: 'setup-mark', 'aria-hidden': 'true' }, done ? icon('check') : null),
    node('div', { className: 'setup-text' },
      node('strong', {}, title, done ? node('span', { className: 'visually-hidden', text: ' (done)' }) : null),
      node('p', { className: 'muted', text }), done ? null : action));
}

/** The cash on hand step saves the opening balance in place, as Settings does. */
function cashForm(settings) {
  const input = node('input', {
    inputmode: 'decimal', placeholder: moneyInput(0, settings.currency), maxlength: 24, required: true,
    'aria-label': `Cash you have now (${settings.currency})`
  });

  const error = node('p', { className: 'setup-error', role: 'alert', hidden: true });
  const save = node('button', { type: 'submit', className: 'button primary small', text: 'Save' });
  const form = node('form', { className: 'setup-cash' }, input, save, error);

  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;

    try {
      const openingBalance = parseMoney(input.value, settings.currency, { signed: true });

      await actions.changeSettings({ ...settings, openingBalance }, settings);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      save.disabled = false;
    }
  });

  return form;
}

/**
 * First-run steps: cash on hand, the paycheck and the bills already owed. The card leaves once all
 * three are done or the user hides it.
 */
function setupCard(ledger, view, editor) {
  const cash = ledger.settings.openingBalance !== 0;
  const bills = ledger.schedules.some(item => item.kind === 'expense') || view.pending.some(entry => entry.kind === 'expense');

  if (ui.setupHidden || (cash && view.hasPayday && bills)) return null;

  const card = panel('Set up After Bills', node('ol', { className: 'setup-steps' },
    setupStep(cash, 'Enter the cash you have now',
      'The money in the account you spend from today. Leave out credit limits and pay you have not received.',
      cashForm(ledger.settings)),
    setupStep(view.hasPayday, 'Add your paycheck',
      'A repeating income marked as your paycheck. Bills are then reserved until payday.',
      button('Add paycheck', () => editor.addPaycheck(), { className: 'secondary small' })),
    setupStep(bills, 'Add the bills you already owe',
      'Loan payments, subscriptions and card balances, on their due dates. Choose a repeat for the ones that come back.',
      button('Add a bill', () => editor.editEntry(), { className: 'secondary small' }))
  ), {
    className: 'setup-panel',
    action: button('Hide', () => {
      hideSetup();
      card.remove();
      document.querySelector('.balance-caption')?.after(paydayHint(view, editor) ?? '');
      document.querySelector('#balance-label')?.focus();
    }, { className: 'ghost small' })
  });

  return card;
}

function filterActivity(entries, kind) {
  return kind === 'all' ? entries : entries.filter(entry => entry.kind === kind);
}

function withTag(records, tag) {
  return tag ? records.filter(record => (record.tags ?? []).some(item => tagKey(item) === tag)) : records;
}

/** A tag picker that appears once any record has a tag. Its values are case-insensitive tag keys. */
function tagFilter() {
  const select = selection('tag', [['', 'All tags']], '');
  let shown = '';

  select.addEventListener('change', () => { ui.tag = select.value; });

  const layout = node('label', { className: 'tag-filter' },
    node('span', { className: 'visually-hidden', text: 'Filter by tag' }), node('span', { className: 'select-shell' }, select));

  return {
    layout,
    update(tags, active) {
      const signature = JSON.stringify(tags);

      if (signature !== shown) {
        shown = signature;
        select.replaceChildren(...[['', 'All tags'], ...tags.map(tag => [tagKey(tag), `#${tag}`])].map(([value, text]) =>
          node('option', { value, text })));
      }

      select.value = active;
      layout.hidden = !tags.length;
    }
  };
}

function activityFilter() {
  const layout = segmentedChoice('activity-kind', 'Filter activity by type', [
    ['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']
  ], ui.activityKind);

  layout.classList.add('activity-filter');
  const controls = [...layout.querySelectorAll('input')];

  layout.addEventListener('change', event => { ui.activityKind = event.target.value; });

  return {
    layout,
    select(kind) {
      for (const control of controls) control.checked = control.value === kind;
    }
  };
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

/**
 * Home: the balance card, recent activity and upcoming bills.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 */
export function createHomeView(editor) {
  const summary = node('div', { className: 'home-summary' });
  const setup = node('div', { className: 'home-setup' });
  const upcoming = node('div');
  const activity = node('div');
  const activityLink = node('a', { href: '#ledger', className: 'quiet-link' }, 'View ledger', icon('chevron'));

  const activityPanel = panel('Activity', node('div', {},
    activity, node('div', { className: 'activity-footer' }, activityLink)), { className: 'activity-panel' });

  const layout = node('div', { className: 'home-view' }, summary, setup, activityPanel, upcoming);
  let previous;

  return {
    layout,
    update(ledger, view, today) {
      if (view === previous) return;

      previous = view;
      const { currency } = ledger.settings;

      summary.replaceChildren(balanceSummary(view, currency, today, editor));
      setup.replaceChildren(...[setupCard(ledger, view, editor)].filter(Boolean));
      upcoming.replaceChildren(previewBills(view, currency, today));
      const recent = view.history.slice(0, 3);

      if (activity.contains(document.activeElement)) activityLink.focus({ preventScroll: true });

      activity.replaceChildren(recent.length ? entryRows(recent, { currency, today, editor })
        : node('p', { className: 'muted panel-body preview-empty', text: 'Your latest entries will appear here.' }));
    }
  };
}

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A month of activity under a heading with what was spent and received in it. */
function monthGroup({ month, spent, received, entries }, context) {
  const { currency } = context;

  const totals = [
    spent ? `${formatMoney(spent, currency)} spent` : null,
    received ? `${formatMoney(received, currency)} received` : null
  ].filter(Boolean).join(' · ');

  return node('section', { className: 'ledger-group' },
    node('h2', { className: 'month-heading' },
      node('span', { text: monthLabel.format(new Date(`${month}-01`)) }),
      node('span', { className: 'month-totals', text: totals })),
    entryRows(entries, context));
}

function scheduleRow(schedule, currency, today, editor, notify) {
  const income = schedule.kind === 'income';
  const ended = Boolean(schedule.endsOn && schedule.endsOn < today);
  const status = ended ? 'Ended' : schedule.paused ? 'Paused' : 'Active';

  const pause = button(schedule.paused ? 'Resume' : 'Pause', async () => {
    pause.disabled = true;

    try {
      await actions.changeSchedule({
        ...schedule, currency, expectedVersion: schedule.version, paused: !schedule.paused
      });

      notify(schedule.paused ? 'Schedule resumed.' : 'Schedule paused.');
    } catch (failure) {
      notify(failure.message, { error: true });
    } finally {
      pause.disabled = false;
    }
  }, { className: 'secondary small' });

  const edit = button('Edit', () => editor.editSchedule(schedule), { className: 'ghost small' });

  edit.setAttribute('aria-label', `Edit schedule for ${entryName(schedule)}`);
  pause.setAttribute('aria-label', `${pause.textContent} schedule for ${entryName(schedule)}`);
  const frequency = frequencies.find(([value]) => value === schedule.frequency)[1];

  const dates = schedule.endsOn
    ? `Through ${dateLabel(schedule.endsOn, today)}` : `From ${dateLabel(schedule.anchor, today)}`;

  const detail = [frequency, schedule.paycheck && 'Paycheck', categoryDetail(schedule), tagDetail(schedule), dates].filter(Boolean).join(' · ');

  return node('li', { className: 'item-row schedule-row' },
    node('span', { className: `tile ${income ? 'income' : 'expense'}` }, icon('recurring')),
    node('div', { className: 'item-label' },
      node('strong', { text: entryName(schedule) }),
      node('p', { className: 'muted item-detail', text: detail }),
      node('span', { className: `badge${status === 'Active' ? ' active' : ''}`, text: status })),
    node('strong', { className: 'item-amount', text: formatMoney(schedule.amount, currency) }),
    node('div', { className: 'row-actions' }, ended ? null : pause, edit));
}

function ledgerResults(ledger, view, context, filter, search, kind, tag) {
  const { currency, today, editor, notify } = context;

  switch (filter) {
    case 'upcoming': {
      const items = searchRecords(withTag(view.pending, tag), search);

      const groups = [
        ['Overdue', items.filter(entry => entry.date < today)],
        ['Scheduled', items.filter(entry => entry.date >= today)]
      ];

      return [
        items.length,
        ...groups.filter(([, entries]) => entries.length).map(([title, entries]) =>
          node('section', { className: 'ledger-group' }, node('h2', { text: title }),
            entryRows(entries, { ...context, scheduled: true }))),
        !items.length ? emptyState('upcoming', 'Nothing upcoming', 'Entries with future dates appear here.') : null
      ];
    }

    case 'recurring': {
      const schedules = [...searchRecords(withTag(ledger.schedules, tag), search)].sort((a, b) =>
        Number(a.paused) - Number(b.paused) || entryName(a).localeCompare(entryName(b)));

      return [schedules.length, schedules.length
        ? node('ul', { className: 'item-list' }, ...schedules.map(schedule => scheduleRow(schedule, currency, today, editor, notify)))
        : emptyState('recurring', 'No recurring schedules', 'Choose a repeat option when you add an entry.')];
    }

    default: {
      const entries = searchRecords(withTag(filterActivity(view.history, kind), tag), search);

      return [entries.length, ...(entries.length
        ? groupByMonth(entries).map(group => monthGroup(group, context))
        : [emptyState('activity', 'No activity yet', kind === 'all' ? 'Add an expense or income to start your ledger.'
          : kind === 'income' ? 'No income has been recorded.' : 'No expenses have been recorded.')])];
    }
  }
}

/**
 * Ledger: search with Activity, Upcoming and Recurring filters, a type toggle and a tag filter.
 * @param {ReturnType<typeof import('./editor.js').createEditor>} editor
 * @param {(filter: string) => void} selectFilter
 * @param {ReturnType<typeof import('./toast.js').createToast>} notify
 */
export function createLedgerView(editor, selectFilter, notify) {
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

  const typeFilter = activityFilter();
  const tags = tagFilter();

  const listing = node('section', { className: 'panel ledger-panel', 'aria-label': 'Ledger entries' },
    node('div', { className: 'ledger-tools' }, searchBox, filterGroup, typeFilter.layout, tags.layout), status, results);

  const layout = node('div', { className: 'ledger-view' }, listing);
  let previous, lastFilter, lastQuery, lastKind, lastTag;

  return {
    layout,
    update(ledger, view, today, filter, query, kind, tag) {
      if (view === previous && filter === lastFilter && query === lastQuery && kind === lastKind && tag === lastTag) return;

      previous = view;
      lastFilter = filter;
      lastQuery = query;
      lastKind = kind;
      lastTag = tag;
      const known = ledgerTags(ledger);
      const active = known.some(item => tagKey(item) === tag) ? tag : '';

      tags.update(known, active);
      typeFilter.layout.hidden = filter !== 'activity';
      typeFilter.select(kind);

      if (search.value !== query) search.value = query;

      for (const [value, choice] of choices) choice.setAttribute('aria-pressed', String(value === filter));
      const context = { currency: ledger.settings.currency, today, editor, notify };
      const [count, ...content] = ledgerResults(ledger, view, context, filter, query, kind, active);

      if (results.contains(document.activeElement)) {
        choices.find(([value]) => value === filter)[1].focus({ preventScroll: true });
      }

      results.replaceChildren(...(!count && (query.trim() || active)
        ? [emptyState('search', 'No matching entries', active ? 'Try a different search or tag.' : 'Try a different search.')]
        : content.filter(Boolean)));

      status.textContent = count === 1 ? '1 result' : `${count} results`;
    }
  };
}
