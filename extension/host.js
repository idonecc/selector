// Selector Pro (idonecc) — MAIN-world host.
// Implements window.__SELECTOR_HOST__ (see the HOST seam comments in
// src/core.js, src/export.js, src/sharingan.js, src/context.js). Every method
// is optional for the core, which keeps its bookmarklet fallback if a call
// throws or returns nothing.
(() => {
  "use strict";
  const cfg = window.__SELECTOR_HOST_CONFIG__;
  try { delete window.__SELECTOR_HOST_CONFIG__; } catch (_) { window.__SELECTOR_HOST_CONFIG__ = undefined; }
  if (!cfg || !cfg.token) return;
  // A previous activation on this page (toggled off, then on again) leaves its
  // listeners behind; tear them down before installing fresh ones.
  if (typeof window.__SELECTOR_HOST_TEARDOWN__ === "function") {
    try { window.__SELECTOR_HOST_TEARDOWN__(); } catch (_) {}
  }

  const token = cfg.token;
  let settings = Object.assign({}, cfg.settings || {});
  const teardown = [];

  // ── RPC to the service worker via bridge.js ──────────────────
  let seq = 0;
  const pending = new Map();
  function onMessage(event) {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.token !== token) return;
    if (d.__selectorBridge === "res") {
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || "host request failed"));
    } else if (d.__selectorBridge === "push") {
      if (d.topic === "settings" && d.value && typeof d.value === "object") {
        settings = Object.assign({}, d.value);
        try { window.__SELECTOR_APPLY_SETTINGS__ && window.__SELECTOR_APPLY_SETTINGS__(d.value); } catch (_) {}
      } else if (d.topic === "lang") {
        try { window.__SELECTOR_APPLY_LANG__ && window.__SELECTOR_APPLY_LANG__(d.value); } catch (_) {}
      }
    }
  }
  window.addEventListener("message", onMessage);
  teardown.push(() => window.removeEventListener("message", onMessage));

  function rpc(type, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(type + " timed out")); }, timeoutMs || 60000);
      pending.set(id, { resolve, reject, timer });
      window.postMessage({ __selectorBridge: "req", token, id, type, payload }, "*");
    });
  }

  // ── Binary helpers (no fetch/img: page CSP may block data: URLs) ──
  function dataUrlToBlob(url) {
    const comma = url.indexOf(",");
    const head = url.slice(0, comma);
    const mime = (/^data:([^;,]+)/.exec(head) || [])[1] || "application/octet-stream";
    const bin = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function grabViewportFrame() {
    const url = await rpc("capture", null, 20000);
    return createImageBitmap(dataUrlToBlob(url));
  }

  // ── Full element / full page capture: scroll, capture, stitch ──
  // Hide floating layers so they are not stamped onto every stitched strip.
  // `positions` picks fixed and/or sticky; `keep(rect)` spares layers that
  // contain the capture target (e.g. the user selected a fixed sidebar).
  function hideFixedLayers(positions, keep) {
    const hidden = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.closest && node.closest(".ai-editor-root, .ai-editor-layer-host")) continue;
      const pos = getComputedStyle(node).position;
      if (!positions.includes(pos)) continue;
      if (keep && keep(node.getBoundingClientRect())) continue;
      hidden.push([node, node.style.getPropertyValue("visibility"), node.style.getPropertyPriority("visibility")]);
      node.style.setProperty("visibility", "hidden", "important");
    }
    return () => hidden.forEach(([el, v, p]) => { if (v) el.style.setProperty("visibility", v, p); else el.style.removeProperty("visibility"); });
  }

  async function captureRegion(scope, geom) {
    const x = Math.max(0, geom.x), y = Math.max(0, geom.y), w = geom.w, h = geom.h;
    const root = document.documentElement;
    const viewW = root.clientWidth || window.innerWidth;
    const viewH = root.clientHeight || window.innerHeight;
    const startX = window.scrollX, startY = window.scrollY;
    const htmlBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";

    // Output scale: native device pixels unless the canvas would exceed
    // Chrome's limits (32767 px per side, ~268 M px area).
    const dpr = geom.dpr || window.devicePixelRatio || 1;
    const outScale = Math.min(dpr, 32000 / h, 32000 / w, Math.sqrt(2.4e8 / (w * h)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * outScale));
    canvas.height = Math.max(1, Math.round(h * outScale));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";

    const restorers = [];
    let restoreSticky = null;
    let tiles = 0;
    try {
      if (scope === "fullElement") {
        // A fixed header/toolbar floating over the element is not part of it.
        window.scrollTo({ left: x, top: y, behavior: "instant" });
        const vx = x - window.scrollX, vy = y - window.scrollY, tol = 12;
        restorers.push(hideFixedLayers(["fixed"], r =>
          r.left <= vx + tol && r.top <= vy + tol && r.right >= vx + w - tol && r.bottom >= vy + Math.min(h, viewH) - tol));
      }
      for (let ty = y; ty < y + h; ty += viewH) {
        for (let tx = x; tx < x + w; tx += viewW) {
          window.scrollTo({ left: tx, top: ty, behavior: "instant" });
          await nextFrame();
          await sleep(tiles === 0 ? 60 : 160); // let lazy images / sticky layout settle
          const ax = window.scrollX, ay = window.scrollY;
          const frame = await grabViewportFrame();
          const scale = frame.width / window.innerWidth;
          const sx0 = Math.max(tx, ax), sy0 = Math.max(ty, ay);
          const sx1 = Math.min(tx + viewW, x + w, ax + viewW), sy1 = Math.min(ty + viewH, y + h, ay + viewH);
          if (sx1 > sx0 && sy1 > sy0) {
            ctx.drawImage(
              frame,
              (sx0 - ax) * scale, (sy0 - ay) * scale, (sx1 - sx0) * scale, (sy1 - sy0) * scale,
              (sx0 - x) * outScale, (sy0 - y) * outScale, (sx1 - sx0) * outScale, (sy1 - sy0) * outScale,
            );
          }
          if (frame.close) frame.close();
          tiles++;
          // Fixed headers / sticky bars belong to the first tile only;
          // otherwise they are repeated in every stitched strip.
          if (!restoreSticky && (h > viewH || w > viewW)) {
            restoreSticky = hideFixedLayers(["fixed", "sticky"]);
            restorers.push(restoreSticky);
          }
        }
      }
    } finally {
      restorers.reverse().forEach(fn => fn());
      window.scrollTo({ left: startX, top: startY, behavior: "instant" });
      root.style.scrollBehavior = htmlBehavior;
    }
    return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  }

  async function downloadFile(filename, blob) {
    const dataUrl = await blobToDataUrl(blob);
    return rpc("download", { filename, dataUrl }, 90000);
  }

  // ── Cross-origin assets for the Sharingan report ─────────────
  const assetCache = new Map();   // raw src / absolute URL → data URL
  const sheetCache = new Map();   // stylesheet href → CSSRuleList
  const fontCache = new Map();    // absolute font URL → data URL
  const ASSET_BUDGET = 24 * 1024 * 1024;

  function absUrl(raw, base) { try { return new URL(raw, base || document.baseURI).href; } catch (_) { return ""; } }
  function crossOrigin(url) { try { return new URL(url).origin !== location.origin; } catch (_) { return false; } }

  async function pool(items, limit, fn) {
    const queue = items.slice();
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length) { const item = queue.shift(); try { await fn(item); } catch (_) {} }
    });
    await Promise.all(workers);
  }

  function collectImageUrls(elements) {
    const found = new Map(); // abs → raw
    const visit = el => {
      if (el.tagName === "IMG") {
        const raw = el.getAttribute("src") || "";
        const abs = el.currentSrc || absUrl(raw);
        if (raw && !raw.startsWith("data:") && abs) found.set(abs, raw);
      }
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg !== "none") {
        bg.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_, q, u) => { if (!u.startsWith("data:")) found.set(absUrl(u), u); return _; });
      }
    };
    for (const root of elements) {
      if (!root || root.nodeType !== 1) continue;
      visit(root);
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length && i < 1500; i++) visit(all[i]);
    }
    return Array.from(found.entries()).filter(([abs]) => abs && crossOrigin(abs));
  }

  async function prepareAssets(elements) {
    const urls = collectImageUrls(elements || []).filter(([abs]) => !assetCache.has(abs)).slice(0, 80);
    let used = 0;
    await pool(urls, 6, async ([abs, raw]) => {
      if (used > ASSET_BUDGET) return;
      const res = await rpc("fetch", { url: abs, as: "dataurl" }, 20000);
      if (!res || !res.dataUrl) return;
      used += res.dataUrl.length;
      assetCache.set(abs, res.dataUrl);
      assetCache.set(raw, res.dataUrl);
    });
  }
  function cachedAssetDataURL(src) {
    return assetCache.get(src) || assetCache.get(absUrl(src)) || null;
  }

  function usedFontFamilies(elements) {
    const families = new Set();
    for (const root of elements || []) {
      if (!root || root.nodeType !== 1) continue;
      const nodes = [root, ...Array.from(root.querySelectorAll("*")).slice(0, 800)];
      for (const n of nodes) {
        getComputedStyle(n).fontFamily.split(",").forEach(f => families.add(f.trim().replace(/^['"]|['"]$/g, "").toLowerCase()));
      }
    }
    return families;
  }

  function fontFaceRules(rules, out) {
    for (const rule of Array.from(rules || [])) {
      if (rule.type === 5) out.push(rule);
      else if (rule.cssRules) fontFaceRules(rule.cssRules, out);
    }
    return out;
  }

  async function prepareStyles(elements) {
    // 1. Cross-origin stylesheets the page cannot read: fetch + parse.
    const blocked = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try { void sheet.cssRules; } catch (_) { if (sheet.href && !sheetCache.has(sheet.href)) blocked.push(sheet.href); }
    }
    await pool(blocked.slice(0, 30), 4, async href => {
      const res = await rpc("fetch", { url: href, as: "text" }, 20000);
      if (!res || typeof res.text !== "string") return;
      const parsed = new CSSStyleSheet({ baseURL: href });
      parsed.replaceSync(res.text);
      sheetCache.set(href, parsed.cssRules);
    });

    // 2. @font-face binaries for the families the selection actually uses.
    const families = usedFontFamilies(elements);
    const wanted = [];
    const sheets = Array.from(document.styleSheets);
    for (const sheet of sheets) {
      let rules = null;
      try { rules = sheet.cssRules; } catch (_) { rules = sheet.href ? sheetCache.get(sheet.href) : null; }
      for (const rule of fontFaceRules(rules, [])) {
        const family = (rule.style.getPropertyValue("font-family") || "").trim().replace(/^['"]|['"]$/g, "").toLowerCase();
        if (!families.has(family)) continue;
        const src = rule.style.getPropertyValue("src") || "";
        const m = /url\(\s*(['"]?)([^'")]+)\1\s*\)/.exec(src); // first source is usually woff2
        if (!m || m[2].startsWith("data:")) continue;
        const abs = absUrl(m[2], sheet.href || document.baseURI);
        if (abs && !fontCache.has(abs)) wanted.push(abs);
      }
    }
    let used = 0;
    await pool(Array.from(new Set(wanted)).slice(0, 24), 4, async abs => {
      if (used > ASSET_BUDGET) return;
      const res = await rpc("fetch", { url: abs, as: "dataurl" }, 20000);
      if (!res || !res.dataUrl) return;
      used += res.dataUrl.length;
      fontCache.set(abs, res.dataUrl);
    });
  }
  const cachedStylesheetRules = href => sheetCache.get(href) || null;
  const cachedFontDataURL = url => fontCache.get(url) || null;

  // ── Test locators with re-find verification ──────────────────
  const TEST_ATTRS = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa"];
  const ROLE_TAGS = { BUTTON: "button", A: "link", H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading", SELECT: "combobox", TEXTAREA: "textbox", IMG: "img", NAV: "navigation", DIALOG: "dialog" };
  const cssEsc = v => (window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/[^\w-]/g, "\\$&"));
  const jsStr = v => "'" + String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, " ") + "'";
  const isEditor = el => !!(el.closest && el.closest(".ai-editor-root, .ai-editor-layer-host"));
  const norm = s => String(s || "").replace(/\s+/g, " ").trim();

  function roleOf(el) {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(/\s+/)[0];
    if (el.tagName === "INPUT") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      return { button: "button", submit: "button", reset: "button", checkbox: "checkbox", radio: "radio", range: "slider", search: "searchbox" }[t] || "textbox";
    }
    if (el.tagName === "A" && !el.hasAttribute("href")) return "";
    return ROLE_TAGS[el.tagName] || "";
  }
  function nameOf(el) {
    const aria = el.getAttribute("aria-label");
    if (aria) return norm(aria);
    const by = el.getAttribute("aria-labelledby");
    if (by) return norm(by.split(/\s+/).map(id => (document.getElementById(id) || {}).textContent || "").join(" "));
    if (el.tagName === "IMG") return norm(el.getAttribute("alt"));
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      if (el.id) { const l = document.querySelector(`label[for="${cssEsc(el.id)}"]`); if (l) return norm(l.textContent); }
      const wrap = el.closest("label"); if (wrap) return norm(wrap.textContent);
      return norm(el.getAttribute("placeholder") || el.getAttribute("title") || (el.type === "submit" ? el.value : ""));
    }
    return norm(el.innerText || el.textContent);
  }
  function countCss(sel) {
    try { return Array.from(document.querySelectorAll(sel)).filter(n => !isEditor(n)); } catch (_) { return null; }
  }
  function verdict(matches, el) {
    if (!matches) return "";
    if (matches.length === 1 && matches[0] === el) return "// ✓ 1 exact match";
    if (!matches.includes(el)) return "// ✗ does not match the selected element";
    return `// ⚠ ${matches.length} matches (target is #${matches.indexOf(el) + 1})`;
  }

  function uniqueCssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let seg = node.tagName.toLowerCase();
      if (node.id && !/\d{3,}|^[0-9]|:/.test(node.id)) { parts.unshift(`#${cssEsc(node.id)}`); break; }
      const test = TEST_ATTRS.find(a => node.getAttribute(a));
      if (test) { parts.unshift(`[${test}="${cssEsc(node.getAttribute(test))}"]`); break; }
      const stable = Array.from(node.classList).filter(c => /^[a-zA-Z][\w-]{1,40}$/.test(c) && !/\d{3,}|^(css|sc|jsx|svelte|emotion)-|__[a-z0-9]{5,}$/i.test(c)).slice(0, 2);
      if (stable.length) seg += "." + stable.map(cssEsc).join(".");
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter(c => c.tagName === node.tagName);
        if (same.length > 1) seg += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(seg);
      const candidate = parts.join(" > ");
      const m = countCss(candidate);
      if (m && m.length === 1 && m[0] === el) return candidate;
      node = parent;
    }
    return parts.join(" > ");
  }

  function buildTestLocators(el) {
    if (!el || el.nodeType !== 1) return null;
    const rows = [];
    let testSel = "";
    const push = (code, matches) => rows.push({ code, matches, line: `${code}  ${verdict(matches, el)}`.trim() });

    for (const attr of TEST_ATTRS) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const sel = `[${attr}="${cssEsc(v)}"]`;
      testSel = sel;
      push(attr === "data-testid" ? `page.getByTestId(${jsStr(v)})` : `page.locator(${jsStr(sel)})`, countCss(sel));
      break;
    }
    const role = roleOf(el);
    const name = role ? nameOf(el) : "";
    if (role && name && name.length <= 80) {
      const candidates = Array.from(document.querySelectorAll("*")).filter(n => !isEditor(n) && roleOf(n) === role && nameOf(n) === name);
      push(`page.getByRole(${jsStr(role)}, { name: ${jsStr(name)}, exact: true })`, candidates);
    }
    const ownText = norm(el.innerText || el.textContent);
    if (!role && ownText && ownText.length <= 60) {
      // Cheap textContent prefilter first: innerText forces layout per node.
      const textOf = n => norm(n.innerText || n.textContent);
      const candidates = Array.from(document.body.querySelectorAll("*"))
        .filter(n => n.childElementCount < 20 && (n.textContent || "").includes(ownText.slice(0, 20)) && !isEditor(n))
        .filter(n => textOf(n) === ownText && !Array.from(n.children).some(c => textOf(c) === ownText));
      push(`page.getByText(${jsStr(ownText)}, { exact: true })`, candidates);
    }
    const path = uniqueCssPath(el);
    if (path && path !== testSel) push(`page.locator(${jsStr(path)})`, countCss(path));

    rows.sort((a, b) => score(a) - score(b));
    return rows.map(r => r.line);
    function score(r) { return r.matches && r.matches.length === 1 && r.matches[0] === el ? 0 : r.matches && r.matches.includes(el) ? 1 : 2; }
  }

  // ── SPA navigation: reset like a reload, keep the panel ──────
  let lastUrl = location.href;
  function checkUrl() {
    if (location.href === lastUrl) return;
    const prev = new URL(lastUrl), next = new URL(location.href);
    lastUrl = location.href;
    if (prev.pathname === next.pathname && prev.search === next.search) return; // hash-only
    setTimeout(() => { try { window.__SELECTOR_ON_NAVIGATION__ && window.__SELECTOR_ON_NAVIGATION__(); } catch (_) {} }, 50);
  }
  window.addEventListener("popstate", checkUrl);
  const poll = setInterval(checkUrl, 500);
  teardown.push(() => { window.removeEventListener("popstate", checkUrl); clearInterval(poll); });

  // ── Host object ──────────────────────────────────────────────
  const HOST = {
    isExtension: true,
    pageShortcuts: true,
    initialSettings: settings,
    initialLang: cfg.lang === "en" ? "en" : "zh",
    activationShortcut: cfg.activationShortcut || "",
    get autoSaveScreenshots() { return settings.autoSaveScreenshots !== false; },
    screenshotClipboardContext: true,
    imageInlinePixelLimit: 4_000_000,
    uiExtras: [
      {
        type: "select", key: "screenshotScope",
        labelZh: "截图范围", labelEn: "Screenshot area",
        descZh: "整个元素会自动滚动拼接，不弹共享窗口", descEn: "Full element scrolls and stitches automatically",
        options: [
          { value: "fullElement", labelZh: "整个元素", labelEn: "Full element" },
          { value: "viewport", labelZh: "可见部分", labelEn: "Visible part" },
          { value: "fullPage", labelZh: "整页", labelEn: "Full page" },
        ],
      },
      { type: "toggle", key: "autoSaveScreenshots", labelZh: "自动保存 PNG", labelEn: "Auto-save PNG", descZh: "存到 下载/Selector，并把真实路径写进复制内容", descEn: "Saves to Downloads/Selector and adds the real path" },
      { type: "toggle", key: "inlineCrossOrigin", labelZh: "补齐跨域资源", labelEn: "Restore cross-origin assets", descZh: "写轮眼报告前抓取外部图片、样式和字体", descEn: "Fetch external images, styles and fonts first" },
      { type: "toggle", key: "followTabs", labelZh: "跟随标签页", labelEn: "Follow tabs", descZh: "切换标签、刷新、跳转后自动保持开启", descEn: "Stay on across tabs, reloads and navigation" },
    ],
    setSettings(next) {
      settings = Object.assign({}, next);
      rpc("setSettings", settings).catch(err => console.warn("[Selector] save settings failed", err));
    },
    setLang(lang) { rpc("setLang", lang).catch(() => {}); },
    onClosed() {
      // The core is gone: stop SPA polling and tell the worker to stop
      // following tabs (closing the panel = turning Selector off).
      rpc("closed").catch(() => {});
      setTimeout(() => { try { window.__SELECTOR_HOST_TEARDOWN__ && window.__SELECTOR_HOST_TEARDOWN__(); } catch (_) {} }, 0);
    },
    openOptions() { rpc("openOptions").catch(() => {}); },
    openShortcutSettings() { rpc("openShortcutSettings").catch(() => {}); },
    grabViewportFrame,
    captureRegion,
    downloadFile,
    prepareAssets,
    cachedAssetDataURL,
    prepareStyles,
    cachedStylesheetRules,
    cachedFontDataURL,
    buildTestLocators,
  };
  window.__SELECTOR_HOST__ = HOST;

  window.__SELECTOR_HOST_TEARDOWN__ = () => {
    teardown.forEach(fn => { try { fn(); } catch (_) {} });
    pending.forEach(p => clearTimeout(p.timer));
    pending.clear();
  };
})();
