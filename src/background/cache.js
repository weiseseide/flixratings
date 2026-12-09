// Local cache (storage.local): keys, lifetimes, clean-up.

const CACHE_PREFIX = "v4:"; // bump = old rating results are ignored and purged (IMDb mapping "m:" is kept)
const TTL_HIT = 24 * 3600 * 1000;       // 1 day
const TTL_MISS = 3 * 24 * 3600 * 1000;  // 3 days ("not found" rarely changes; saves Wikidata requests)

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

async function clearCache() {
  const all = await browser.storage.local.get(null);
  await browser.storage.local.remove(Object.keys(all).filter((k) => /^(v\d+|m):/.test(k)));
  return true;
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
