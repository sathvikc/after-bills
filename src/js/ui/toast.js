import { repeat } from 'lume-js/addons';
import { ui } from '../state/store.js';
import { button, icon, node } from './components.js';
import { bindView } from './views.js';

/**
 * A single toast that announces each message to assistive technology. Its text, symbol, error style
 * and actions are bound to `ui`; this module keeps only the timers, focus and the popover layer.
 * @returns {(message: string, options?: {error?: boolean, persistent?: boolean, actions?: {label: string, run: () => void}[]}) => void}
 */
export function createToast() {
  const toast = document.querySelector('#app-toast');
  const supportsPopover = typeof toast.showPopover === 'function';
  let timer;
  let origin;
  let persistent = false;
  let nextFrame;
  let delay = 4500;
  let generation = 0;

  if (supportsPopover) toast.setAttribute('popover', 'manual');

  // SVG elements have no hidden property, so each symbol sits in a span that bindDom can hide.
  document.querySelector('#toast-symbol').append(
    node('span', { 'data-hidden': 'toastError' }, icon('check')), node('span', { 'data-hidden': 'toastOk' }, icon('warning')));

  document.querySelector('#dismiss-toast').append(icon('close'));

  function close() {
    clearTimeout(timer);
    cancelAnimationFrame(nextFrame);

    if (toast.contains(document.activeElement)) {
      const target = origin?.isConnected ? origin : document.querySelector('.nav-link[aria-current]');

      target?.focus({ preventScroll: true });
    }
    if (supportsPopover && !toast.hidden) toast.hidePopover();

    toast.hidden = true;
    ui.toastAnnouncement = '';
  }

  function scheduleClose() {
    clearTimeout(timer);

    if (!persistent && !toast.matches(':hover') && !toast.contains(document.activeElement)) {
      timer = setTimeout(close, delay);
    }
  }

  ui.dismissToast = close;

  repeat('#toast-actions', ui, 'toastActions', {
    key: action => action.key,
    create(action, element) {
      element.append(button(action.label, () => {
        close();
        element.action.run();
      }, { className: 'secondary small' }));
    },
    update(action, element) {
      element.action = action;
    }
  });

  bindView(document.querySelector('#toast-region'));
  toast.addEventListener('pointerenter', () => clearTimeout(timer));
  toast.addEventListener('pointerleave', scheduleClose);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => queueMicrotask(scheduleClose));

  /** Errors and persistent toasts stay until dismissed. A toast with actions stays longer. */
  return function notify(message, { error = false, persistent: keep = false, actions = [] } = {}) {
    if (!toast.contains(document.activeElement)) origin = document.activeElement;

    persistent = error || keep;
    delay = actions.length ? 8000 : 4500;
    generation += 1;
    ui.toastActions = actions.map(({ label, run }) => ({ key: `${generation}:${label}`, label, run }));
    ui.noToastActions = !actions.length;
    ui.toastError = error;
    ui.toastOk = !error;
    ui.toastText = message;
    ui.toastAnnouncement = '';

    if (toast.hidden) {
      toast.hidden = false;

      if (supportsPopover) toast.showPopover();
    }

    cancelAnimationFrame(nextFrame);

    nextFrame = requestAnimationFrame(() => {
      if (typeof document.ariaNotify === 'function') document.ariaNotify(message);
      else ui.toastAnnouncement = message;
    });

    scheduleClose();
  };
}
