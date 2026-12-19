<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="Selector — point at any web element and copy structured context for your AI coding assistant">
</p>

A bookmarklet for selecting web elements and copying structured context into Claude Code, Codex, Cursor, or any AI coding assistant.

https://github.com/user-attachments/assets/fb8e9271-d7e0-487f-b013-106cc4c5a40f

## Install

1. Visit the **[install page](https://idonecc.github.io/selector/)**
2. Drag the **Selector** button to your bookmarks bar (one-time)
3. Done

The install page follows your browser language and includes an English / Chinese toggle.

## Usage

Open any web page, click the **Selector** bookmark.

| Action | What it does |
|---|---|
| **Click** | Select an element |
| **Shift + Click** | Add to selection |
| **Drag** | Marquee select multiple elements |
| **↑ / ↓** | Navigate to parent / child element |
| **← / →** | Navigate to previous / next sibling |
| **✎ button** | Add per-element instruction |
| **⌘C** | Copy prompt to clipboard |
| **⌘M** | Copy selected content as Markdown |
| **⌘⇧C** | Copy selected area screenshot |
| **⌘Z** | Undo last selection change |
| **F2** | Pause / resume element selection |
| **Esc** | Clear the current selection or close the current popover |

Copied prompts include the element name, stable locator, semantic location, and React details, with CSS, layout, parent, or HTML context added only when useful. Long URLs are reduced to the route and key query values.

Enable **Sharingan mode** for higher-fidelity recreation. **⌘C** then captures document context, geometry, sanitized DOM, effective styles and states, fonts, animations, media, React details, and nearby context. Small reports go to the clipboard; large ones download as `.md` files.

With **Screenshot + text combined** enabled, **⌘C** copies the prompt and selected-area screenshot, downloads the PNG, and adds its local path to the prompt for text-only AI inputs.

## Example output

```
Page: https://example.com/dashboard?tab=overview

1. Hero "Welcome to the Dashboard" <h1>
   selector: [data-testid="hero-title"]
   locator: heading "Welcome to the Dashboard"
   source: src/components/Hero.tsx:12
   react: Layout › Hero
   instruction: Make this red and larger

2. nav "Home Settings Profile Logout" <nav>
   locator: nav "Home Settings Profile Logout"
   inside: main "Dashboard"
   instruction: Add an "Analytics" link after "Settings"
```

For long filtered pages, the copied prompt is shortened like this:

```
Page: http://localhost:3000/campaigns/2079fa76-9c77-4900-b11a-086f4464ff2b/settlement
Query: date_from=2026-05-23, date_to=2026-06-22, creator_ids ×2
```

## How it works

Selector injects its compiled assets into the current page and runs entirely client-side — no data is sent anywhere. The build bundles the editor and Sharingan mode into the bookmark, so it works offline after installation.

## Selector Pro extension

This fork ships an open-source Chrome extension (`extension/`) that implements the core's `window.__SELECTOR_HOST__` seam — the same capabilities as the commercial [Selector Pro](https://selector-pro.org/).
本 fork 自带一个开源 Chrome 扩展（`extension/`），通过核心预留的 `window.__SELECTOR_HOST__` 接口实现 Pro 版能力。

| | Bookmarklet / 书签版 | Extension / 扩展版 |
|---|---|---|
| 选准 | 选择器 + 附近内容 | 另附 Playwright 测试定位，并回查是否 **唯一命中** 该元素（`// ✓ 1 exact match`）；截图的真实保存路径一并写入 |
| 换页面 | 每页重新点书签 | 快捷键（默认 `Alt+Shift+S`）、工具栏、右键菜单唤起；切标签、刷新、SPA 跳转后保持开启 |
| 长元素截图 | 走浏览器共享窗口，只截可见部分 | `captureVisibleTab` 自动滚动拼接整个元素，不弹窗；同时复制上下文 + 图片，PNG 存到 `下载/Selector/` |
| 缺图缺样式 | 跨域图片 / CSS / 字体读不到 | 写轮眼报告前由扩展抓取跨域图片、样式表和 `@font-face` 字体并内联 |
| 按习惯用 | 固定按键，设置存在当前站点 | 唤起、复制、截图 + 上下文、Markdown 各自可设快捷键；设置存 `chrome.storage.sync` 跨设备同步 |

### Install / 安装

```bash
npm ci
npm run build:ext        # → dist-extension/
```

Chrome → `chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选 `dist-extension/`。
改唤起快捷键：`chrome://extensions/shortcuts`；其他设置在扩展的「选项」页或面板齿轮里。

### Files

- `extension/background.js` — 唤起、跨标签/刷新重注入、截图、下载（返回真实路径）、跨域资源抓取
- `extension/bridge.js` — ISOLATED world 中转，页面核心 ↔ service worker，推送同步设置
- `extension/host.js` — MAIN world 的 `__SELECTOR_HOST__` 实现（长截图拼接、资源缓存、测试定位）
- `extension/options.*` — 设置页

## Development

```bash
git clone https://github.com/idonecc/selector.git
cd selector
npm ci
npm run build
# Source files:
#   assets/editor.css     — styles for the in-page editor UI
#   src/*.js              — editor source fragments assembled by scripts/build.js
#   src/sharingan.js      — Sharingan-mode replication report, inlined at build time
# Push to main — GitHub Actions builds dist/ and deploys GitHub Pages
```

<p align="center">
  <a href="https://github.com/oil-oil/beautify-github-readme"><img src="./assets/readme/made-with-beautify.svg" width="300" alt="README made with beautify-github-readme"></a>
</p>

## License

MIT
