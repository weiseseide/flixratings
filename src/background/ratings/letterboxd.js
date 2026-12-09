// Reads the public average rating from the Letterboxd page of an IMDb ID.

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
