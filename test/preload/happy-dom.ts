import type { GlobalWindow } from "happy-dom";

import { afterEach, beforeEach } from "bun:test";

// Hooks registered by a test helper only apply to its first importing file.
// Bun runs preload hooks across files, including later users of the same DOM.
let dom: { windowInstance: GlobalWindow; cleanup: () => void } | undefined;

export function registerDom(windowInstance: GlobalWindow, cleanup: () => void) {
  dom = { windowInstance, cleanup };
}

beforeEach(() => {
  if (!dom) return;
  const { windowInstance } = dom;
  windowInstance.document.body.innerHTML = "";
  windowInstance.document.head.innerHTML = "";
  windowInstance.history.replaceState({}, "", "/");
  windowInstance.localStorage.clear();
  windowInstance.sessionStorage.clear();
});

afterEach(() => {
  if (!dom) return;
  const { windowInstance, cleanup } = dom;
  cleanup();
  windowInstance.document.body.innerHTML = "";
});
