// Small helpers: title normalisation, year parsing, sleep.

const norm = (s) =>
  (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const yearOf = (s) => {
  const m = String(s || "").match(/\b(18|19|20)\d{2}\b/);
  return m ? parseInt(m[0], 10) : null;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
