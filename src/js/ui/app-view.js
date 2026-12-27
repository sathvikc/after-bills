import { effect } from 'lume-js';
import { watch } from 'lume-js/addons';
import { deriveScreen } from '../state/screen.js';
import { data, lock, refresh, ui } from '../state/store.js';
import { icon } from './components.js';
import { createToast } from './toast.js';
import { bindView, createHomeView } from './views.js';

const dark = matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'after-bills-theme:' + new URL('../../../', import.meta.url).pathname;

function route() {
  const hash = location.hash.slice(1);
  const filter = ['upcoming', 'recurring', 'changes'].includes(hash) ? hash : 'activity';
  const page = hash === 'settings' || hash === 'charts' ? hash : ['transactions', 'activity', 'upcoming', 'recurring', 'changes'].includes(hash) ? 'transactions' : 'home';

  return { page, filter };
}

function transactionsHash(filter) {
  return filter === 'activity' ? '#transactions' : `#${filter}`;
}

const pageModules = {
  transactions: () => import('./transactions.js'),
  charts: () => import('./charts.js'),
  settings: () => import('./settings.js')
};

/**
 * The editor sheet loads on first use. Calls made before it arrives wait for it and then run.
 * @param {ReturnType<typeof createToast>} notify
 */
function lazyEditor(notify) {
  let loaded;

  const load = () => loaded ??= import('./editor.js').then(({ createEditor }) => createEditor(notify)).catch(error => {
    loaded = undefined;

    throw error;
  });

  const open = name => (...args) => load().then(editor => editor[name](...args)).catch(() => {
    notify('The form could not be opened. Check your connection and try again.', { error: true });
  });

  return {
    editTransaction: open('editTransaction'), addIncome: open('addIncome'), settle: open('settle'), skip: open('skip'), editSchedule: open('editSchedule'),
    preload: () => void load().catch(() => {})
  };
}

/**
 * The lock screen: a modal dialog, so it covers open sheets too, shown whenever `ui.locked` is set. The device is asked
 * at once when the app opens or returns locked; a browser that wants a tap first leaves the Unlock button for it.
 */
function mountLock() {
  const dialog = document.querySelector('#lock-screen');
  const tryUnlock = () => lock.unlock({ automatic: true });

  // First, so a short trip to the background lifts the cover before the listener below asks the device.
  lock.watch();
  const [locked, erase] = dialog.querySelectorAll('.lock-symbol');

  locked.append(icon('lock'));
  erase.append(icon('warning'));
  dialog.addEventListener('cancel', event => event.preventDefault());

  Object.assign(ui, {
    unlockApp: () => void lock.unlock().catch(() => {}),
    showLockHelp: () => { ui.lockHelp = true; },
    hideLockHelp: () => { ui.lockHelp = false; },
    async eraseDevice() {
      await lock.eraseDevice();
      location.reload();
    }
  });

  bindView(dialog);

  watch(ui, 'locked', locked => {
    if (locked && !dialog.open) dialog.showModal();
    if (!locked && dialog.open) dialog.close();

    if (!locked) ui.lockHelp = false;
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ui.locked) void tryUnlock();
  });

  if (ui.locked) void tryUnlock();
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
  const editor = lazyEditor(notify);
  let current;
  let navigated = false;
  let mounting = 0;
  let warmed = false;

  Object.assign(ui, route(), {
    addTransaction: () => editor.editTransaction(),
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

  mountLock();

  deriveScreen();
  bindView(document.querySelector('.site-header'));
  bindView(document.querySelector('.skip-link'));
  bindView(document.querySelector('#page-status'));

  function selectFilter(filter) {
    if (location.hash !== transactionsHash(filter)) history.replaceState(null, '', transactionsHash(filter));
  }

  /** A page is built when it opens and its bindings are disposed when it closes. Its code loads first, so the swap itself is synchronous. */
  async function mount(page) {
    const ticket = ++mounting;
    const module = await pageModules[page]?.();

    if (ticket !== mounting || !data.book || ui.page !== page) return;

    current?.dispose?.();

    current = page === 'settings' ? module.settingsView(notify) : page === 'charts' ? module.createChartsView(notify)
      : page === 'transactions' ? module.createTransactionsView(editor, selectFilter) : createHomeView(editor, notify);

    current.page = page;
    view.replaceChildren(current.layout);

    // After a route change, focus the new page's heading once it exists; the first load keeps focus.
    if (navigated) {
      navigated = false;
      (page === 'home' ? document.querySelector('#balance-label') ?? heading : heading).focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }

    if (!warmed) {
      warmed = true;
      setTimeout(() => {
        editor.preload();
        for (const load of Object.values(pageModules)) void load().catch(() => {});
      }, 2000);
    }
  }

  window.addEventListener('hashchange', () => {
    const { page, filter } = route();

    if (page === 'transactions') ui.filter = filter;
    if (page === ui.page) return;

    navigated = true;
    ui.page = page;
  });

  // Mount the page once the book is readable and again whenever the route changes. Explicit
  // dependencies keep the reads a new page makes while it binds from re-running this effect.
  effect(() => {
    const page = ui.page;

    document.title = page === 'home' ? 'After Bills' : `${ui.pageTitle} · After Bills`;
    heading.classList.toggle('visually-hidden', page === 'home');

    if (!data.book) {
      mounting++;

      if (current) view.replaceChildren();

      current?.dispose?.();
      current = undefined;

      return;
    }

    if (current?.page !== page) void mount(page);
  }, [[ui, 'page', 'pageTitle'], [data, 'book']]);

  function applyTheme() {
    const root = document.documentElement;
    const theme = data.book?.settings.theme ?? root.dataset.theme ?? 'system';
    const darkTheme = theme === 'dark' || (theme === 'system' && dark.matches);

    if (data.book && theme !== root.dataset.theme) {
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
