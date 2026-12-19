"use strict";
// Options page: edits the same chrome.storage.sync "settings" object the
// in-page panel writes, so changes reach every open tab and synced browser.
const DEFAULTS = self.SELECTOR_DEFAULTS;
const SHORTCUT_KEYS = ["shortcutCopyContext", "shortcutScreenshotContext", "shortcutMarkdown"];
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
let settings = Object.assign({}, DEFAULTS);

// Same representation as src/core.js shortcutFromEvent / normalizeShortcutBinding.
function keyName(e) {
  const code = e.code || "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const named = { Space: "Space", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight" };
  if (named[code]) return named[code];
  if (e.key && e.key.length === 1 && /[.,/;'\[\]\-=`\\]/.test(e.key)) return e.key;
  return "";
}
const singleKeyOk = k => /^(F([1-9]|1[0-2])|Space|Enter|Tab|Insert|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right))$/.test(k);
function bindingFromEvent(e) {
  const key = keyName(e);
  const mod = e.metaKey || e.ctrlKey;
  if (!key || (!mod && !e.altKey && !singleKeyOk(key))) return "";
  return (mod ? "Mod+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey ? "Shift+" : "") + key;
}
function formatBinding(b) {
  if (!b) return "未设置";
  if (!isMac) return b.replace("Mod", "Ctrl");
  return b.replace("Mod+", "⌘").replace("Alt+", "⌥").replace("Shift+", "⇧");
}

function flashSaved() {
  const el = document.getElementById("saved");
  el.textContent = "已保存并同步";
  clearTimeout(flashSaved.t);
  flashSaved.t = setTimeout(() => { el.textContent = ""; }, 1600);
}
async function save() {
  await chrome.storage.sync.set({ settings });
  flashSaved();
}

function render() {
  document.querySelectorAll("button.record").forEach(btn => {
    btn.textContent = formatBinding(settings[btn.dataset.key]);
    btn.classList.remove("recording");
  });
  document.querySelectorAll("input[type=checkbox][data-key]").forEach(input => { input.checked = !!settings[input.dataset.key]; });
  document.querySelectorAll("select[data-key]").forEach(select => { select.value = settings[select.dataset.key]; });
}

async function load() {
  const stored = await chrome.storage.sync.get(["settings", "lang"]);
  settings = Object.assign({}, DEFAULTS, stored.settings || {});
  document.getElementById("lang").value = stored.lang === "en" ? "en" : "zh";
  const cmds = await chrome.commands.getAll();
  const toggle = cmds.find(c => c.name === "toggle-selector");
  document.getElementById("activation").textContent = (toggle && toggle.shortcut) || "未设置";
  render();
}

let recording = null;
document.querySelectorAll("button.record").forEach(btn => {
  btn.addEventListener("click", () => {
    render();
    recording = btn;
    btn.classList.add("recording");
    btn.textContent = "请按键…";
  });
});
document.addEventListener("keydown", e => {
  if (!recording) return;
  e.preventDefault();
  const hint = document.getElementById("record-hint");
  const key = recording.dataset.key;
  if (e.key === "Escape") { recording = null; render(); return; }
  if (e.key === "Delete" || e.key === "Backspace") {
    settings[key] = ""; recording = null; render(); save(); return;
  }
  if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return;
  const binding = bindingFromEvent(e);
  if (!binding) { hint.textContent = "普通按键需要配合 ⌘ / Ctrl / Alt。"; return; }
  if (SHORTCUT_KEYS.some(k => k !== key && settings[k] === binding)) { hint.textContent = "这个快捷键已经被占用了。"; return; }
  hint.textContent = "点击按钮后按下新的组合键；Delete 清除，Esc 取消。";
  settings[key] = binding; recording = null; render(); save();
});

document.querySelectorAll("input[type=checkbox][data-key]").forEach(input => {
  input.addEventListener("change", () => { settings[input.dataset.key] = input.checked; save(); });
});
document.querySelectorAll("select[data-key]").forEach(select => {
  select.addEventListener("change", () => { settings[select.dataset.key] = select.value; save(); });
});
document.getElementById("lang").addEventListener("change", async e => {
  await chrome.storage.sync.set({ lang: e.target.value });
  flashSaved();
});
document.getElementById("open-shortcuts").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
chrome.storage.onChanged.addListener((changes, area) => { if (area === "sync") load(); });

load();
