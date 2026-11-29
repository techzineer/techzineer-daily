// Company colours (light, dark) for a story's company tag. Colours only, never logos.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const cfg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "brands.json"), "utf8"));
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function tintFor(co) {
  const c = norm(co);
  if (!c || c === "industry") return null;
  for (const b of cfg.brands) if (b.names.some(n => { const x = norm(n); return c === x || c.startsWith(x + " "); })) return b.c;
  return null;
}
export const DEFAULT_TINT = cfg.default;
