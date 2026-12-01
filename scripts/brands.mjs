// Company colours (light, dark) for a story's company tag — always the company's main brand colour. Colours only, never logos.
// Colours live in brands.json. A company not listed there gets the standard "unknown company" blue.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "brands.json"), "utf8"));

const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const darkOf = h => "#" + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * .27).toString(16).padStart(2, "0")).join("");

export function tintFor(co, { unknown = true } = {}) {
  const c = norm(co);
  if (!c || c === "industry") return null;
  for (const b of cfg.brands) if (b.names.some(n => norm(n) === c)) return b.c;             // exact name first
  for (const b of cfg.brands) if (b.names.some(n => c.startsWith(norm(n) + " "))) return b.c; // "Siemens Healthineers" → Siemens
  return unknown ? cfg.unknown : null;                                                         // company with no colour of its own
}
export const DEFAULT_TINT = cfg.default;

