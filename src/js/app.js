import { refresh, ui, watchClock } from './state/store.js';
import { mountApp } from './ui/app-view.js';

mountApp();
watchClock();
void refresh();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { type: 'module', updateViaCache: 'none' })
    .catch(() => { ui.offlineError = 'Offline access could not be enabled. Your ledger can still be saved on this device.'; });
} else {
  ui.offlineError = 'This browser cannot enable offline access.';
}
