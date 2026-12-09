// Loads an add-on's background and content scripts exactly in manifest order, each as its own
// classic script in one shared global (like Firefox does), with stubbed browser/DOM APIs.
// Fails on duplicate top-level names, missing references at load time, or a broken first scan.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const mf = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
const noop = () => {};
const storageArea = { get: async () => ({}), set: async () => {}, remove: async () => {} };
const browser = {
  storage: { local: storageArea, sync: storageArea, onChanged: { addListener: noop } },
  runtime: { onMessage: { addListener: noop }, sendMessage: async () => ({}), openOptionsPage: noop },
};
const fakeEl = () => ({ querySelector: () => null, querySelectorAll: () => [], append: noop, remove: noop, classList: { add: noop, remove: noop, contains: () => false }, dataset: {}, style: {}, addEventListener: noop });
const document = { ...fakeEl(), documentElement: fakeEl(), body: fakeEl(), createElement: fakeEl, getElementById: () => null, addEventListener: noop };
class Obs { observe() {} unobserve() {} disconnect() {} }

function load(kind, files, extra = {}) {
  const ctx = vm.createContext({ browser, console, setTimeout, clearTimeout, setInterval: () => 0, URL, URLSearchParams, Promise, Date, Math, JSON, fetch: async () => { throw new Error("no network in test"); }, ...extra });
  for (const f of files) {
    try { vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: f }); }
    catch (e) { console.error(`FEHLER (${kind}) in ${f}: ${e.message}`); process.exit(1); }
  }
  return ctx;
}

load("background", mf.background.scripts);
const cs = mf.content_scripts[0].js;
const ctx = load("content", cs, { document, location: { search: "" }, MutationObserver: Obs, IntersectionObserver: Obs, CSS: { escape: (s) => s }, getComputedStyle: () => ({}), prompt: () => null, alert: noop });
await new Promise((r) => setTimeout(r, 50)); // let the async start-up (storage.get().finally(scan)) run
const scanFn = vm.runInContext("typeof scan", ctx);
if (scanFn !== "function") { console.error("FEHLER: scan() nicht definiert"); process.exit(1); }
vm.runInContext("scan()", ctx);
console.log(`${path.basename(dir)}: ${mf.background.scripts.length} Hintergrund- und ${cs.length} Inhaltsdateien laden fehlerfrei, scan() läuft`);
