import { a as logWarn, l as logError } from "./shared-DmpHYKx7.mjs";
const MAX_FLUSH_ITERATIONS = 100;
let batchDepth = 0;
const batchedStates = /* @__PURE__ */ new Set();
function enqueueIfBatching(flushStep) {
  if (batchDepth === 0) return false;
  batchedStates.add(flushStep);
  return true;
}
function flushBatchedStates() {
  let iterations = 0;
  while (batchedStates.size > 0 && iterations < MAX_FLUSH_ITERATIONS) {
    iterations++;
    const wave = Array.from(batchedStates);
    batchedStates.clear();
    const effects = /* @__PURE__ */ new Set();
    for (const flushStep of wave) {
      for (const fx of flushStep()) effects.add(fx);
    }
    for (const fx of effects) {
      try {
        fx();
      } catch (err) {
        logError("[Lume.js state] Error in effect:", err);
      }
    }
  }
  if (iterations >= MAX_FLUSH_ITERATIONS) {
    batchedStates.clear();
    logError(
      "[Lume.js state] Maximum batch flush iterations reached (100). Likely an infinite loop: an effect or computed is mutating state it depends on."
    );
  }
}
function batch(fn) {
  if (typeof fn !== "function") {
    throw new Error("batch() requires a function");
  }
  if (batchDepth > 0) return fn();
  batchDepth++;
  let result;
  try {
    result = fn();
    if (result && typeof result.then === "function") {
      logWarn(
        "[Lume.js batch] batch() received an async function. Only writes before the first await are batched."
      );
    }
    return result;
  } finally {
    try {
      flushBatchedStates();
    } finally {
      batchDepth--;
    }
  }
}
const REACTIVE_BRAND = Symbol.for("lume.reactive");
const readers = /* @__PURE__ */ new Set();
const BLOCKED_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function withReadObserver(onRead, fn) {
  const nested = readers.has(onRead);
  readers.add(onRead);
  try {
    return fn();
  } finally {
    if (!nested) readers.delete(onRead);
  }
}
function deliver(subs, key, value) {
  let i = 0;
  while (i < subs.length) {
    const fn = subs[i];
    try {
      fn(value);
    } catch (err) {
      logError(`[Lume.js state] Error notifying subscriber for key "${String(key)}":`, err);
    }
    if (subs[i] === fn) i++;
  }
}
let chainIterations = 0;
function state(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("state() requires a plain object");
  }
  if (Object.isSealed(obj)) {
    throw new Error("state() requires a mutable plain object");
  }
  const listeners = /* @__PURE__ */ Object.create(null);
  const pendingNotifications = /* @__PURE__ */ new Map();
  const pendingEffects = /* @__PURE__ */ new Set();
  const beforeFlushHooks = [];
  let flushScheduled = false;
  let flushStart = 0;
  let listenerCount = 0;
  function runBeforeFlushHooks() {
    let i = 0;
    while (i < beforeFlushHooks.length) {
      const hook = beforeFlushHooks[i];
      try {
        hook();
      } catch (err) {
        logError("[Lume.js state] Error in beforeFlush hook:", err);
      }
      if (beforeFlushHooks[i] === hook) i++;
    }
  }
  function notifySubscribers() {
    if (listenerCount === 0) {
      pendingNotifications.clear();
      return;
    }
    const entries = Array.from(pendingNotifications);
    pendingNotifications.clear();
    for (const [key, value] of entries) {
      if (listeners[key] && Object.is(obj[key], value)) deliver(listeners[key], key, value);
    }
  }
  function flushStep() {
    runBeforeFlushHooks();
    notifySubscribers();
    const effects = Array.from(pendingEffects);
    pendingEffects.clear();
    return effects;
  }
  function scheduleFlush() {
    if (enqueueIfBatching(flushStep) || flushScheduled) return;
    flushScheduled = true;
    flushStart = chainIterations;
    queueMicrotask(() => {
      let iterations = flushStart;
      try {
        while ((pendingNotifications.size > 0 || pendingEffects.size > 0) && iterations < MAX_FLUSH_ITERATIONS) {
          chainIterations = ++iterations;
          const effects = flushStep();
          for (let i = 0; i < effects.length; i++) {
            try {
              effects[i]();
            } catch (err) {
              logError("[Lume.js state] Error in effect:", err);
            }
          }
        }
      } finally {
        flushScheduled = false;
        chainIterations = 0;
      }
      if (iterations >= MAX_FLUSH_ITERATIONS) {
        logError("[Lume.js state] Maximum flush iterations reached (100). Likely an infinite loop: an effect or computed is mutating state it depends on.");
      }
    });
  }
  Object.defineProperty(obj, REACTIVE_BRAND, { value: true });
  const MAX_SUBSCRIBERS = 1e3;
  const noopUnsubscribe = () => {
  };
  function addListener(key, fn, kind) {
    if (!listeners[key]) listeners[key] = [];
    if (listeners[key].length >= MAX_SUBSCRIBERS) {
      logError(
        `[Lume.js state] Subscriber limit (${MAX_SUBSCRIBERS}) reached for key "${String(key)}". ${kind} ignored, so it won't update. Are subscriptions created in a loop without cleanup?`
      );
      return noopUnsubscribe;
    }
    listeners[key].push(fn);
    listenerCount++;
    let live = true;
    return () => {
      if (live) {
        live = false;
        const subs = listeners[key];
        subs.splice(subs.indexOf(fn), 1);
        listenerCount--;
        if (subs.length === 0) delete listeners[key];
      }
    };
  }
  const registerEffect = (key, executeFn) => {
    const callback = () => {
      pendingEffects.add(executeFn);
    };
    return addListener(key, callback, "Effect subscription");
  };
  const proxy = new Proxy(obj, {
    get(target, key) {
      if (key[0] === "$") {
        return target[key];
      }
      const value = target[key];
      if (readers.size > 0) {
        for (const reader of readers) {
          reader(proxy, key, registerEffect);
        }
      }
      return value;
    },
    set(target, key, value) {
      if (BLOCKED_KEYS.has(key)) {
        logWarn(`[Lume.js state] Blocked write to reserved key "${key}"`);
        return true;
      }
      const oldValue = target[key];
      if (Object.is(oldValue, value)) return true;
      target[key] = value;
      if (listenerCount === 0 && beforeFlushHooks.length === 0) return true;
      pendingNotifications.set(key, value);
      scheduleFlush();
      return true;
    }
  });
  obj.$beforeFlush = (fn) => {
    if (typeof fn !== "function") {
      throw new Error("$beforeFlush requires a function");
    }
    if (beforeFlushHooks.indexOf(fn) === -1) {
      beforeFlushHooks.push(fn);
    }
    return () => {
      const idx = beforeFlushHooks.indexOf(fn);
      if (idx !== -1) {
        beforeFlushHooks.splice(idx, 1);
      }
    };
  };
  obj.$subscribe = (key, fn) => {
    if (typeof fn !== "function") {
      throw new Error("Subscriber must be a function");
    }
    let listener = fn;
    if (pendingNotifications.has(key)) {
      const seen = obj[key];
      let first = true;
      listener = (v) => {
        if (!first || !Object.is(v, seen)) fn(v);
        first = false;
      };
    }
    const unsubscribe = addListener(key, listener, "New subscriber");
    if (unsubscribe === noopUnsubscribe) return unsubscribe;
    fn(proxy[key]);
    return unsubscribe;
  };
  return proxy;
}
export {
  MAX_FLUSH_ITERATIONS as M,
  REACTIVE_BRAND as R,
  batch as b,
  state as s,
  withReadObserver as w
};
//# sourceMappingURL=shared-BGPEGgc_.mjs.map
