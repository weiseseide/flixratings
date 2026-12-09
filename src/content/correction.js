// Manual correction: hover a tile, press "I", paste an IMDb link.

/* ---------- Correction: hover a tile, press "I", paste IMDb link/ID ---------- */

document.addEventListener("mouseover", (e) => {
  const card = e.target.closest?.(HOVER_SEL);
  hovered = card ? extract(card) : null;
}, { passive: true });

document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "i" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.("input, textarea, [contenteditable='true']")) return;
  if (!hovered) return;
  e.preventDefault();
  e.stopPropagation();
  const { title, netflixId } = hovered;
  const input = prompt(
    `Falsche Bewertung bei „${title}“?\nIMDb-Link oder IMDb-ID des richtigen Titels einfügen\n(leer lassen = eigene Zuordnung löschen):`
  );
  if (input === null) return;
  const imdbId = input.match(/tt\d{5,}/)?.[0] || null;
  if (input.trim() && !imdbId) { alert("Keine gültige IMDb-ID gefunden (Format: tt1234567)."); return; }
  const k = infoKey(hovered);
  results.delete(k);
  paint(k, null);
  browser.runtime.sendMessage({ type: "setOverride", title, netflixId, imdbId })
    .catch((err) => ({ error: String(err.message || err) }))
    .then((d) => { if (d && !d.error) results.set(k, d); paint(k, d); });
}, true);
