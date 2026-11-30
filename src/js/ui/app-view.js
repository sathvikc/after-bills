import { effect } from 'lume-js';
import { data, refresh, ui } from '../state/store.js';
import { dashboardState } from '../state/view-state.js';
import { button, icon, node } from './components.js';
import { createEditor } from './editor.js';
import { createView } from './views.js';

const pages = {
  overview: 'Overview',
  upcoming: 'Upcoming',
  recurring: 'Recurring',
  settings: 'Settings'
};
const dateline = new Intl.DateTimeFormat(undefined, {
  weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC'
});
const dark = matchMedia('(prefers-color-scheme: dark)');

function pageFromHash() {
  const name = location.hash.slice(1);
  return Object.hasOwn(pages, name) ? name : 'overview';
}

export function mountApp() {
  const navigation = document.querySelector('#navigation');
  const pageTitle = document.querySelector('#page-title');
  const view = document.querySelector('#view');
  const todayLabel = document.querySelector('#dateline');
  const add = document.querySelector('#add-entry');
  const storageError = document.querySelector('#storage-error');
  const offlineError = document.querySelector('#offline-error');
  const metadata = document.querySelector('meta[name="theme-color"]');
  const editor = createEditor();
  let activePage = pageFromHash();
  let current;
  let ledger, today, search;
  let dashboard;

  const anchors = Object.entries(pages).map(([page, label]) =>
    node('a', { href: `#${page}`, className: 'nav-link' }, icon(page), node('span', { text: label })));
  navigation.append(...anchors);
  add.addEventListener('click', () => editor.editEntry());
  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    document.querySelector('#main').focus();
  });

  function renderPage() {
    pageTitle.textContent = pages[activePage];
    document.title = activePage === 'overview' ? 'After Bills' : `${pages[activePage]} · After Bills`;
    for (const anchor of anchors) {
      if (anchor.hash === `#${activePage}`) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    }
    if (!ledger) return;
    current = createView(activePage, editor);
    view.replaceChildren(current.layout);
    updatePage();
  }

  function updatePage() {
    current.update(ledger, dashboard, today);
  }

  function applyTheme() {
    const theme = ledger?.settings.theme ?? 'system';
    const darkTheme = theme === 'dark' || (theme === 'system' && dark.matches);
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.resolvedTheme = darkTheme ? 'dark' : 'light';
    metadata.content = darkTheme ? '#151c18' : '#f5f6f0';
  }

  dark.addEventListener('change', applyTheme);
  window.addEventListener('hashchange', () => {
    if (location.hash === '#main') return;
    const page = pageFromHash();
    if (page === activePage) return;
    activePage = page;
    renderPage();
    pageTitle.setAttribute('tabindex', '-1');
    pageTitle.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
  renderPage();

  effect(() => {
    const nextLedger = data.ledger;
    const nextToday = ui.today;
    const nextSearch = ui.search;
    const ledgerChanged = nextLedger?.revision !== ledger?.revision;
    const dayChanged = nextToday !== today;
    const searchChanged = nextSearch !== search;
    ledger = nextLedger;
    today = nextToday;
    search = nextSearch;
    todayLabel.textContent = dateline.format(new Date(today));
    applyTheme();
    add.disabled = !ledger;
    if (!ledger) {
      if (current) view.replaceChildren();
      current = undefined;
      return;
    }
    if (!ledgerChanged && !dayChanged && !searchChanged) return;
    dashboard = dashboardState(ledger, today, search);
    if (!current) renderPage();
    else updatePage();
  });

  const retry = button('Retry storage', refresh, { className: 'secondary small' });
  effect(() => {
    const message = ui.storageError;
    storageError.hidden = !message;
    if (message) storageError.replaceChildren(node('span', { text: message }), retry);
    if (message && !data.ledger) view.replaceChildren();
  });
  effect(() => {
    const message = ui.offlineError;
    offlineError.textContent = message;
    offlineError.hidden = !message;
  });
}
