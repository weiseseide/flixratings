// Network: per-host request limits, no cookies, back-off on 429/5xx.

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
