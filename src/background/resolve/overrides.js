// Stage 1 – the user's own mapping (key "I" on a tile).

async function getOverrides() {
  return (await browser.storage.local.get("overrides")).overrides || {};
}
const ovKeys = (netflixId, title) =>
  [netflixId && `nf:${netflixId}`, title && `t:${norm(title)}`].filter(Boolean);

async function fromOverrides(netflixId, title) {
  const ov = await getOverrides();
  for (const k of ovKeys(netflixId, title)) if (ov[k]) return { ...ov[k], source: "eigene Tabelle" };
  return null;
}
