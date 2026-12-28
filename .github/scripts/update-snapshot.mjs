// Keeps the menu built into index.html (var SNAP) equal to the master sheet, so that first-time visitors
// see the current menu while the page is still fetching the latest data.
// Uses the same public data window as the page itself: no spreadsheet access and no secrets.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = process.argv[2] || "index.html";
const html = readFileSync(FILE, "utf8");
const urls = [...html.matchAll(/var DATA_URL = "(https:\/\/script\.google\.com\/[^"]+)";/g)];
const snaps = [...html.matchAll(/^  var SNAP = (.*);$/gm)];
if (urls.length !== 1 || snaps.length !== 1) throw new Error("DATA_URL or SNAP line not found exactly once in " + FILE);
const url = process.env.DATA_URL_OVERRIDE || urls[0][1];

const NEED = {
  categories: ["category_id", "menu_type", "sort", "title", "visible"],
  items: ["item_id", "category_id", "sort", "name", "price", "status"],
  badges: ["badge_id", "label"],
  settings: ["key", "value"],
};

async function load() {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const raw = await r.json();
  const out = { ...raw }; // extra tables and columns are kept as they are
  for (const [name, cols] of Object.entries(NEED)) {
    const t = raw[name];
    if (!Array.isArray(t) || !Array.isArray(t[0])) throw new Error("missing table: " + name);
    for (const c of cols) if (!t[0].includes(c)) throw new Error("missing column: " + name + "." + c);
  }
  for (const type of ["drink", "food"]) {
    const h = out.categories[0], ih = out.items[0];
    const ids = out.categories.slice(1).filter((r) => r[h.indexOf("menu_type")] === type).map((r) => r[h.indexOf("category_id")]);
    if (!out.items.slice(1).some((r) => ids.includes(r[ih.indexOf("category_id")]))) throw new Error("no " + type + " items");
  }
  return out;
}

let data;
for (let i = 1; ; i++) {
  try { data = await load(); break; }
  catch (e) {
    console.log(`attempt ${i}: ${e.message}`);
    if (i === 3) throw e; // keep the current snapshot
    await new Promise((r) => setTimeout(r, 5000 * i));
  }
}

// Safe inside <script>: "<" cannot close the tag, and line separators cannot break the line.
const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
if (json === snaps[0][1]) {
  console.log("snapshot is up to date");
} else {
  writeFileSync(FILE, html.replace(snaps[0][0], () => "  var SNAP = " + json + ";"));
  console.log(`snapshot updated (${data.items.length - 1} items)`);
}
