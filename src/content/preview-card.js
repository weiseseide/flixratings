// Bigger rating + Letterboxd link in Netflix' hover preview card; series detection.

/* ---------- Hover preview card: bigger rating + clickable link to the Letterboxd page ---------- */

const MODAL_SEL = ".previewModal--container";
const safeLbUrl = (u) => (/^https:\/\/letterboxd\.com\//.test(u || "") ? u : null);

function applyModal(host, data) {
  host.querySelector(":scope > .nrh-modal")?.remove();
  const lb = data?.ratings?.letterboxd;
  const url = safeLbUrl(lb?.url);
  const box = url ? el("a", "nrh-modal") : el("span", "nrh-modal");
  if (url) {
    box.href = url;
    box.target = "_blank";
    box.rel = "noopener noreferrer";
    box.title = "Film auf Letterboxd öffnen";
    // keep Netflix from treating the click as "open title"
    for (const ev of ["click", "mousedown", "mouseup", "pointerdown", "pointerup"])
      box.addEventListener(ev, (e) => e.stopPropagation());
  }
  const logo = el("span", "nrh-logo");
  logo.append(el("i"), el("i"), el("i"));
  box.append(logo);
  if (!data) {
    box.append(el("span", "nrh-spin"));
  } else if (data.error) {
    box.append(el("span", null, "Bewertung nicht geladen"));
  } else if (data.series) {
    box.append(el("span", null, "Letterboxd: nicht für Serien verfügbar"));
  } else if (lb?.value == null) {
    box.append(el("span", null, "Keine Letterboxd-Bewertung"));
  } else {
    const v = el("span", "nrh-val");
    v.append(el("strong", null, Number(lb.value).toFixed(1).replace(".", ",")), "/5");
    box.append(v);
    if (lb.count) box.append(el("span", "nrh-count", `${fmtCount(lb.count)} Bewertungen`));
    box.append(el("span", "nrh-src", url ? "Letterboxd ↗" : "Letterboxd"));
  }
  host.classList.add("nrh-host");
  host.append(box);
}

// Netflix itself says in the preview card whether a title is a series ("Serie · 3 Staffeln",
// "Folgen", "Miniserie" …). That is more reliable than Wikidata, so we use it.
// Titles you are in the middle of only show the episode, abbreviated: "St. 1: Flg. 8", "S1:E8".
const SERIES_TEXT = new RegExp(
  [
    String.raw`\b(Serie|Miniserie|Staffeln?|Folgen?|Episoden?|Limited Series|Seasons?|Episodes?)\b`,
    String.raw`\bSt\.\s*\d+`,          // St. 1
    String.raw`\bFlg\.\s*\d+`,         // Flg. 8
    String.raw`\bS\d+\s*:\s*E\d+\b`,   // S1:E8
    String.raw`\bEp\.\s*\d+`,          // Ep. 8
  ].join("|"),
  "i"
);
// All visible text of the card (every text node, also inside nested <b>/<span>), except our own badge.
function cardText(m) {
  const parts = [];
  const walker = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode())
    if (!n.parentElement?.closest(".nrh-modal")) parts.push(n.nodeValue);
  return parts.join(" ");
}
function modalIsSeries(m) {
  return SERIES_TEXT.test(cardText(m));
}

// A series without Letterboxd rating: remember it (background cache) and update all views.
function markSeries(info, k) {
  const cur = results.get(k);
  if (!cur || cur.error || cur.series || cur.ratings?.letterboxd) return;
  const d = { ...cur, series: true };
  results.set(k, d);
  paint(k, d);
  browser.runtime.sendMessage({ type: "markSeries", ...info }).catch(() => {});
}

function scanModals() {
  for (const m of document.querySelectorAll(MODAL_SEL)) {
    const info = extract(m, false);
    if (!info) continue;
    const host = m.querySelector(".previewModal--player_container") || m;
    const k = infoKey(info);
    if (modalIsSeries(m)) markSeries(info, k);
    const state = k + "|" + (results.get(k)?.series ? "s" : "");
    if (host.dataset.nrhModalKey === state && host.querySelector(":scope > .nrh-modal")) continue;
    host.dataset.nrhModalKey = state;
    applyModal(host, results.get(k) || null);
    if (!results.has(k))
      fetchInfo(info, 1).then((d) => {
        if (!host.isConnected) return;
        if (modalIsSeries(m)) markSeries(info, k);
        host.dataset.nrhModalKey = k + "|" + (results.get(k)?.series ? "s" : "");
        applyModal(host, results.get(k) || d);
      });
  }
}
