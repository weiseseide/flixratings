// Finds tiles, paints badges, reacts to Netflix re-rendering and settings changes.

const io = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    io.unobserve(en.target);
    const info = hostInfo.get(en.target);
    if (info) bump(infoKey(info), 1);
  }
});

let lastCount = -1;
const logCount = (n) => {
  if (n !== lastCount) console.info(`[flixRatings] ${n} Kacheln gefunden`);
  lastCount = n;
};

function scan() {
  scanModals();
  if (!badgesOn) return;
  const newIds = [];
  const found = tiles();
  logCount(found.length);
  for (const tile of found) {
    const info = extract(tile, false) || extract(tile.parentElement?.closest(TILE_SEL) || tile, false);
    if (!info) continue;
    const host = hostFor(tile);
    const k = infoKey(info);
    if (host.dataset.nrhKey !== k) {
      host.dataset.nrhKey = k;
      hostInfo.set(host, info);
      io.observe(host);
      if (results.has(k)) { applyBadge(host, results.get(k)); continue; }
      applyBadge(host, null);
      if (info.netflixId && !inflight.has(k)) newIds.push(info.netflixId);
      fetchInfo(info).then((d) => paint(k, d));
    } else if (!host.querySelector(":scope > .nrh-lb")) {
      applyBadge(host, results.get(k) || null); // Netflix re-rendered and dropped the badge
    }
  }
  if (newIds.length) browser.runtime.sendMessage({ type: "prefetchNf", ids: newIds }).catch(() => {});
}

// Throttle, not debounce: Netflix mutates the DOM constantly.
let scanQueued = false;
new MutationObserver(() => {
  if (scanQueued) return;
  scanQueued = true;
  setTimeout(() => { scanQueued = false; scan(); }, 300);
}).observe(document.documentElement, { childList: true, subtree: true });
setInterval(scan, 2000);

browser.storage.sync.get("badges")
  .then(({ badges }) => { badgesOn = badges !== false; })
  .catch(() => {})
  .finally(scan);
browser.storage.onChanged.addListener((ch, area) => {
  if (area !== "sync" || !ch.badges) return;
  badgesOn = ch.badges.newValue !== false;
  document.querySelectorAll("[data-nrh-key]").forEach((h) => {
    h.querySelector(":scope > .nrh-lb")?.remove();
    delete h.dataset.nrhKey;
  });
  scan();
});
