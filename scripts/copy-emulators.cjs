// SPDX-License-Identifier: GPL-3.0-or-later
// Copies EmulatorJS and the bundled libretro cores into public/ejs so the app works offline.
// Only the single-threaded variants are copied (WebGL2 and legacy); threaded builds need
// cross-origin isolation, which the native WebViews do not provide.
//
// Every bundled core allows commercial distribution (GPL/AGPL/MPL). "npm" cores come from the
// @emulatorjs packages; "built" cores are compiled by the build-cores workflow into
// player/cores/dist because EmulatorJS does not publish them.
const fs = require("node:fs");
const path = require("node:path");

// Runs from the app repo root: node_modules/ and public/ live there.
const root = process.cwd();
const src = path.join(root, "node_modules/@emulatorjs");
const out = path.join(root, "public/ejs");
const { npm, built } = require("../cores.json");
const builtDir = path.join(__dirname, "../cores/dist");

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(src, "emulatorjs/data"), out, {
  recursive: true,
  filter: (p) => !p.includes(`${path.sep}cores${path.sep}`) || p.endsWith(`${path.sep}cores`),
});
fs.mkdirSync(path.join(out, "cores/reports"), { recursive: true });
function copyCore(core, dir, required) {
  for (const f of [`${core}-wasm.data`, `${core}-legacy-wasm.data`]) {
    const from = path.join(dir, f);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(out, "cores", f));
    else if (!f.includes("legacy")) {
      if (required) throw new Error(`missing core ${from}`);
      console.warn(`warning: ${core} is not built yet; run the build-cores workflow (its games will not start)`);
      return;
    }
  }
  const report = path.join(dir, `reports/${core}.json`);
  if (fs.existsSync(report)) fs.copyFileSync(report, path.join(out, `cores/reports/${core}.json`));
}
for (const core of npm) copyCore(core, path.join(src, `core-${core}`), true);
for (const core of built) copyCore(core, builtDir, false);
const cores = [...npm, ...built];
// The npm package ships unminified sources only. loader.js looks for emulator.min.js/.css,
// so bundle the sources in loader order (plain concatenation of classic scripts).
const order = ["emulator.js", "nipplejs.js", "shaders.js", "storage.js", "gamepad.js", "GameManager.js", "socket.io.min.js", "compression.js"];
let bundle = order.map((f) => fs.readFileSync(path.join(out, "src", f), "utf8")).join("\n;\n");

// Point systems at the commercially licensed cores we ship instead of EmulatorJS's defaults.
const coreMap = {
  // fceumm makes iOS reload the game page mid-play (seen on an iPhone XR); nestopia runs fine.
  '"nes": ["fceumm", "nestopia"]': '"nes": ["nestopia"]',
  // bsnes made iOS reload the game page and Mesen-S ran at 9 fps on a low-end Android tablet;
  // Supafaust (Mednafen's snes_faust) is built for weak ARM devices.
  '"snes": ["snes9x"]': '"snes": ["supafaust"]',
  '"segaMS": ["smsplus", "genesis_plus_gx", "picodrive"]': '"segaMS": ["gearsystem"]',
  '"segaMD": ["genesis_plus_gx", "picodrive"]': '"segaMD": ["clownmdemu"]',
  '"segaGG": ["genesis_plus_gx"]': '"segaGG": ["gearsystem"]',
};
for (const [from, to] of Object.entries(coreMap)) {
  if (!bundle.includes(from)) throw new Error(`EmulatorJS core table changed, cannot find ${from}`);
  bundle = bundle.replace(from, to);
}
// EmulatorJS's bottom menu bar never opens: NostaljiBox has its own game menu (game-ui.js). Keep it
// from opening when the game starts and on mouse moves or clicks (iOS turns taps near the bottom
// edge into mouse moves that open it); play.css also hides it.
const menuPatches = {
  "            this.menu.open();\n            if (this.isSafari && this.isMobile) {": "            if (this.isSafari && this.isMobile) {",
  "        this.createBottomMenuBarListeners = () => {": "        this.createBottomMenuBarListeners = () => {};\n        const unusedMenuBarListeners = () => {",
};
for (const [from, to] of Object.entries(menuPatches)) {
  if (bundle.split(from).length !== 2) throw new Error(`EmulatorJS menu bar code changed, cannot find ${from}`);
  bundle = bundle.replace(from, to);
}
// The app never contacts EmulatorJS's servers. Every core is bundled, so its fallback that downloads
// a missing core from the EmulatorJS CDN (executable code from the internet, which App Store rule
// 2.5.2 forbids) goes; so does the update check that runs whenever the page host is "localhost",
// which inside the iOS and Android web views it always is.
const networkPatches = {
  "    checkForUpdates() {\n": "    checkForUpdates() {\n        return; // NostaljiBox: no update check against the EmulatorJS CDN\n",
  'fetch("https://cdn.emulatorjs.org/stable/data/version.json")': 'fetch("data:,")',
  "res = await this.downloadFile(`https://cdn.emulatorjs.org/${version}/data/${corePath}`,":
    "res = await this.downloadFile(corePath, // NostaljiBox: no core downloads from the EmulatorJS CDN\n",
};
for (const [from, to] of Object.entries(networkPatches)) {
  if (bundle.split(from).length !== 2) throw new Error(`EmulatorJS network code changed, cannot find ${from}`);
  bundle = bundle.replace(from, to);
}
if (/fetch\(\s*["'`]https:\/\/cdn\.emulatorjs\.org|downloadFile\(\s*`https:\/\/cdn\.emulatorjs\.org/.test(bundle)) {
  throw new Error("EmulatorJS still downloads from cdn.emulatorjs.org");
}
fs.writeFileSync(path.join(out, "emulator.min.js"), bundle);
fs.copyFileSync(path.join(out, "emulator.css"), path.join(out, "emulator.min.css"));
console.log(`copied EmulatorJS + ${cores.length} cores to public/ejs`);
