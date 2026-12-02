import { refresh, ui, watchClock } from './state/store.js';
import { mountApp } from './ui/app-view.js';

const { notify } = mountApp();

watchClock();
void refresh();

/** A new version waits until every window closes unless the user chooses to reload now. */
function offerUpdate(registration) {
  const offer = () => {
    if (registration.waiting && navigator.serviceWorker.controller) {
      notify('A new version is ready.', {
        persistent: true, actions: [{ label: 'Reload', run: () => registration.waiting?.postMessage('activate-update') }]
      });
    }
  };

  offer();

  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', offer);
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
    .catch(() => { ui.offlineError = 'Offline access could not be enabled. Your ledger can still be saved on this device.'; });
} else {
  ui.offlineError = 'This browser cannot enable offline access.';
}
