// Request queue: parallel lookups, visible tiles first.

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
