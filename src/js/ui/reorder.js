/**
 * Give a keyed list a pointer grip or deliberate hold gesture. The draft is untouched until drop,
 * so a cancelled gesture, stale row or closed sheet never changes its order.
 * Keyboard and screen-reader users retain each row's move buttons.
 */
export function dragOrder(list, { keys, move, enabled = () => true, horizontal = false, hold = false, context = () => null }) {
  const dialog = list.closest('dialog');
  const body = list.closest(horizontal ? '.chart-strip' : '.sheet-body');
  const scope = dialog ?? document;
  const coordinate = event => horizontal ? event.clientX : event.clientY;
  const viewport = () => body?.getBoundingClientRect() ?? { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
  let active;
  let frame, marker, suppressedPointer, timer;

  const rows = () => {
    const visible = new Set(keys());
    return [...list.children].filter(row => visible.has(row.dataset.orderKey));
  };
  const sameOrder = (a, b) => a.length === b.length && a.every((key, index) => key === b[index]);

  function clearPreview() {
    marker?.removeAttribute('data-drop');
    marker = undefined;
  }

  function finish() {
    if (!active) return;

    const { grip, pointer, row, moved, armed, touch } = active;
    if (moved || armed && hold) suppressedPointer = touch ? true : pointer;
    clearTimeout(timer);
    active = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    clearPreview();
    row.removeAttribute('data-dragging');
    list.removeAttribute('data-dragging');

    if (!touch && grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
  }

  function valid() {
    return active && list.isConnected && (!dialog || dialog.open) && active.row.parentElement === list && enabled() && active.context === context() &&
      sameOrder(active.order, keys()) && sameOrder(active.order, rows().map(row => row.dataset.orderKey));
  }

  function preview() {
    if (!valid()) {
      finish();

      return;
    }

    const rest = rows().filter(row => row !== active.row);
    const next = rest.findIndex(row => {
      const rect = row.getBoundingClientRect();

      return active.position < (horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2);
    });

    active.next = next < 0 ? rest.length : next;
    const target = active.next === active.order.indexOf(active.key) ? undefined : rest[active.next] ?? rest.at(-1);
    const side = next < 0 ? 'after' : 'before';

    if (marker !== target || (target && target.getAttribute('data-drop') !== side)) {
      clearPreview();
      marker = target;
      marker?.setAttribute('data-drop', side);
    }
  }

  function tick() {
    frame = undefined;
    if (!valid()) {
      finish();

      return;
    }

    const rect = viewport();
    const begin = horizontal ? rect.left : rect.top;
    const end = horizontal ? rect.right : rect.bottom;
    const edge = Math.min(56, (end - begin) / 3);
    const nearStart = Math.max(0, Math.min(1, (begin + edge - active.position) / edge));
    const nearEnd = Math.max(0, Math.min(1, (active.position - end + edge) / edge));
    const delta = (nearEnd - nearStart) * 13;

    const previous = horizontal ? body.scrollLeft : body?.scrollTop ?? window.scrollY;
    if (delta) {
      if (horizontal) body.scrollLeft += delta;
      else if (body) body.scrollTop += delta;
      else window.scrollBy({ top: delta, behavior: 'instant' });
    }

    preview();
    const current = horizontal ? body.scrollLeft : body?.scrollTop ?? window.scrollY;
    if (active && delta && current !== previous) frame = requestAnimationFrame(tick);
  }

  function arm() {
    if (!valid()) { finish(); return; }
    active.armed = true;
    active.row.setAttribute('data-dragging', '');
    list.setAttribute('data-dragging', '');
  }

  function begin(event, touch = false) {
    if (active && !event.isPrimary) finish();
    suppressedPointer = undefined;
    if (active || !enabled() || !event.isPrimary || event.button !== 0) return;
    const grip = hold ? event.target.closest?.('[data-order-key]') : event.target.closest?.('.chart-drag-grip');
    const row = grip?.closest('[data-order-key]');
    const order = keys();

    if (!row || row.parentElement !== list || order.length < 2 || !order.includes(row.dataset.orderKey)) return;
    if (!hold) event.preventDefault();
    if (!touch) {
      try { grip.setPointerCapture(event.pointerId); } catch { return; }
    }
    active = { grip, row, pointer: event.pointerId, key: row.dataset.orderKey, order, startX: event.clientX, startY: event.clientY,
      position: coordinate(event), context: context(), moved: false, armed: !hold, touch, next: order.indexOf(row.dataset.orderKey) };
    if (hold) timer = setTimeout(arm, 380);
  }

  function start(event) {
    if (hold && event.pointerType === 'touch') return;
    begin(event);
  }

  function drag(event) {
    if (hold && event.pointerType === 'touch') return;
    if (!active || active.pointer !== event.pointerId) return;

    if (!active.armed) {
      if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) > 8) finish();
      return;
    }
    active.position = coordinate(event);
    event.preventDefault();

    if (!active.moved && Math.hypot(event.clientX - active.startX, event.clientY - active.startY) < 5) return;

    if (!active.moved) {
      active.moved = true;
      active.row.setAttribute('data-dragging', '');
      list.setAttribute('data-dragging', '');
    }

    preview();
    if (active && frame === undefined) frame = requestAnimationFrame(tick);
  }

  function drop(event) {
    if (hold && event.pointerType === 'touch') return;
    if (!active || active.pointer !== event.pointerId) return;

    if (!valid()) {
      finish();

      return;
    }

    if (!active.armed) { finish(); return; }
    active.position = coordinate(event);
    preview();
    if (!active) return;

    const { moved, key, next, order, armed } = active;
    if (hold && armed) event.preventDefault();
    const bounds = viewport();
    const area = list.getBoundingClientRect();
    const inside = event.clientX >= (horizontal ? bounds.left : Math.max(bounds.left, area.left)) && event.clientX <= (horizontal ? bounds.right : Math.min(bounds.right, area.right)) && event.clientY >= Math.max(bounds.top, area.top) && event.clientY <= Math.min(bounds.bottom, area.bottom);
    finish();

    if (moved && inside && next !== order.indexOf(key)) move(key, next, order);
  }

  // Touch Events deliberately preserve normal scrolling until the long press fires.
  // Cancel the pending gesture on movement, multiple fingers or touchcancel.
  const touchEvent = (event, point) => ({ target: event.target, pointerId: point.identifier, isPrimary: true, button: 0,
    clientX: point.clientX, clientY: point.clientY, preventDefault: () => { if (event.cancelable) event.preventDefault(); } });
  const startTouch = event => {
    if (event.touches.length !== 1 || !event.cancelable) { finish(); suppressedPointer = undefined; return; }
    begin(touchEvent(event, event.changedTouches[0]), true);
  };
  const moveTouch = event => {
    if (!active?.touch) return;
    const point = [...event.touches].find(touch => touch.identifier === active.pointer);
    if (event.touches.length !== 1 || !point || (active.armed && !event.cancelable)) { finish(); return; }
    drag(touchEvent(event, point));
  };
  const endTouch = event => {
    if (!active?.touch) return;
    const point = [...event.changedTouches].find(touch => touch.identifier === active.pointer);
    if (point) drop(touchEvent(event, point));
  };
  const cancelTouch = () => { if (active?.touch) finish(); };
  const contextmenu = event => { if (hold && active) event.preventDefault(); };
  const cancel = event => { if (!active?.touch && active?.pointer === event.pointerId) finish(); };
  const hide = () => { if (document.hidden) finish(); };
  const escape = event => {
    if (!active || event.key !== 'Escape') return;

    event.preventDefault();
    event.stopPropagation();
    finish();
  };
  const click = event => {
    if (event.target.closest?.('.chart-drag-grip') || (suppressedPointer !== undefined && event.detail > 0 && (suppressedPointer === true || event.pointerId === suppressedPointer || event.pointerId === undefined))) {
      suppressedPointer = undefined;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const events = [['pointerdown', start], ['pointermove', drag], ['pointerup', drop], ['pointercancel', cancel], ['lostpointercapture', cancel]];
  for (const [type, handler] of events) list.addEventListener(type, handler);
  const touchEvents = [['touchstart', startTouch], ['touchmove', moveTouch], ['touchend', endTouch], ['touchcancel', cancelTouch]];
  if (hold) {
    for (const [type, handler] of touchEvents) list.addEventListener(type, handler, { passive: false });
    list.addEventListener('contextmenu', contextmenu);
  }
  list.addEventListener('click', click, true);
  scope.addEventListener('keydown', escape, true);
  document.addEventListener('visibilitychange', hide);
  dialog?.addEventListener('close', finish);

  return () => {
    finish();
    for (const [type, handler] of events) list.removeEventListener(type, handler);
    if (hold) {
      for (const [type, handler] of touchEvents) list.removeEventListener(type, handler);
      list.removeEventListener('contextmenu', contextmenu);
    }
    list.removeEventListener('click', click, true);
    scope.removeEventListener('keydown', escape, true);
    document.removeEventListener('visibilitychange', hide);
    dialog?.removeEventListener('close', finish);
  };
}
