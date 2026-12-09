// Stages 2+3 – exact Wikidata lookups (Netflix ID batch, exact title).

function sparql(q) {
  return getJSON(
    "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q),
    { headers: { Accept: "application/sparql-results+json", "Api-User-Agent": "flixRatings-firefox-addon/1.2" } }
  );
}

// Wikidata "instance of" (P31) values that mean "series". Letterboxd lists hardly any series,
// so a series without rating is shown as "Serie" instead of "–".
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
