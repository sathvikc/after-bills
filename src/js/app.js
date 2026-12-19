import { actions, refresh, ui, watchClock } from './state/store.js';
import { mountApp } from './ui/app-view.js';

const { notify } = mountApp();

watchClock();
// With a backup remote saved, each launch and return to the app sends what the last session could not and takes
// a newer backup made on another device.
void actions.loadRemotes().then(() => actions.watchRemotes(notify), () => {});
void refresh();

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
