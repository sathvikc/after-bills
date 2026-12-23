import { w as withReadObserver, M as MAX_FLUSH_ITERATIONS } from "./shared-BGPEGgc_.mjs";
import { a as logWarn, l as logError } from "./shared-DmpHYKx7.mjs";
const boolHandler = (name) => ({
  attr: `data-${name}`,
  apply(el, val) {
    el[name] = Boolean(val);
  }
});
const ariaHandler = (name) => ({
  attr: `data-${name}`,
  apply(el, val) {
    el.setAttribute(name, val ? "true" : "false");
  }
});
const DEFAULT_HANDLERS = [
  boolHandler("hidden"),
  boolHandler("disabled"),
  boolHandler("checked"),
  boolHandler("required"),
  ariaHandler("aria-expanded"),
  ariaHandler("aria-hidden")
];
function mergeHandlers(defaults, userHandlers) {
  if (!userHandlers.length) return defaults;
  const merged = /* @__PURE__ */ new Map();
  for (const h of defaults) merged.set(h.attr, h);
  for (const h of userHandlers.flat()) merged.set(h.attr, h);
  return [...merged.values()];
}
function bindDom(root, store, options = {}) {
  if (!(root instanceof HTMLElement)) {
    throw new Error("bindDom() requires a valid HTMLElement as root");
  }
  if (!store || typeof store !== "object") {
    throw new Error("bindDom() requires a reactive state object");
  }
  const { immediate = false, handlers = [] } = options;
  const performBinding = () => {
    const [selector, bind, stop] = createBinder(root, store, handlers);
    const cleanups = [stop];
    const scoped = root.querySelector("[data-bind-scope]");
    for (const el of root.querySelectorAll(selector)) {
      if (!scoped || !inNestedScope(el, root)) bind(el, cleanups);
    }
    return () => cleanups.forEach((c) => c());
  };
  return whenReady(immediate, performBinding);
}
function whenReady(immediate, start) {
  if (immediate || document.readyState !== "loading") return start();
  let cleanup = null;
  const onReady = () => {
    cleanup = start();
  };
  document.addEventListener("DOMContentLoaded", onReady, { once: true });
  return () => cleanup ? cleanup() : document.removeEventListener("DOMContentLoaded", onReady);
}
function createBinder(root, store, userHandlers) {
  const handlers = mergeHandlers(DEFAULT_HANDLERS, userHandlers);
  const bindingMap = /* @__PURE__ */ new WeakMap();
  const inputHandler = (e) => {
    const binding = bindingMap.get(e.target);
    if (binding?.target && binding.key[0] !== "$") binding.target[binding.key] = getInputValue(e.target);
  };
  root.addEventListener("input", inputHandler);
  return [
    ["[data-bind]", ...handlers.map((h) => `[${h.attr}]`)].join(","),
    (el, cleanups) => bindElement(el, store, handlers, bindingMap, cleanups),
    () => root.removeEventListener("input", inputHandler)
  ];
}
function bindElement(el, store, handlers, bindingMap, cleanups) {
  if (el.hasAttribute("data-bind")) {
    const c = handleDataBind(el, store, el.getAttribute("data-bind"), bindingMap);
    if (c) cleanups.push(c);
  }
  for (const handler of handlers) {
    if (el.hasAttribute(handler.attr)) {
      const c = applyHandler(el, store, el.getAttribute(handler.attr), handler);
      if (c) cleanups.push(c);
    }
  }
}
function inNestedScope(el, root) {
  const scope = el.parentElement.closest("[data-bind-scope]");
  return scope !== null && scope !== root && root.contains(scope);
}
function applyHandler(el, store, path, handler) {
  return watchPath(store, path, (val) => handler.apply(el, val));
}
function handleDataBind(el, store, path, bindingMap) {
  if (!isFormInput(el)) return watchPath(store, path, (val) => applyBindValue(el, val));
  const slot = {};
  bindingMap.set(el, slot);
  const stop = watchPath(store, path, (val, target, key) => {
    slot.target = target;
    slot.key = key;
    applyBindValue(el, val);
  });
  return () => {
    if (stop) stop();
    bindingMap.delete(el);
  };
}
function watchPath(store, path, onValue) {
  return path ? link(store, path.split("."), 0, path, onValue) : null;
}
function link(obj, keys, i, path, onValue) {
  while (obj != null && !obj.$subscribe) {
    if (typeof obj !== "object" || i === keys.length - 1 || !(keys[i] in obj)) {
      logWarn(`[Lume.js] Path "${path}" is not reactive at "${keys[i]}"`);
      return null;
    }
    obj = obj[keys[i++]];
  }
  return obj == null ? null : follow(obj, keys, i, path, onValue);
}
function follow(obj, keys, i, path, onValue) {
  const key = keys[i];
  if (i === keys.length - 1) return obj.$subscribe(key, (val) => onValue(val, obj, key));
  let unlinkInner = null;
  const unsub = obj.$subscribe(key, (next) => {
    if (unlinkInner) unlinkInner();
    unlinkInner = !(key in obj) ? logWarn(`[Lume.js] Path "${path}" is not reactive at "${key}"`) : link(next, keys, i + 1, path, onValue);
    if (!unlinkInner) onValue(void 0, null, keys[keys.length - 1]);
  });
  return () => {
    unsub();
    if (unlinkInner) unlinkInner();
    unlinkInner = null;
  };
}
function applyBindValue(el, val) {
  if (el.tagName === "INPUT") {
    if (el.type === "checkbox") el.checked = Boolean(val);
    else if (el.type === "radio") el.checked = el.value === String(val);
    else if (!Object.is(getInputValue(el), val)) el.value = val ?? "";
  } else if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
    el.value = val ?? "";
  } else {
    setText(el, val ?? "");
  }
}
function setText(el, s) {
  const text = el.firstChild;
  if (s !== "" && text instanceof Text && !text.nextSibling) text.data = s;
  else el.textContent = s;
}
function getInputValue(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.type === "number" || el.type === "range") return el.valueAsNumber;
  return el.value;
}
function isFormInput(el) {
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}
let currentEffect = null;
function autoTrackedEffect(fn) {
  const deps = /* @__PURE__ */ new Map();
  let totalDeps = 0;
  let runGen = 0;
  let gen = 0;
  let seen = 0;
  let added = 0;
  let isRunning = false;
  let rerun = false;
  let passes = 0;
  let disposed = false;
  const context = {};
  const onRead = (proxy, key, registerEffect) => {
    if (currentEffect !== context || disposed) return;
    let byKey = deps.get(proxy);
    if (!byKey) {
      byKey = /* @__PURE__ */ new Map();
      deps.set(proxy, byKey);
    }
    const rec = byKey.get(key);
    if (rec) {
      if (rec.gen !== gen) {
        rec.gen = gen;
        seen++;
      }
      return;
    }
    byKey.set(key, { unsub: registerEffect(key, run), gen });
    added++;
    totalDeps++;
  };
  function sweep() {
    for (const [proxy, byKey] of deps) {
      for (const [key, rec] of byKey) {
        if (rec.gen !== gen) {
          rec.unsub();
          byKey.delete(key);
          totalDeps--;
        }
      }
      if (byKey.size === 0) deps.delete(proxy);
    }
  }
  function run() {
    if (disposed) return;
    if (isRunning) {
      rerun = true;
      return;
    }
    rerun = false;
    gen = ++runGen;
    seen = 0;
    added = 0;
    const previousEffect = currentEffect;
    currentEffect = context;
    isRunning = true;
    try {
      withReadObserver(onRead, fn);
    } catch (error) {
      logError("[Lume.js effect] Error in effect:", error);
      throw error;
    } finally {
      currentEffect = previousEffect;
      isRunning = false;
    }
    if (seen + added > 0 && seen < totalDeps - added) sweep();
    if (!rerun) {
      passes = 0;
    } else if (++passes < MAX_FLUSH_ITERATIONS) {
      run();
    } else {
      passes = 0;
      logError(
        "[Lume.js effect] Maximum re-runs reached (100). Likely an infinite loop: an effect or computed is mutating state it depends on."
      );
    }
  }
  run();
  return () => {
    disposed = true;
    for (const byKey of deps.values()) {
      for (const rec of byKey.values()) rec.unsub();
    }
    deps.clear();
    totalDeps = 0;
  };
}
function effect(fn, deps) {
  if (typeof fn !== "function") {
    throw new Error("effect() requires a function");
  }
  if (!Array.isArray(deps)) {
    return autoTrackedEffect(fn);
  }
  const cleanups = [];
  const execute = () => {
    try {
      fn();
    } catch (error) {
      logError("[Lume.js effect] Error in effect:", error);
      throw error;
    }
  };
  let scheduled = false;
  let disposed = false;
  cleanups.push(() => {
    disposed = true;
  });
  const scheduleExecute = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (disposed) return;
      try {
        execute();
      } catch {
      }
    });
  };
  for (const dep of deps) {
    if (Array.isArray(dep) && dep.length >= 2) {
      const [store, ...keys] = dep;
      if (store && typeof store.$subscribe === "function") {
        for (const key of keys) {
          let isFirst = true;
          const unsub = store.$subscribe(key, () => {
            if (isFirst) {
              isFirst = false;
              return;
            }
            scheduleExecute();
          });
          cleanups.push(unsub);
        }
      }
    }
  }
  execute();
  return () => {
    while (cleanups.length) cleanups.pop()();
  };
}
export {
  applyBindValue as a,
  bindDom as b,
  createBinder as c,
  effect as e,
  inNestedScope as i,
  whenReady as w
};
//# sourceMappingURL=shared-B7DH9W4Q.mjs.map
