// Offline tests: real background scripts, fake network – no requests to Wikidata/Letterboxd.
// Run: node tests/offline.test.mjs
// Offline tests: real background.js, fake network (no requests to Wikidata/Letterboxd).
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const calls = [];
let routes = [];
const fakeFetch = async (url) => {
  calls.push(String(url));
  for (const [re, body, status = 200] of routes) if (re.test(url))
    return { ok: status < 400, status, url: String(url), headers: { get: () => null }, json: async () => body, text: async () => body };
  throw new Error("unexpected request " + url);
};
const store = {};
let listener;
const browser = {
  storage: { local: { get: async (k) => (k == null ? { ...store } : Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, store[x]]))), set: async (o) => Object.assign(store, o), remove: async () => {} }, sync: { get: async () => ({}) } },
  runtime: { onMessage: { addListener: (f) => (listener = f) } },
};
const ctx = vm.createContext({ browser, fetch: fakeFetch, URL, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, console, Date, Math, JSON, Promise, encodeURIComponent });
// load background scripts in manifest order, each as its own classic script (like Firefox)
{
  const path = await import("node:path");
  const dir = process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), "..");
  const mf = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  for (const f of mf.background.scripts) vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: f });
}
const run = (code) => vm.runInContext(code, ctx);
const reset = () => { calls.length = 0; for (const k in store) delete store[k]; };
const sparqlEmpty = { results: { bindings: [] } };
const uri = (q) => ({ value: "http://www.wikidata.org/entity/" + q });

// 1. helpers
assert.equal(run(`mainTitle("Gladbeck: Das Geiseldrama")`), "Gladbeck");
assert.equal(run(`mainTitle("Sing - Die Show deines Lebens")`), "Sing");
assert.equal(run(`mainTitle("Emily in Paris")`), null);
assert.ok(run(`EXTRA_RE.test("The Witcher: Staffel 1 – Bestiarium (Teil 1)")`));
assert.ok(!run(`EXTRA_RE.test("Ein Minecraft Film")`));

// 2. series via Netflix-ID: no Letterboxd request
reset();
routes = [[/query\.wikidata\.org/, { results: { bindings: [{ nf: { value: "70195800" }, imdb: { value: "tt1632701" }, en: { value: "Suits" }, type: uri("Q5398426") }] } }]];
let r;
routes.push([/letterboxd\.com/, "IMDb ID Not found"]);
r = await listener({ type: "lookup", netflixId: "70195800", title: "Suits" });
assert.equal(r.series, true, "series without Letterboxd rating is marked as series");

// 2b. series that Letterboxd DOES list keeps its rating
reset();
routes = [[/query\.wikidata\.org/, { results: { bindings: [{ nf: { value: "81040344" }, imdb: { value: "tt10919420" }, type: uri("Q5398426") }] } }],
  [/letterboxd\.com/, '"aggregateRating":{"ratingValue":3.9,"ratingCount":9}']];
r = await listener({ type: "lookup", netflixId: "81040344", title: "Squid Game" });
assert.equal(r.ratings.letterboxd.value, 3.9);
assert.ok(!r.series);

// 3. bonus material: no request at all
reset();
r = await listener({ type: "lookup", netflixId: "81555914", title: "The Witcher: Staffel 1 – Bestiarium (Teil 1)" });
assert.equal(r.extra, true);
assert.equal(calls.length, 0);

// 4. fuzzy search finds a film whose German label uses an en dash
reset();
routes = [
  [/query\.wikidata\.org/, sparqlEmpty],
  [/wbsearchentities/, { search: [{ id: "Q1", label: "Sing – Die Show deines Lebens", match: { text: "Sing – Die Show deines Lebens" } }, { id: "Q2", label: "Sing", match: { text: "Sing" } }] }],
  [/wbgetentities/, { entities: { Q1: { labels: { en: { value: "Sing" } }, claims: { P345: [{ mainsnak: { datavalue: { value: "tt3470600" } } }], P31: [{ mainsnak: { datavalue: { value: { id: "Q202866" } } } }], P577: [{ mainsnak: { datavalue: { value: { time: "+2016-09-11T00:00:00Z" } } } }] } } } }],
  [/letterboxd\.com\/imdb\/tt3470600/, '"aggregateRating":{"ratingValue":3.4,"ratingCount":100}'],
];
r = await listener({ type: "lookup", netflixId: "81475311", title: "Sing - Die Show deines Lebens" });
assert.equal(r.match?.id, "tt3470600");
assert.equal(r.match?.source, "Wikidata-Suche");
assert.equal(r.ratings.letterboxd.value, 3.4);

// 5. main-title fallback must NOT pick an unrelated film that is only called "Mission"
reset();
routes = [
  [/query\.wikidata\.org/, sparqlEmpty],
  [/wbsearchentities.*search=Mission(&|$)/, { search: [{ id: "Q9", label: "Mission", match: { text: "Mission" } }] }],
  [/wbsearchentities/, { search: [] }],
];
r = await listener({ type: "lookup", netflixId: "999", title: "Mission: Unbekannter Untertitel" });
assert.equal(r.notFound, true);
assert.ok(!calls.some((u) => u.includes("wbgetentities")), "no candidate should even be loaded");

// 6. main-title fallback accepts a single work that carries the same main title + subtitle
reset();
routes = [
  [/query\.wikidata\.org/, sparqlEmpty],
  [/wbsearchentities.*search=Gladbeck(&|$)/, { search: [{ id: "Q5", label: "Gladbeck: The Hostage Crisis", match: { text: "Gladbeck: The Hostage Crisis" } }] }],
  [/wbsearchentities/, { search: [] }],
  [/wbgetentities/, { entities: { Q5: { labels: {}, claims: { P345: [{ mainsnak: { datavalue: { value: "tt22001234" } } }] } } } }],
  [/letterboxd\.com/, "no rating here"],
];
r = await listener({ type: "lookup", netflixId: "81446276", title: "Gladbeck: Das Geiseldrama" });
assert.equal(r.match?.id, "tt22001234");
assert.equal(r.match?.source, "Wikidata-Suche (Haupttitel)");

// 7. exact stage still first: a Netflix-ID hit never triggers the fuzzy search
reset();
routes = [
  [/query\.wikidata\.org/, { results: { bindings: [{ nf: { value: "1" }, imdb: { value: "tt0120616" }, type: uri("Q11424") }] } }],
  [/letterboxd\.com/, '"aggregateRating":{"ratingValue":3.6,"ratingCount":5}'],
];
r = await listener({ type: "lookup", netflixId: "1", title: "Die Mumie" });
assert.equal(r.ratings.letterboxd.value, 3.6);
assert.ok(!calls.some((u) => u.includes("www.wikidata.org")));

console.log("alle 8 Offline-Tests bestanden");
