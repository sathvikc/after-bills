import { APP_VERSION } from './shell.js';
import { actions, data, refresh, ui, watchClock } from './state/store.js';
import { mountApp } from './ui/app-view.js';

// TEMPORARY launch log, to trace why some iPhone launches stay blank for seconds. Remove this block, the
// `launches` and `resumes` ui keys in store.js and launchLogFile() in components.js once the cause is found.
// Each visible launch keeps its navigation timing, when this code started, when the book was read and the first
// frame after it; each return from the background keeps how long it was hidden and how long the next frame took.
// The last few of each stay on this device and leave it only in the file written next to an exported backup.
const bootAt = performance.now();
const visibleAtBoot = document.visibilityState === 'visible';
const controlledAtBoot = Boolean(navigator.serviceWorker?.controller);
const { notify } = mountApp();
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
const ms = value => Math.round(value ?? 0);

watchClock();
// With a backup remote saved, each launch and return to the app sends what the last session could not and takes
// a newer backup made on another device.
void actions.loadRemotes().then(() => actions.watchRemotes(notify), () => {});
void refresh().then(async () => {
  const dataAt = performance.now();

  if (!visibleAtBoot) return;

  await nextFrame();
  const page = performance.getEntriesByType('navigation')[0] ?? {};
  // The slowest files of this launch, to see whether one module or stylesheet held the page up.
  const files = [...performance.getEntriesByType('resource')].sort((a, b) => b.responseEnd - a.responseEnd).slice(0, 5)
    .map(file => ({ path: new URL(file.name).pathname, start: ms(file.startTime), end: ms(file.responseEnd), bytes: file.transferSize ?? null }));

  ui.launches = [...ui.launches, {
    at: Date.now(),
    version: APP_VERSION,
    navigation: page.type ?? null,
    controlled: controlledAtBoot,
    standalone: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    workerStart: ms(page.workerStart),
    fetchStart: ms(page.fetchStart),
    responseStart: ms(page.responseStart),
    responseEnd: ms(page.responseEnd),
    domInteractive: ms(page.domInteractive),
    boot: ms(bootAt),
    bookRead: ms(dataAt),
    firstFrame: ms(performance.now()),
    transactions: data.book?.transactions.length ?? null,
    files
  }].slice(-10);
});

let hiddenAt = document.visibilityState === 'hidden' ? performance.now() : null;

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = performance.now();

    return;
  }

  if (hiddenAt === null) return;

  const shownAt = performance.now();
  const hiddenFor = shownAt - hiddenAt;

  hiddenAt = null;
  await nextFrame();
  ui.resumes = [...ui.resumes, { at: Date.now(), hiddenFor: ms(hiddenFor), firstFrame: ms(performance.now() - shownAt) }].slice(-20);
});

// A page restored from the back-forward cache never runs the code above again.
addEventListener('pageshow', event => {
  if (event.persisted) ui.resumes = [...ui.resumes, { at: Date.now(), restored: true }].slice(-20);
});

/** How often a return to the app may ask the server for a new version. */
const UPDATE_CHECK_MS = 10 * 60 * 1000;

/**
 * A new version waits until every window closes unless the user chooses to reload now. An app on the Home Screen is
 * rarely closed, so it would keep running the old version for days: each return to the app also looks for a new
 * version, and one that is waiting takes over while the app is in the background with no sheet open, so the app
 * comes back on it without losing anything typed.
 */
function offerUpdate(registration) {
  const ready = () => Boolean(registration.waiting && navigator.serviceWorker.controller);
  const activate = () => registration.waiting?.postMessage('activate-update');
  // In the background with no sheet open, nothing on screen can be lost, so the new version takes over at once.
  const quiet = () => document.visibilityState === 'hidden' && !document.querySelector('dialog[open]');
  const offer = () => {
    if (!ready()) return;
    if (quiet()) {
      activate();

      return;
    }

    notify('A new version is ready.', { persistent: true, actions: [{ label: 'Reload', run: activate }] });
  };
  let checkedAt = Date.now();

  offer();

  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', offer);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (ready() && quiet()) activate();

      return;
    }

    if (Date.now() - checkedAt < UPDATE_CHECK_MS) return;

    checkedAt = Date.now();
    registration.update().catch(() => {});
  });
}

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;

    reloading = true;
    location.reload();
  });

  navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { type: 'module', updateViaCache: 'none' })
    .then(offerUpdate)
    .catch(() => { ui.offlineError = 'Offline access could not be enabled. Your data can still be saved on this device.'; });
} else {
  ui.offlineError = 'This browser cannot enable offline access.';
}
