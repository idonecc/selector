// Packages the Chrome extension into dist-extension/ (load it via
// chrome://extensions → "Load unpacked"). Run after scripts/build.js so the
// flat core bundle dist/assets/editor.js is fresh.
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const src = path.join(root, "extension");
const out = path.join(root, "dist-extension");
const core = path.join(root, "dist", "assets", "editor.js");

if (!fs.existsSync(core)) throw new Error("dist/assets/editor.js missing — run `npm run build` first");

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
fs.mkdirSync(path.join(out, "vendor"), { recursive: true });
fs.copyFileSync(core, path.join(out, "vendor", "editor.js"));
fs.copyFileSync(path.join(root, "assets", "editor.css"), path.join(out, "vendor", "editor.css"));

// Every file the manifest / injector references must exist.
const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
const referenced = [
  manifest.background.service_worker,
  manifest.options_page,
  ...Object.values(manifest.icons),
  "defaults.js", "bridge.js", "host.js", "options.js", "options.css",
  "vendor/editor.js", "vendor/editor.css",
];
for (const file of referenced) {
  if (!fs.existsSync(path.join(out, file))) throw new Error(`extension file missing: ${file}`);
}
for (const file of ["background.js", "bridge.js", "host.js", "options.js", "defaults.js"]) {
  new Function(fs.readFileSync(path.join(out, file), "utf8")); // syntax check
}
console.log(`Extension v${manifest.version} → ${path.relative(root, out)}/`);
