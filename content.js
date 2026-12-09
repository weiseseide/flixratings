// Content script: puts the Letterboxd rating in the bottom-left corner of every Netflix tile.
(() => {
  const TILE_SEL = ".title-card-container, .slider-item, .title-card, [data-uia='title-card']";
  // New Netflix layout: tiles are <a href="/browse?jbv=<id>" aria-label="<title>"> with an image inside
  const LINK_SEL = "a[href*='jbv='], a[href*='/watch/'], a[href*='/title/']";
  const HOVER_SEL = `.previewModal--container, ${TILE_SEL}, ${LINK_SEL}, .boxart-container`;
  const BOX_SEL = ".boxart-container";
  const MAX_PARALLEL = 8;

  const results = new Map();   // key -> data (page memory; background holds the real cache)
  const inflight = new Map();  // key -> Promise
  const hostInfo = new WeakMap();
  const queue = [];
  let running = 0;
  let badgesOn = true;
  let hovered = null;          // info of the tile under the mouse (for the "I" correction key)
  let lastCardInfo = null;     // tile under a preview modal (modal has no ID link)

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

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const fmtCount = (n) => {
    if (!n) return "";
    if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "").replace(".", ",")}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "").replace(".", ",")}k`;
    return String(n);
  };

  /* ---------- Request queue (parallel, visible tiles first, each tile paints on its own) ---------- */

  function fetchInfo(info, prio = 0) {
    const k = infoKey(info);
    if (results.has(k)) return Promise.resolve(results.get(k));
    if (inflight.has(k)) { bump(k, prio); return inflight.get(k); }
    const p = new Promise((resolve) => { queue.push({ k, info, resolve, prio }); pump(); }).then((d) => {
      inflight.delete(k);
      if (d && !d.error) results.set(k, d);
      return d;
    });
    inflight.set(k, p);
    return p;
  }

  function bump(k, prio) {
    const q = queue.find((x) => x.k === k);
    if (q && prio > q.prio) q.prio = prio;
  }

  function pump() {
    while (running < MAX_PARALLEL && queue.length) {
      let idx = queue.findIndex((x) => x.prio > 0);
      if (idx < 0) idx = 0;
      const [{ info, resolve }] = queue.splice(idx, 1);
      running++;
      browser.runtime.sendMessage({ type: "lookup", ...info })
        .catch((e) => ({ error: String(e.message || e) }))
        .then((d) => { running--; resolve(d); pump(); });
    }
  }

  /* ---------- Badge: bottom-left, Letterboxd only ---------- */

  function applyBadge(host, data) {
    host.querySelector(":scope > .nrh-lb")?.remove();
    if (!badgesOn) return;
    const b = el("span", "nrh-lb");
    const logo = el("span", "nrh-logo"); // source mark: rating comes from Letterboxd
    logo.append(el("i"), el("i"), el("i"));
    b.append(logo);

    const lb = data?.ratings?.letterboxd;
    if (!data) {
      b.classList.add("is-loading");
      b.append(el("span", "nrh-spin"));
    } else if (data.error) {
      b.classList.add("is-error");
      b.append(el("span", null, "!"));
    } else if (data.series) {
      b.classList.add("is-none");
      b.append(el("span", null, "Serie"));
    } else if (lb?.value == null) {
      b.classList.add("is-none");
      b.append(el("span", null, "–"));
    } else {
      const v = el("span", "nrh-val");
      v.append(el("strong", null, Number(lb.value).toFixed(1).replace(".", ",")), "/5");
      b.append(v);
      if (lb.count) b.append(el("span", "nrh-count", fmtCount(lb.count)));
    }
    host.classList.add("nrh-host");
    host.append(b);
  }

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
  const SERIES_TEXT = /\b(Serie|Miniserie|Staffeln?|Folgen|Episoden|Limited Series|Seasons?|Episodes)\b/i;
  function modalIsSeries(m) {
    const leafText = (sel) => {
      let t = "";
      for (const n of m.querySelectorAll(sel))
        if (!n.closest(".nrh-modal") && n.children.length === 0) t += " " + n.textContent;
      return t;
    };
    // known metadata areas first; if Netflix renamed them, fall back to the whole card
    const t = leafText(".previewModal--info *, .videoMetadata--container *, [data-uia*='metadata'] *") || leafText("*");
    return SERIES_TEXT.test(t);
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

  function paint(k, d) {
    document.querySelectorAll(`[data-nrh-key="${CSS.escape(k)}"]`).forEach((h) => applyBadge(h, d));
  }

  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const info = hostInfo.get(en.target);
      if (info) bump(infoKey(info), 1);
    }
  });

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

  let lastCount = -1;
  const logCount = (n) => {
    if (n !== lastCount) console.info(`[flixRatings] ${n} Kacheln gefunden`);
    lastCount = n;
  };
  const hostFor = (tile) =>
    tile.querySelector("[data-uia='card-image-focus-host']") ||
    tile.querySelector(BOX_SEL) ||
    tile.querySelector("img")?.parentElement ||
    tile;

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
})();
