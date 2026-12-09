// Runs the stages in order until one finds an IMDb ID.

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
