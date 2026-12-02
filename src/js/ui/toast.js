import { icon } from './components.js';

export function createToast() {
  const toast = document.querySelector('#app-toast');
  const symbol = document.querySelector('#toast-symbol');
  const text = document.querySelector('#toast-text');
  const dismiss = document.querySelector('#dismiss-toast');
  const action = document.querySelector('#toast-action');
  const announcement = document.querySelector('#toast-announcement');
  const supportsPopover = typeof toast.showPopover === 'function';
  let timer;
  let origin;
  let persistent = false;
  let nextFrame;
  let onAction;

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
      timer = setTimeout(close, 4500);
    }
  }

  dismiss.addEventListener('click', close);
  action.addEventListener('click', () => {
    close();
    onAction();
  });
  toast.addEventListener('pointerenter', () => clearTimeout(timer));
  toast.addEventListener('pointerleave', scheduleClose);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => queueMicrotask(scheduleClose));

  /** An action keeps the toast open until it is used or dismissed. */
  return function notify(message, { error = false, actionLabel, run } = {}) {
    if (!toast.contains(document.activeElement)) origin = document.activeElement;
    persistent = error || Boolean(actionLabel);
    action.hidden = !actionLabel;
    action.textContent = actionLabel ?? '';
    onAction = run;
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
