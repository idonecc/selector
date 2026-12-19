// Selector Pro (idonecc) — MV3 service worker.
//
// Responsibilities:
//   - activation: keyboard command, toolbar button, context menu
//   - persistence: re-inject after reload / navigation, follow the active tab
//   - privileged host capabilities requested by the page core through
//     bridge.js: captureVisibleTab, chrome.downloads (real path), CORS-free
//     asset fetch, opening options / shortcut settings
"use strict";

const COMMAND = "toggle-selector";
const MENU_ID = "selector-toggle";
importScripts("defaults.js");
const DEFAULT_SETTINGS = self.SELECTOR_DEFAULTS;
const DOWNLOAD_DIR = "Selector";
const FETCH_MAX_BYTES = 12 * 1024 * 1024;
const FETCH_TYPES = /^(image\/|font\/|text\/css|application\/(font|x-font|vnd\.ms-fontobject|octet-stream))/i;
const CAPTURE_MIN_INTERVAL = 550; // Chrome allows ~2 captureVisibleTab calls / second

// ── Session state (survives service-worker restarts) ───────────
async function getState() {
  const s = await chrome.storage.session.get(["enabled", "tabs", "token"]);
  return { enabled: !!s.enabled, tabs: s.tabs || {}, token: s.token || "" };
}
async function setState(patch) { await chrome.storage.session.set(patch); }
async function getToken() {
  const { token } = await getState();
  if (token) return token;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const next = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  await setState({ token: next });
  return next;
}
async function getSettings() {
  const { settings, lang } = await chrome.storage.sync.get(["settings", "lang"]);
  return { settings: Object.assign({}, DEFAULT_SETTINGS, settings || {}), lang: lang === "en" ? "en" : "zh" };
}

// ── Badge ──────────────────────────────────────────────────────
async function refreshBadge() {
  const { enabled } = await getState();
  await chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
  await chrome.action.setBadgeText({ text: enabled ? "ON" : "" });
}
async function flashError(tabId) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#dc2626", tabId });
    await chrome.action.setBadgeText({ text: "!", tabId });
    setTimeout(() => chrome.action.setBadgeText({ text: "", tabId }).catch(() => {}), 2500);
  } catch (_) {}
}

// ── Injection ──────────────────────────────────────────────────
function injectable(url) {
  return /^(https?|file):/i.test(url || "") && !/^https:\/\/chrome(webstore)?\.google\.com\/(webstore|detail)/i.test(url || "");
}

async function isPresent(tabId) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    world: "MAIN",
    func: () => !!document.querySelector(".ai-editor-root"),
  });
  return !!(res && res.result);
}

async function activationShortcut() {
  try {
    const cmds = await chrome.commands.getAll();
    const cmd = cmds.find(c => c.name === COMMAND);
    return (cmd && cmd.shortcut) || "";
  } catch (_) { return ""; }
}

async function inject(tabId) {
  if (await isPresent(tabId)) return true;
  const token = await getToken();
  const { settings, lang } = await getSettings();
  const config = { token, settings, lang, activationShortcut: await activationShortcut() };
  const target = { tabId };
  await chrome.scripting.insertCSS({ target, files: ["vendor/editor.css"] });
  await chrome.scripting.executeScript({ target, world: "ISOLATED", func: t => { globalThis.__SELECTOR_BRIDGE_TOKEN__ = t; }, args: [token] });
  await chrome.scripting.executeScript({ target, world: "ISOLATED", files: ["bridge.js"] });
  await chrome.scripting.executeScript({ target, world: "MAIN", func: c => { window.__SELECTOR_HOST_CONFIG__ = c; }, args: [config] });
  await chrome.scripting.executeScript({ target, world: "MAIN", files: ["host.js", "vendor/editor.js"] });
  const { tabs } = await getState();
  tabs[tabId] = true;
  await setState({ tabs });
  return true;
}

async function destroyIn(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: () => { try { if (typeof window.__SELECTOR_DESTROY__ === "function") window.__SELECTOR_DESTROY__(); } catch (_) {} },
    });
  } catch (_) {}
}

async function disableAll() {
  const { tabs } = await getState();
  await setState({ enabled: false, tabs: {} });
  await Promise.all(Object.keys(tabs).map(id => destroyIn(Number(id))));
  await refreshBadge();
}

async function toggle(tab) {
  if (!tab || tab.id == null) return;
  if (!injectable(tab.url)) { await flashError(tab.id); return; }
  let present = false;
  try { present = await isPresent(tab.id); } catch (_) { await flashError(tab.id); return; }
  if (present) { await disableAll(); return; }
  await setState({ enabled: true });
  try { await inject(tab.id); }
  catch (err) { console.warn("[Selector] inject failed", err); await flashError(tab.id); }
  await refreshBadge();
}

async function maybeReinject(tabId, url) {
  const { enabled, tabs } = await getState();
  if (!enabled || !injectable(url)) return;
  const { settings } = await getSettings();
  if (!settings.followTabs && !tabs[tabId]) return;
  try { await inject(tabId); } catch (_) {}
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

// ── Events ─────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Selector：选择页面元素（开 / 关）",
      contexts: ["page", "selection", "link", "image", "video", "editable"],
    });
  });
  refreshBadge();
});
chrome.runtime.onStartup.addListener(refreshBadge);
chrome.action.onClicked.addListener(tab => toggle(tab));
chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === MENU_ID) toggle(tab); });
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== COMMAND) return;
  toggle(tab || await activeTab());
});

// Reload / full navigation: page context is gone, inject again once loaded.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete" || !tab.active) return;
  maybeReinject(tabId, tab.url);
});
// Switching tabs: follow the user when followTabs is on.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") maybeReinject(tabId, tab.url);
  } catch (_) {}
});
chrome.tabs.onRemoved.addListener(async tabId => {
  const { tabs } = await getState();
  if (tabs[tabId]) { delete tabs[tabId]; await setState({ tabs }); }
});

// ── Host capabilities (requests from bridge.js) ────────────────
let lastCapture = 0;
let captureQueue = Promise.resolve();
function captureVisible(windowId) {
  const run = async () => {
    const wait = lastCapture + CAPTURE_MIN_INTERVAL - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    try { return await chrome.tabs.captureVisibleTab(windowId, { format: "png" }); }
    finally { lastCapture = Date.now(); }
  };
  const next = captureQueue.then(run, run);
  captureQueue = next.catch(() => {});
  return next;
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
}

async function fetchAsset({ url, as }) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s) assets");
  const res = await fetch(u.href, { credentials: "omit", redirect: "follow", cache: "force-cache" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const type = (res.headers.get("content-type") || "").split(";")[0].trim();
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > FETCH_MAX_BYTES) throw new Error("asset too large");
  if (as === "text") {
    if (type && !/^text\/(css|plain)/i.test(type)) throw new Error("not a stylesheet: " + type);
    const text = await res.text();
    if (text.length > FETCH_MAX_BYTES) throw new Error("asset too large");
    return { text };
  }
  if (type && !FETCH_TYPES.test(type)) throw new Error("unsupported asset type: " + type);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > FETCH_MAX_BYTES) throw new Error("asset too large");
  return { dataUrl: `data:${type || "application/octet-stream"};base64,${bytesToBase64(bytes)}` };
}

function safeFilename(name) {
  const base = String(name || "selector").split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]+/g, "-").replace(/^\.+/, "").slice(0, 120);
  return base || "selector";
}

function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const done = item => {
      if (item.state === "complete") { cleanup(); resolve(item); }
      else if (item.state === "interrupted") { cleanup(); reject(new Error(item.error || "download interrupted")); }
    };
    const listener = delta => {
      if (delta.id !== id || !delta.state) return;
      chrome.downloads.search({ id }).then(([item]) => item && done(item));
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error("download timeout")); }, 60000);
    function cleanup() { clearTimeout(timer); chrome.downloads.onChanged.removeListener(listener); }
    chrome.downloads.onChanged.addListener(listener);
    chrome.downloads.search({ id }).then(([item]) => item && done(item));
  });
}

async function download({ filename, dataUrl }) {
  if (!/^data:(image\/png|text\/markdown|text\/plain)[;,]/.test(dataUrl || "")) throw new Error("unsupported download type");
  const id = await chrome.downloads.download({
    url: dataUrl,
    filename: `${DOWNLOAD_DIR}/${safeFilename(filename)}`,
    conflictAction: "uniquify",
    saveAs: false,
  });
  const item = await waitForDownload(id);
  return { path: item.filename };
}

async function handle(msg, sender) {
  const tab = sender.tab;
  if (!tab || tab.id == null) throw new Error("no tab");
  switch (msg.type) {
    case "capture": {
      if (!tab.active) throw new Error("tab is not visible");
      return await captureVisible(tab.windowId);
    }
    case "fetch": return await fetchAsset(msg.payload || {});
    case "download": return await download(msg.payload || {});
    case "setSettings": {
      const next = Object.assign({}, msg.payload || {});
      await chrome.storage.sync.set({ settings: next });
      return true;
    }
    case "setLang": {
      await chrome.storage.sync.set({ lang: msg.payload === "en" ? "en" : "zh" });
      return true;
    }
    case "openOptions": await chrome.runtime.openOptionsPage(); return true;
    case "openShortcutSettings": await chrome.tabs.create({ url: "chrome://extensions/shortcuts" }); return true;
    case "closed": await disableAll(); return true;
    default: throw new Error("unknown request: " + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.selector !== true || sender.id !== chrome.runtime.id) return;
  handle(msg, sender).then(
    result => sendResponse({ ok: true, result }),
    err => sendResponse({ ok: false, error: String((err && err.message) || err) }),
  );
  return true;
});
