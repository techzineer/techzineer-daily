// Company colours (light, dark) for a story's company tag — always the company's main brand colour. Colours only, never logos.
// Hand-checked colours live in brands.json. Any company not listed there gets its main colour looked up once by the AI
// and saved in data/brand-colors.json, so every brand on a card or in a video wears its own colour.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "brands.json"), "utf8"));
const LEARNED_FILE = path.join(HERE, "..", "data", "brand-colors.json");
let learned = {};
try { learned = JSON.parse(fs.readFileSync(LEARNED_FILE, "utf8")).brands || {}; } catch {}

const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const HEX = /^#[0-9a-f]{6}$/i;
export const darkOf = h => "#" + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * .27).toString(16).padStart(2, "0")).join("");

export function tintFor(co) {
  const c = norm(co);
  if (!c || c === "industry") return null;
  for (const b of cfg.brands) if (b.names.some(n => norm(n) === c)) return b.c;             // exact name first
  for (const [n, t] of Object.entries(learned)) if (norm(n) === c) return t;
  for (const b of cfg.brands) if (b.names.some(n => c.startsWith(norm(n) + " "))) return b.c; // "Siemens Healthineers" → Siemens
  return null;
}
export const DEFAULT_TINT = cfg.default;

// Look up the main brand colour for companies we don't know yet (a few per run), and remember them.
export async function learnBrandColors(companies, askJSON, max = 15) {
  const todo = [...new Set(companies.filter(c => c && norm(c) !== "industry" && !tintFor(c)))].slice(0, max);
  if (!todo.length || !askJSON) return 0;
  let got = 0;
  try {
    const j = await askJSON(`For each company below, give its main (primary) brand colour as used in its logo, as a 6-digit hex code.
If a company uses several colours, give the primary one (the most prominent colour of its logo). If its logo is only black or white, give "#1a1a1a".
If you don't know the company, give null.
Companies: ${JSON.stringify(todo)}
Answer only JSON: {"colors": {"<company exactly as given>": "#rrggbb" | null}}`, { maxTokens: 600, temperature: 0 });
    for (const [name, hex] of Object.entries(j?.colors || {})) {
      if (!todo.includes(name) || !HEX.test(String(hex || ""))) continue;
      learned[name] = [hex.toLowerCase(), darkOf(hex)]; got++;
    }
  } catch (e) { console.log("Brand colour lookup skipped:", e.message); }
  if (got) {
    fs.mkdirSync(path.dirname(LEARNED_FILE), { recursive: true });
    fs.writeFileSync(LEARNED_FILE, JSON.stringify({ _help: "Main brand colours looked up automatically for companies not in scripts/brands.json. Fix a wrong one by adding the company to brands.json.", brands: learned }, null, 1) + "\n");
    console.log(`Learned brand colours for ${got} new compan${got === 1 ? "y" : "ies"}.`);
  }
  return got;
}
