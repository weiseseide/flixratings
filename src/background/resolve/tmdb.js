// Stage 5 – TMDB search (only with the user's own API key).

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
