// Stage 4 – fuzzy Wikidata search, only when the exact stages found nothing.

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
