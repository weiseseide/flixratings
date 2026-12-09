const $ = (id) => document.getElementById(id);
const flash = (msg, color = "green") => {
  $("status").style.color = color;
  $("status").textContent = msg;
  setTimeout(() => ($("status").textContent = ""), 2500);
};

async function load() {
  const { tmdbKey } = await browser.storage.sync.get("tmdbKey");
  $("tmdb").value = tmdbKey || "";
  const { badges } = await browser.storage.sync.get("badges");
  $("badges").checked = badges !== false;
  const { overrides } = await browser.storage.local.get("overrides");
  $("ov").value = JSON.stringify(overrides || {}, null, 2);
}
load();

$("save").addEventListener("click", async () => {
  await browser.storage.sync.set({ tmdbKey: $("tmdb").value.trim() });
  await browser.runtime.sendMessage({ type: "clearCache" });
  flash("Gespeichert ✓");
});

$("clear").addEventListener("click", async () => {
  await browser.runtime.sendMessage({ type: "clearCache" });
  flash("Cache geleert ✓");
});

$("saveOv").addEventListener("click", async () => {
  let ov;
  try {
    ov = JSON.parse($("ov").value || "{}");
    if (typeof ov !== "object" || Array.isArray(ov)) throw new Error("Objekt erwartet");
  } catch (e) {
    flash(`Ungültiges JSON: ${e.message}`, "crimson");
    return;
  }
  await browser.storage.local.set({ overrides: ov });
  await browser.runtime.sendMessage({ type: "clearCache" });
  flash("Zuordnungen gespeichert ✓");
});

$("badges").addEventListener("change", () => browser.storage.sync.set({ badges: $("badges").checked }));
