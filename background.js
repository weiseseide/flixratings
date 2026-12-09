// Background: resolves a Netflix title to an IMDb ID (multi-stage), then fetches ratings.
const CACHE_PREFIX = "v3:";
const TTL_HIT = 24 * 3600 * 1000;       // 1 day
const TTL_MISS = 3 * 24 * 3600 * 1000;  // 3 days ("not found" rarely changes; saves Wikidata requests)
// Netflix bonus material that is not a film or series of its own
const EXTRA_RE = /\b(bestiarium|trailer|teaser|making[\s-]of|behind the scenes|hinter den kulissen|featurette|recap)\b/i;

const norm = (s) =>
  (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const yearOf = (s) => {
  const m = String(s || "").match(/\b(18|19|20)\d{2}\b/);
  return m ? parseInt(m[0], 10) : null;
};

/* ---------- Per-host concurrency limits (lots of parallel tiles, but don't get blocked) ---------- */
const LIMITS = {
  "query.wikidata.org": 2,
  "www.wikidata.org": 2,
  "letterboxd.com": 6,
  "api.themoviedb.org": 8,
};
const active = {};
const waiters = {};
const pausedUntil = {}; // host -> timestamp; set when a host says "too many requests"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function lfetch(url, opts, attempt = 0) {
  const h = new URL(url).host;
  const max = LIMITS[h] || 4;
  while ((active[h] || 0) >= max) await new Promise((r) => (waiters[h] ||= []).push(r));
  active[h] = (active[h] || 0) + 1;
  let r;
  try {
    const wait = (pausedUntil[h] || 0) - Date.now();
    if (wait > 0) await sleep(wait);
    r = await fetch(url, { ...opts, credentials: "omit" }); // never send cookies to third parties
  } finally {
    active[h]--;
    waiters[h]?.shift()?.();
  }
  // Rate limited: pause the whole host (honouring Retry-After), then retry instead of hammering on.
  if ([429, 502, 503, 504].includes(r.status) && attempt < 3) {
    const ra = parseInt(r.headers.get("Retry-After") || "", 10);
    const ms = (Number.isFinite(ra) ? ra * 1000 : 2000 * 2 ** attempt) + Math.random() * 500;
    pausedUntil[h] = Math.max(pausedUntil[h] || 0, Date.now() + ms);
    return lfetch(url, opts, attempt + 1);
  }
  return r;
}

async function getJSON(url, opts) {
  const r = await lfetch(url, opts);
  if (!r.ok) throw new Error(`${r.status} ${new URL(url).host}`);
  return r.json();
}

/* ---------- Stage 1: user's own lookup table ---------- */

async function getOverrides() {
  return (await browser.storage.local.get("overrides")).overrides || {};
}
const ovKeys = (netflixId, title) =>
  [netflixId && `nf:${netflixId}`, title && `t:${norm(title)}`].filter(Boolean);

async function fromOverrides(netflixId, title) {
  const ov = await getOverrides();
  for (const k of ovKeys(netflixId, title)) if (ov[k]) return { ...ov[k], source: "eigene Tabelle" };
  return null;
}

/* ---------- Stage 2+3: Wikidata ---------- */

function sparql(q) {
  return getJSON(
    "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q),
    { headers: { Accept: "application/sparql-results+json", "Api-User-Agent": "flixRatings-firefox-addon/1.2" } }
  );
}

// Wikidata "instance of" (P31) values that mean "series". Letterboxd only lists films,
// so for these we skip the Letterboxd request entirely.
const SERIES_TYPES = new Set([
  "Q5398426",  // television series
  "Q1259759",  // miniseries
  "Q581714",   // animated television series
  "Q63952888", // anime television series
  "Q526877",   // web series
  "Q15416",    // television program
  "Q3464665",  // television series season
  "Q21191270", // television series episode
]);
const qid = (uri) => (uri || "").split("/").pop();

// Groups SPARQL rows by IMDb ID (one item can return several rows, e.g. multiple release dates).
function groupRows(rows) {
  const by = new Map();
  for (const b of rows) {
    const id = b.imdb?.value;
    if (!id?.startsWith("tt")) continue;
    const e = by.get(id) || { id, title: null, year: null, hasNetflix: false, series: false };
    e.title ||= b.en?.value || b.label?.value || null;
    const y = yearOf(b.date?.value);
    if (y && (!e.year || y < e.year)) e.year = y;
    if (b.nf) e.hasNetflix = true;
    if (b.type && SERIES_TYPES.has(qid(b.type.value))) e.series = true;
    by.set(id, e);
  }
  return [...by.values()];
}

// Batched: all Netflix IDs requested within ~60 ms go out as one SPARQL query (chunks of 150).
const nfMap = new Map();      // netflixId -> hit | null
let nfPending = new Map();    // netflixId -> [{resolve, reject}]
let nfTimer = null;

function wikidataByNetflixId(netflixId) {
  if (!/^\d+$/.test(netflixId || "")) return Promise.resolve(null);
  if (nfMap.has(netflixId)) return Promise.resolve(nfMap.get(netflixId));
  return new Promise((resolve, reject) => {
    if (!nfPending.has(netflixId)) nfPending.set(netflixId, []);
    nfPending.get(netflixId).push({ resolve, reject });
    nfTimer ||= setTimeout(flushNf, 60);
  });
}

async function flushNf() {
  const pending = nfPending;
  nfPending = new Map();
  nfTimer = null;
  const ids = [...pending.keys()];
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    try {
      const d = await sparql(`
        SELECT ?nf ?imdb ?en ?date ?type WHERE {
          VALUES ?nf { ${chunk.map((x) => `"${x}"`).join(" ")} }
          ?item wdt:P1874 ?nf; wdt:P345 ?imdb.
          OPTIONAL { ?item rdfs:label ?en FILTER(lang(?en) = "en") }
          OPTIONAL { ?item wdt:P577 ?date }
          OPTIONAL { ?item wdt:P31 ?type }
        }`);
      const rowsByNf = new Map();
      for (const b of d.results.bindings) {
        const nf = b.nf.value;
        if (!rowsByNf.has(nf)) rowsByNf.set(nf, []);
        rowsByNf.get(nf).push(b);
      }
      for (const id of chunk) {
        const [hit] = groupRows(rowsByNf.get(id) || []);
        const val = hit ? { ...hit, source: "Wikidata (Netflix-ID)" } : null;
        nfMap.set(id, val);
        pending.get(id).forEach((p) => p.resolve(val));
      }
    } catch (e) {
      for (const id of chunk) pending.get(id).forEach((p) => p.reject(e));
    }
  }
}

async function wikidataByTitle(title, year) {
  const lit = JSON.stringify(title); // valid SPARQL string literal
  const d = await sparql(`
    SELECT ?imdb ?en ?date ?nf ?type WHERE {
      VALUES ?l { ${lit}@de ${lit}@en }
      ?item rdfs:label|skos:altLabel ?l; wdt:P345 ?imdb.
      OPTIONAL { ?item rdfs:label ?en FILTER(lang(?en) = "en") }
      OPTIONAL { ?item wdt:P577 ?date }
      OPTIONAL { ?item wdt:P1874 ?nf }
      OPTIONAL { ?item wdt:P31 ?type }
    } LIMIT 80`);
  const cands = groupRows(d.results.bindings);
  if (!cands.length) return null;
  let best = null, bestScore = -Infinity;
  for (const c of cands) {
    let s = 0;
    if (c.hasNetflix) s += 20;               // it's on Netflix somewhere -> likely the one
    if (year && c.year) s += Math.abs(c.year - year) <= 1 ? 40 : -20;
    if (s > bestScore) { bestScore = s; best = c; }
  }
  // Without year and without a Netflix hint, several namesakes = too uncertain
  if (cands.length > 1 && bestScore <= 0) return null;
  return { ...best, source: "Wikidata (Titel)" };
}

/* ---------- Stage 3b: fuzzy Wikidata search (only runs when the exact stages found nothing) ----------
   Uses Wikidata's normal search box API (all languages, tolerant of dashes/punctuation), then reads
   the IMDb ID + type of the few candidates in one request. To avoid wrong ratings a candidate must
   still match the name exactly after normalising; the shortened "main title" (text before ':' or
   ' – ') is only accepted when exactly one work carries that name. */

const WD_API = "https://www.wikidata.org/w/api.php?format=json&origin=*&";
const wdApi = (params) =>
  getJSON(WD_API + new URLSearchParams(params), { headers: { "Api-User-Agent": "flixRatings-firefox-addon/1.2" } });

function mainTitle(title) {
  const m = title.match(/^(.{3,}?)\s*(?::|\s[–—-]\s)\s*\S/);
  return m ? m[1].trim() : null;
}

async function wdSearchNames(q) {
  const hits = new Map(); // qid -> Set(normalised names that matched)
  for (const language of ["de", "en"]) {
    const d = await wdApi({ action: "wbsearchentities", type: "item", limit: "10", language, uselang: language, search: q });
    for (const s of d.search || []) {
      const names = hits.get(s.id) || new Set();
      [s.label, s.match?.text, ...(s.aliases || [])].forEach((n) => n && names.add(norm(n)));
      hits.set(s.id, names);
    }
    if (hits.size) break; // German search found something; skip the English round trip
  }
  return hits;
}

async function wikidataFuzzy(title, year) {
  const full = norm(title);
  const short = mainTitle(title);
  const tries = [{ q: title, want: full, strict: false }];
  if (short && norm(short) !== full) tries.push({ q: short, want: norm(short), strict: true });

  for (const { q, want, strict } of tries) {
    const hits = await wdSearchNames(q);
    // full title: a name must match exactly. Main title only: the work must itself carry a
    // subtitle after that main title ("Gladbeck: The Hostage Crisis"), so "Mission" alone never
    // matches some unrelated film that is just called "Mission".
    // Full title: exact name, or the title plus a subtitle ("The Handmaid's Tale – Der Report der
    // Magd"); the latter only wins if it is clearly the Netflix one (see scoring below).
    const withSub = (names) => [...names].some((n) => n.startsWith(want + " "));
    const ok = (names) => (strict ? withSub(names) : names.has(want) || withSub(names));
    const ids = [...hits].filter(([, names]) => ok(names)).map(([id]) => id).slice(0, 8);
    if (!ids.length) continue;
    const exactIds = new Set(ids.filter((id) => hits.get(id).has(want)));
    const d = await wdApi({ action: "wbgetentities", ids: ids.join("|"), props: "claims|labels", languages: "en|de" });
    const cands = [];
    for (const id of ids) {
      const c = d.entities?.[id]?.claims || {};
      const imdb = c.P345?.map((x) => x.mainsnak?.datavalue?.value).find((v) => /^tt\d+$/.test(v || ""));
      if (!imdb) continue; // not a film/series (IMDb title IDs only exist for works)
      const types = (c.P31 || []).map((x) => x.mainsnak?.datavalue?.value?.id);
      const years = (c.P577 || []).map((x) => yearOf(x.mainsnak?.datavalue?.value?.time)).filter(Boolean);
      const e = d.entities[id].labels || {};
      cands.push({
        id: imdb,
        title: e.en?.value || e.de?.value || null,
        year: years.length ? Math.min(...years) : null,
        series: types.some((t) => SERIES_TYPES.has(t)),
        hasNetflix: !!c.P1874,
        exact: exactIds.has(id),
      });
    }
    if (!cands.length) continue;
    // Netflix ID on the item (+20) beats a mere exact name (+10); a matching year beats both.
    const score = (c) =>
      (c.hasNetflix ? 20 : 0) + (c.exact && !strict ? 10 : 0) +
      (year && c.year ? (Math.abs(c.year - year) <= 1 ? 40 : -40) : 0);
    const ranked = cands.map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s);
    const [top, second] = ranked;
    if (second && second.s === top.s) continue;          // tie = can't tell which one: show nothing
    if (!strict && !top.c.exact && !top.c.hasNetflix) continue; // subtitle-only match needs Netflix proof
    if (strict && ranked.length > 1 && !(year && top.s >= 40)) continue; // "Sing" -> which one?
    return { ...top.c, source: strict ? "Wikidata-Suche (Haupttitel)" : "Wikidata-Suche" };
  }
  return null;
}

/* ---------- Stage 4: TMDB (optional key, German search) ---------- */

async function tmdb(title, year, key) {
  const bearer = key.length > 40;
  const opts = bearer ? { headers: { Authorization: `Bearer ${key}` } } : undefined;
  const auth = bearer ? "" : `&api_key=${encodeURIComponent(key)}`;
  const base = "https://api.themoviedb.org/3";
  const s = await getJSON(
    `${base}/search/multi?query=${encodeURIComponent(title)}&language=de-DE&include_adult=false${auth}`,
    opts
  );
  const wanted = norm(title);
  const cands = (s.results || []).filter((r) => r.media_type === "movie" || r.media_type === "tv");
  let best = null, bestScore = -Infinity;
  cands.forEach((r, i) => {
    const names = [r.title, r.name, r.original_title, r.original_name].map(norm);
    const y = yearOf(r.release_date || r.first_air_date);
    let sc = -i * 2;
    if (names.includes(wanted)) sc += 50;
    if (year && y) sc += Math.abs(y - year) <= 1 ? 30 : -15;
    if (sc > bestScore) { bestScore = sc; best = { r, y }; }
  });
  if (!best) return null;
  const { r, y } = best;
  const ext = await getJSON(`${base}/${r.media_type}/${r.id}/external_ids?x=1${auth}`, opts);
  if (!ext.imdb_id) return null;
  return {
    id: ext.imdb_id,
    title: r.original_title || r.original_name || r.title || r.name,
    year: y,
    type: r.media_type === "tv" ? "tvSeries" : "movie",
    series: r.media_type === "tv",
    source: "TMDB",
  };
}

async function resolve({ title, year, netflixId }) {
  const { tmdbKey } = await browser.storage.sync.get("tmdbKey");
  const stages = [
    () => fromOverrides(netflixId, title),
    () => wikidataByNetflixId(netflixId),
    () => wikidataByTitle(title, year),
    () => wikidataFuzzy(title, year),
    () => (tmdbKey ? tmdb(title, year, tmdbKey) : null),
  ];
  let lastErr = null;
  for (const stage of stages) {
    try {
      const hit = await stage();
      if (hit?.id) return hit;
    } catch (e) {
      lastErr = e; // try next stage
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

/* ---------- Ratings ---------- */

async function letterboxd(imdbId) {
  const r = await lfetch(`https://letterboxd.com/imdb/${imdbId}/`, { credentials: "omit" });
  if (!r.ok) return null;
  const html = await r.text();
  let value = null, count = null;
  const ld = html.match(/"aggregateRating":\{[^}]*\}/);
  if (ld) {
    try {
      const a = JSON.parse(ld[0].slice('"aggregateRating":'.length));
      value = a.ratingValue ?? null;
      count = a.ratingCount ?? null;
    } catch {}
  }
  if (value == null) {
    const m = html.match(/name="twitter:data2" content="([\d.]+) out of 5"/);
    if (m) value = parseFloat(m[1]);
  }
  return value == null ? null : { url: r.url, value, count };
}

async function ratingsFor(imdbId) {
  const lb = await letterboxd(imdbId);
  return lb ? { letterboxd: lb } : {};
}

/* ---------- Lookup with cache ---------- */

// Two caches, both only in this browser (storage.local):
//  v3:<key>  rating result, refreshed after TTL_HIT (1 day) – only Letterboxd is asked again
//  m:<key>   Netflix title -> IMDb ID, kept for MAP_TTL (30 days) – that mapping practically
//            never changes, so Wikidata/TMDB are not asked again on every reload or every day
const MAP_TTL = 30 * 24 * 3600 * 1000;
const idPart = ({ title, year, netflixId }) =>
  netflixId ? `nf:${netflixId}` : `t:${norm(title)}|${year || ""}`;
const cacheKey = (info) => CACHE_PREFIX + idPart(info);
const mapKey = (info) => "m:" + idPart(info);

async function cachedMatch(info) {
  const k = mapKey(info);
  const c = (await browser.storage.local.get(k))[k];
  return c && Date.now() - c.t < MAP_TTL ? c.match : null;
}

async function lookup(info, { fresh = false } = {}) {
  const key = cacheKey(info);
  if (!fresh) {
    const c = (await browser.storage.local.get(key))[key];
    if (c && Date.now() - c.t < (c.miss ? TTL_MISS : TTL_HIT)) return c.data;
  }
  let data;
  if (EXTRA_RE.test(info.title || "")) {
    // Bonus material (trailers, making-of, "Bestiarium" …) is not a film: don't search at all.
    data = { extra: true };
    await browser.storage.local.set({ [key]: { t: Date.now(), miss: false, data } });
    return data;
  }
  try {
    let match = fresh ? null : await cachedMatch(info);
    if (!match) {
      match = await resolve(info);
      if (match) await browser.storage.local.set({ [mapKey(info)]: { t: Date.now(), match } });
    }
    if (!match) {
      data = { notFound: true };
    } else {
      // Letterboxd lists films and some (mini/docu) series, so always ask; a series without a
      // rating is then shown as "Serie" instead of "–".
      const ratings = await ratingsFor(match.id);
      data = { match, ratings };
      if (match.series && !ratings.letterboxd) data.series = true;
    }
  } catch (e) {
    return { error: String(e.message || e) }; // network errors are not cached
  }
  const miss = !data.series && (data.notFound || !Object.keys(data.ratings || {}).length);
  await browser.storage.local.set({ [key]: { t: Date.now(), miss, data } });
  return data;
}

async function clearCache() {
  const all = await browser.storage.local.get(null);
  await browser.storage.local.remove(Object.keys(all).filter((k) => /^(v\d+|m):/.test(k)));
  return true;
}

// Manual correction: store mapping under Netflix ID (and title as fallback key).
async function setOverride({ netflixId, title, imdbId }) {
  const ov = await getOverrides();
  const keys = ovKeys(netflixId, title);
  if (!imdbId) {
    keys.forEach((k) => delete ov[k]);
  } else {
    const entry = { id: imdbId, title: null, year: null, netflixTitle: title };
    keys.forEach((k) => (ov[k] = entry));
  }
  await browser.storage.local.set({ overrides: ov });
  return lookup({ title, netflixId }, { fresh: true });
}

// Delete expired cache entries so storage doesn't grow forever (at start-up and every 6 hours).
async function purgeExpired() {
  const all = await browser.storage.local.get(null);
  const now = Date.now();
  const old = Object.entries(all)
    .filter(([k, v]) =>
      (/^v\d+:/.test(k) && (!k.startsWith(CACHE_PREFIX) || now - v.t >= (v.miss ? TTL_MISS : TTL_HIT))) ||
      (k.startsWith("m:") && now - v.t >= MAP_TTL))
    .map(([k]) => k);
  if (old.length) await browser.storage.local.remove(old);
}
purgeExpired().catch(() => {});
setInterval(() => purgeExpired().catch(() => {}), 6 * 3600 * 1000);

// The content script saw "Serie / Staffeln" in Netflix's preview card: store that, so the tile
// shows "Serie" next time too (only if there is no Letterboxd rating anyway).
async function markSeries(info) {
  const key = cacheKey(info);
  const c = (await browser.storage.local.get(key))[key];
  if (!c || c.data?.ratings?.letterboxd || c.data?.extra) return false;
  c.data = { ...c.data, series: true };
  c.miss = false;
  await browser.storage.local.set({ [key]: c });
  return true;
}

// Warm up Wikidata only for Netflix IDs we don't already know (otherwise every page reload
// would send all visible IDs to Wikidata again).
async function prefetchNf(ids) {
  const keys = ids.flatMap((id) => [cacheKey({ netflixId: id }), mapKey({ netflixId: id })]);
  const have = await browser.storage.local.get(keys);
  for (const id of ids) {
    const c = have[cacheKey({ netflixId: id })];
    const fresh = c && Date.now() - c.t < (c.miss ? TTL_MISS : TTL_HIT);
    if (!fresh && !have[mapKey({ netflixId: id })]) wikidataByNetflixId(id).catch(() => {});
  }
  return true;
}

browser.runtime.onMessage.addListener((msg) => {
  switch (msg?.type) {
    case "lookup": return lookup(msg);
    case "prefetchNf":
      return prefetchNf(msg.ids || []);
    case "setOverride": return setOverride(msg);
    case "markSeries": return markSeries(msg);
    case "clearCache": return clearCache();
  }
});
