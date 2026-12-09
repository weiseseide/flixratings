// Small rating badge in the bottom-left corner of each tile.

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

function paint(k, d) {
  document.querySelectorAll(`[data-nrh-key="${CSS.escape(k)}"]`).forEach((h) => applyBadge(h, d));
}
