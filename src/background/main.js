// Entry point: message handling from the content script, periodic cache clean-up.

purgeExpired().catch(() => {});
setInterval(() => purgeExpired().catch(() => {}), 6 * 3600 * 1000);

browser.runtime.onMessage.addListener((msg) => {
  switch (msg?.type) {
    case "lookup": return lookup(msg);
    case "prefetchNf":
      return prefetchNf(msg.ids || []);
    case "setOverride": return setOverride(msg);
    case "markSeries": return markSeries(msg);
    case "clearCache": return clearCache();
  }
});
