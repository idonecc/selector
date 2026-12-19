// Selector Pro (idonecc) — ISOLATED-world bridge.
// The page core runs in the MAIN world (it needs React/Vue internals) and has
// no chrome.* access. host.js talks to this script with window.postMessage;
// this script relays to the service worker and pushes synced settings back.
(() => {
  "use strict";
  const token = globalThis.__SELECTOR_BRIDGE_TOKEN__;
  if (globalThis.__SELECTOR_BRIDGE__) { globalThis.__SELECTOR_BRIDGE__.token = token; return; }
  const state = (globalThis.__SELECTOR_BRIDGE__ = { token });

  const post = msg => window.postMessage(Object.assign({ __selectorBridge: msg.kind, token: state.token }, msg), "*");

  window.addEventListener("message", async event => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.__selectorBridge !== "req" || d.token !== state.token) return;
    let reply;
    try {
      const r = await chrome.runtime.sendMessage({ selector: true, type: d.type, payload: d.payload });
      reply = r && r.ok ? { ok: true, result: r.result } : { ok: false, error: (r && r.error) || "no response" };
    } catch (err) {
      reply = { ok: false, error: String((err && err.message) || err) };
    }
    post(Object.assign({ kind: "res", id: d.id }, reply));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (changes.settings) post({ kind: "push", topic: "settings", value: changes.settings.newValue || {} });
    if (changes.lang) post({ kind: "push", topic: "lang", value: changes.lang.newValue });
  });
})();
