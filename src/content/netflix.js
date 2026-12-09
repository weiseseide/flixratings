// Everything that knows Netflix' page structure: selectors, title/ID extraction, tiles.

const TILE_SEL = ".title-card-container, .slider-item, .title-card, [data-uia='title-card']";
// New Netflix layout: tiles are <a href="/browse?jbv=<id>" aria-label="<title>"> with an image inside
const LINK_SEL = "a[href*='jbv='], a[href*='/watch/'], a[href*='/title/']";
const HOVER_SEL = `.previewModal--container, ${TILE_SEL}, ${LINK_SEL}, .boxart-container`;
const BOX_SEL = ".boxart-container";

const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
const idFromHref = (h) =>
  (h || "").match(/\/(?:watch|title)\/(\d+)/)?.[1] ||
  (h || "").match(/[?&]jbv=(\d+)/)?.[1] ||
  null;
const infoKey = (i) => i.netflixId || `${i.title}|${i.year || ""}`;

function extract(card, remember = true) {
  let title = null, year = null;
  const isModal = card.matches(".previewModal--container");
  if (isModal) {
    const logo = card.querySelector(
      ".previewModal--player-titleTreatment-logo, .previewModal--boxart, img[alt]"
    );
    title = logo?.getAttribute("alt") || logo?.getAttribute("title");
    const m = card.querySelector(".year, [data-uia*='year']")?.textContent.match(/\b(19|20)\d{2}\b/);
    if (m) year = parseInt(m[0], 10);
  }
  const link = (card.matches(LINK_SEL) ? card : null) || card.querySelector(LINK_SEL);
  let netflixId = idFromHref(link?.getAttribute("href"));
  if (!netflixId && isModal) netflixId = new URLSearchParams(location.search).get("jbv");

  if (!title) {
    const a = card.querySelector("a[aria-label]") || (card.matches("a[aria-label]") ? card : null);
    title = a?.getAttribute("aria-label");
  }
  if (!title) title = card.querySelector(".fallback-text")?.textContent;
  if (!title) title = card.querySelector("img[alt]")?.getAttribute("alt");
  title = clean(title);
  if (!title) return null;

  if (isModal && !netflixId && lastCardInfo?.title.toLowerCase() === title.toLowerCase())
    netflixId = lastCardInfo.netflixId;
  const info = { title, year, netflixId };
  if (!isModal && remember) lastCardInfo = info;
  return info;
}

// Known Netflix tile classes + layout-independent fallback:
// any sizeable title image (with alt text) inside a link / clickable tile.
function tiles() {
  const cands = [
    ...document.querySelectorAll(TILE_SEL),
    ...[...document.querySelectorAll(LINK_SEL)].filter((a) => a.querySelector("img")),
  ].filter((t) => !t.closest(".previewModal--container, .billboard, [data-uia='billboard']"));
  // keep the innermost element per tile (e.g. the link inside an old-style .title-card)
  const set = new Set(cands);
  return cands.filter((t) => ![...set].some((o) => o !== t && t.contains(o)));
}

const hostFor = (tile) =>
  tile.querySelector("[data-uia='card-image-focus-host']") ||
  tile.querySelector(BOX_SEL) ||
  tile.querySelector("img")?.parentElement ||
  tile;
