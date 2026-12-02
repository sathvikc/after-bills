import { button, icon } from './components.js';

/**
 * A single toast that announces each message to assistive technology.
 * @returns {(message: string, options?: {error?: boolean, persistent?: boolean, actions?: {label: string, run: () => void}[]}) => void}
 */
export function createToast() {
  const toast = document.querySelector('#app-toast');
  const symbol = document.querySelector('#toast-symbol');
  const text = document.querySelector('#toast-text');
  const dismiss = document.querySelector('#dismiss-toast');
  const actionBar = document.querySelector('#toast-actions');
  const announcement = document.querySelector('#toast-announcement');
  const supportsPopover = typeof toast.showPopover === 'function';
  let timer;
  let origin;
  let persistent = false;
  let nextFrame;
  let delay = 4500;

  if (supportsPopover) toast.setAttribute('popover', 'manual');

  dismiss.append(icon('close'));

  function close() {
    clearTimeout(timer);
    cancelAnimationFrame(nextFrame);

    if (toast.contains(document.activeElement)) {
      const target = origin?.isConnected ? origin : document.querySelector('.nav-link[aria-current]');

      target?.focus({ preventScroll: true });
    }
    if (supportsPopover && !toast.hidden) toast.hidePopover();

    toast.hidden = true;
    announcement.textContent = '';
  }

  function scheduleClose() {
    clearTimeout(timer);

    if (!persistent && !toast.matches(':hover') && !toast.contains(document.activeElement)) {
      timer = setTimeout(close, delay);
    }
  }

  dismiss.addEventListener('click', close);
  toast.addEventListener('pointerenter', () => clearTimeout(timer));
  toast.addEventListener('pointerleave', scheduleClose);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => queueMicrotask(scheduleClose));

  /** Errors and persistent toasts stay until dismissed. A toast with actions stays longer. */
  return function notify(message, { error = false, persistent: keep = false, actions = [] } = {}) {
    if (!toast.contains(document.activeElement)) origin = document.activeElement;

    persistent = error || keep;
    delay = actions.length ? 8000 : 4500;
    actionBar.hidden = !actions.length;

    actionBar.replaceChildren(...actions.map(({ label, run }) => button(label, () => {
      close();
      run();
    }, { className: 'secondary small' })));

    toast.classList.toggle('toast-error', error);
    symbol.replaceChildren(icon(error ? 'warning' : 'check'));
    text.textContent = message;

    if (toast.hidden) {
      toast.hidden = false;

      if (supportsPopover) toast.showPopover();
    }

    announcement.textContent = '';
    cancelAnimationFrame(nextFrame);

    nextFrame = requestAnimationFrame(() => {
      if (typeof document.ariaNotify === 'function') document.ariaNotify(message);
      else announcement.textContent = message;
    });

    scheduleClose();
  };
}
