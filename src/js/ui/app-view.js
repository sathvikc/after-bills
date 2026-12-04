import { effect } from 'lume-js';
import { deriveLedger } from '../domain/ledger.js';
import { data, refresh, ui } from '../state/store.js';
import { button, icon, node } from './components.js';
import { createEditor } from './editor.js';
import { settingsView } from './settings.js';
import { createToast } from './toast.js';
import { createHomeView, createLedgerView } from './views.js';

const dark = matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'after-bills-theme:' + new URL('../../../', import.meta.url).pathname;

function route() {
  const hash = location.hash.slice(1);
  const filter = hash === 'upcoming' || hash === 'recurring' ? hash : 'activity';
  const page = hash === 'settings' ? 'settings' : ['ledger', 'activity', 'upcoming', 'recurring'].includes(hash) ? 'ledger' : 'home';

  return { page, filter };
}

function ledgerHash(filter) {
  return filter === 'activity' ? '#ledger' : `#${filter}`;
}

/**
 * Wire navigation, theme and the current view to the stores.
 * @returns {{notify: ReturnType<typeof createToast>}}
 */
export function mountApp() {
  const heading = document.querySelector('#page-title');
  const view = document.querySelector('#view');
  const add = document.querySelector('#add-entry');
  const links = [...document.querySelectorAll('.nav-link')];
  const storageError = document.querySelector('#storage-error');
  const offlineError = document.querySelector('#offline-error');
  const metadata = document.querySelector('meta[name="theme-color"]');
  const notify = createToast();
  const editor = createEditor(notify);
  let activePage = route().page;
  let current;
  let ledger, today, dashboard;

  ui.filter = route().filter;

  for (const link of links) {
    link.prepend(icon(link.dataset.page));

    link.addEventListener('click', () => {
      if (link.dataset.page === activePage) window.scrollTo(0, 0);
    });
  }

  add.addEventListener('click', () => editor.editEntry());

  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    heading.focus();
  });

  function selectFilter(filter) {
    ui.filter = filter;
    history.replaceState(null, '', ledgerHash(filter));
  }

  function renderPage() {
    const titles = { home: 'Home', ledger: 'Ledger', settings: 'Settings' };

    heading.textContent = titles[activePage];
    heading.classList.toggle('visually-hidden', activePage === 'home');
    document.title = activePage === 'home' ? 'After Bills' : `${titles[activePage]} · After Bills`;

    for (const link of links) {
      if (link.dataset.page === activePage) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }

    current = undefined;

    if (!ledger) return;
    if (activePage === 'settings') current = settingsView(notify);
    else if (activePage === 'ledger') current = createLedgerView(editor, selectFilter, notify);
    else current = createHomeView(editor);

    view.replaceChildren(current.layout);
  }

  function applyTheme() {
    const root = document.documentElement;
    const theme = ledger?.settings.theme ?? root.dataset.theme ?? 'system';
    const darkTheme = theme === 'dark' || (theme === 'system' && dark.matches);

    if (ledger && theme !== root.dataset.theme) {
      try { localStorage.setItem(themeKey, theme); } catch { /* IndexedDB remains authoritative. */ }
    }

    root.dataset.theme = theme;
    root.dataset.resolvedTheme = darkTheme ? 'dark' : 'light';
    metadata.content = darkTheme ? '#1a231e' : '#fcfaf4';
  }

  dark.addEventListener('change', applyTheme);

  window.addEventListener('hashchange', () => {
    const { page, filter } = route();

    if (page === 'ledger') ui.filter = filter;
    if (page === activePage) return;

    activePage = page;
    renderPage();
    current?.update(ledger, dashboard, today, ui.filter, ui.search, ui.activityKind, ui.tag);
    (page === 'home' ? document.querySelector('#balance-label') ?? heading : heading).focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });

  renderPage();

  effect(() => {
    const nextLedger = data.ledger;
    const nextToday = ui.today;
    const filter = ui.filter;
    const search = ui.search;
    const kind = ui.activityKind;
    const tag = ui.tag;
    const dataChanged = nextLedger?.revision !== ledger?.revision || nextToday !== today;

    ledger = nextLedger;
    today = nextToday;
    applyTheme();
    add.disabled = !ledger;

    if (!ledger) {
      if (current) view.replaceChildren();

      current = undefined;

      return;
    }
    if (dataChanged || !dashboard) dashboard = deriveLedger(ledger, today);
    if (!current) renderPage();

    current.update(ledger, dashboard, today, filter, search, kind, tag);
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

  return { notify };
}
