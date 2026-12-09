// Netflix title -> rating, with cache; manual corrections; series marks; prefetch.

// Netflix bonus material that is not a film or series of its own
const EXTRA_RE = /\b(bestiarium|trailer|teaser|making[\s-]of|behind the scenes|hinter den kulissen|featurette|recap)\b/i;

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
