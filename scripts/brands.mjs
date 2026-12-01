// Company colours (light, dark) for a story's company tag — always the company's main brand colour. Colours only, never logos.
// Hand-picked colours live in brands.json. A company not listed there gets its logo colour looked up once by the AI and
// saved in data/brand-colors.json. If the lookup can't find it, the company uses the TechZineer blue.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "brands.json"), "utf8"));
const LEARNED_FILE = path.join(HERE, "..", "data", "brand-colors.json");
let learned = {};
try { learned = JSON.parse(fs.readFileSync(LEARNED_FILE, "utf8")).brands || {}; } catch {}
const HEX = /^#[0-9a-f]{6}$/i;

const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const darkOf = h => "#" + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * .27).toString(16).padStart(2, "0")).join("");

export function tintFor(co, { unknown = true } = {}) {
  const c = norm(co);
  if (!c || c === "industry") return null;
  for (const b of cfg.brands) if (b.names.some(n => norm(n) === c)) return b.c;             // exact name first
  for (const [n, t] of Object.entries(learned)) if (norm(n) === c && t) return t;           // logo colour looked up earlier
  for (const b of cfg.brands) if (b.names.some(n => c.startsWith(norm(n) + " "))) return b.c; // "Siemens Healthineers" → Siemens
  return unknown ? cfg.unknown : null;                                                         // company with no colour of its own
}
export const DEFAULT_TINT = cfg.default;


const listed = c => { const x = norm(c); return cfg.brands.some(b => b.names.some(n => norm(n) === x || x.startsWith(norm(n) + " "))) || Object.keys(learned).some(n => norm(n) === x); };

// Look up the logo colour of companies we haven't seen yet (a few per run), and remember them.
export async function learnBrandColors(companies, askJSON, max = 15) {
  const todo = [...new Set(companies.filter(c => c && norm(c) !== "industry" && !listed(c)))].slice(0, max);
  if (!todo.length || !askJSON) return 0;
  let got = 0;
  try {
    const j = await askJSON(`For each company below, give the colour of its logo as a 6-digit hex code.
If the logo has several colours, give its main (most prominent) colour. If the logo is only black, grey or white, give "#1a1a1a".
If you don't know the company or its logo, give null.
Companies: ${JSON.stringify(todo)}
Answer only JSON: {"colors": {"<company exactly as given>": "#rrggbb" | null}}`, { maxTokens: 600, temperature: 0 });
    for (const [name, hex] of Object.entries(j?.colors || {})) {
      if (!todo.includes(name) || !HEX.test(String(hex || ""))) continue;
      learned[name] = [hex.toLowerCase(), darkOf(hex)]; got++;
    }
  } catch (e) { console.log("Brand colour lookup skipped:", e.message); }
  if (got) {
    fs.mkdirSync(path.dirname(LEARNED_FILE), { recursive: true });
    fs.writeFileSync(LEARNED_FILE, JSON.stringify({ _help: "Logo colours looked up automatically for companies not in scripts/brands.json. Fix a wrong one by adding the company to brands.json.", brands: learned }, null, 1) + "\n");
    console.log(`Learned logo colours for ${got} new compan${got === 1 ? "y" : "ies"}.`);
  }
  return got;
}
