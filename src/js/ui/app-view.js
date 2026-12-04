import { effect } from 'lume-js';
import { deriveScreen } from '../state/screen.js';
import { data, refresh, ui } from '../state/store.js';
import { icon } from './components.js';
import { createEditor } from './editor.js';
import { createChartsView } from './charts.js';
import { settingsView } from './settings.js';
import { createToast } from './toast.js';
import { bindView, createHomeView, createLedgerView } from './views.js';

const dark = matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'after-bills-theme:' + new URL('../../../', import.meta.url).pathname;

function route() {
  const hash = location.hash.slice(1);
  const filter = hash === 'upcoming' || hash === 'recurring' ? hash : 'activity';
  const page = hash === 'settings' || hash === 'charts' ? hash : ['ledger', 'activity', 'upcoming', 'recurring'].includes(hash) ? 'ledger' : 'home';

  return { page, filter };
}

function ledgerHash(filter) {
  return filter === 'activity' ? '#ledger' : `#${filter}`;
}

/**
 * Wire the shell, routing, theme and the current page to the stores.
 * @returns {{notify: ReturnType<typeof createToast>}}
 */
export function mountApp() {
  const heading = document.querySelector('#page-title');
  const view = document.querySelector('#view');
  const metadata = document.querySelector('meta[name="theme-color"]');
  const notify = createToast();
  const editor = createEditor(notify);
  let current;
  let navigated = false;

  Object.assign(ui, route(), {
    addEntry: () => editor.editEntry(),
    retryStorage: refresh,
    skipToContent(event) {
      event.preventDefault();
      heading.focus();
    },
    scrollTop: event => {
      if (event.currentTarget.dataset.page === ui.page) window.scrollTo(0, 0);
    }
  });

  for (const link of document.querySelectorAll('.nav-link')) link.prepend(icon(link.dataset.page));

  deriveScreen();
  bindView(document.querySelector('.site-header'));
  bindView(document.querySelector('.skip-link'));
  bindView(document.querySelector('#page-status'));

  function selectFilter(filter) {
    if (location.hash !== ledgerHash(filter)) history.replaceState(null, '', ledgerHash(filter));
  }

  /** A page is built when it opens and its bindings are disposed when it closes. */
  function mount(page) {
    current?.dispose?.();

    current = page === 'settings' ? settingsView(notify) : page === 'charts' ? createChartsView(notify)
      : page === 'ledger' ? createLedgerView(editor, selectFilter, notify) : createHomeView(editor, notify);

    view.replaceChildren(current.layout);
  }

  window.addEventListener('hashchange', () => {
    const { page, filter } = route();

    if (page === 'ledger') ui.filter = filter;
    if (page === ui.page) return;

    navigated = true;
    ui.page = page;
  });

  // Mount the page once the ledger is readable and again whenever the route changes. Explicit
  // dependencies keep the reads a new page makes while it binds from re-running this effect.
  effect(() => {
    const page = ui.page;

    document.title = page === 'home' ? 'After Bills' : `${ui.pageTitle} · After Bills`;
    heading.classList.toggle('visually-hidden', page === 'home');

    if (!data.ledger) {
      if (current) view.replaceChildren();

      current?.dispose?.();
      current = undefined;

      return;
    }

    if (current?.page !== page) {
      mount(page);
      current.page = page;
    }

    // After a route change, focus the new page's heading once it exists; the first load keeps focus.
    if (navigated) {
      navigated = false;
      (page === 'home' ? document.querySelector('#balance-label') ?? heading : heading).focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }

  }, [[ui, 'page', 'pageTitle'], [data, 'ledger']]);

  function applyTheme() {
    const root = document.documentElement;
    const theme = data.ledger?.settings.theme ?? root.dataset.theme ?? 'system';
    const darkTheme = theme === 'dark' || (theme === 'system' && dark.matches);

    if (data.ledger && theme !== root.dataset.theme) {
      try { localStorage.setItem(themeKey, theme); } catch { /* IndexedDB remains authoritative. */ }
    }

    root.dataset.theme = theme;
    root.dataset.resolvedTheme = darkTheme ? 'dark' : 'light';
    metadata.content = darkTheme ? '#1a231e' : '#fcfaf4';
  }

  effect(applyTheme);
  dark.addEventListener('change', applyTheme);

  return { notify };
}
