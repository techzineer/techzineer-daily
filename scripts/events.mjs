#!/usr/bin/env node
// Finds upcoming trade shows and industry events in the news (Canada, the rest of North America,
// worldwide) and adds them to public/events.json as "pending". Nothing appears in the app or on the website
// until you approve it in the Control room (Events). Past events are hidden automatically.
//
//   node scripts/events.mjs          (runs inside the news workflow, free GitHub Models)

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Parser from "rss-parser";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = process.env.EVENTS_FILE || path.join(ROOT, "public", "events.json");
const SEEN = process.env.EVENTS_SEEN_FILE || path.join(ROOT, "data", "events-seen.json");
const GH_TOKEN = process.env.GITHUB_TOKEN;
const MODELS = (process.env.GH_MODEL || "openai/gpt-4o-mini,openai/gpt-4o").split(",");
const MAX_NEW_ARTICLES = 20;
const log = (...a) => console.log("[events]", ...a);

const QUERIES = [
  ["manufacturing trade show Ontario", "en-CA", "CA"], ["automation expo Toronto", "en-CA", "CA"],
  ["manufacturing trade show Canada", "en-CA", "CA"], ["industrial automation conference Canada", "en-CA", "CA"],
  ["electrical industry trade show Canada", "en-CA", "CA"], ["salon manufacturier Québec", "fr-CA", "CA"],
  ["automation trade show 2027", "en-US", "US"], ["robotics expo 2027", "en-US", "US"],
  ["industrial automation trade fair 2027", "en-GB", "GB"]
];

const readJSON = async (p, d) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return d; } };
const clean = (s, n) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const httpsOnly = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const norm = s => String(s || "").toLowerCase().replace(/\b(20\d\d|the|show|expo|trade|fair|conference)\b/g, "").replace(/[^a-z0-9]+/g, "");
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(Date.parse(s));

async function ask(prompt) {
  for (const model of MODELS) {
    const r = await fetch(process.env.GH_MODELS_URL || "https://models.github.ai/inference/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${GH_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.trim(), temperature: 0, max_tokens: 400, messages: [{ role: "user", content: prompt }] })
    });
    if (r.ok) return (await r.json()).choices?.[0]?.message?.content || "";
    log(`model ${model}: ${r.status}`);
  }
  throw new Error("no AI model available");
}

async function main() {
  if (!GH_TOKEN && !process.env.GH_MODELS_URL) { log("no AI available, skipping"); return; }
  const data = await readJSON(FILE, { items: [] }), seen = new Set((await readJSON(SEEN, { links: [] })).links);
  const parser = new Parser({ timeout: 15000 });
  const today = new Date().toISOString().slice(0, 10);
  const articles = [];
  for (const [q, hl, gl] of QUERIES) {
    const url = process.env.EVENTS_FEED_URL || `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:30d")}&hl=${hl}&gl=${gl}&ceid=${gl}:${hl.split("-")[0]}`;
    try {
      const feed = await parser.parseURL(url);
      for (const it of (feed.items || []).slice(0, 8)) if (it.link && !seen.has(it.link)) articles.push({ title: clean(it.title, 200), link: it.link, text: clean(it.contentSnippet || it.content || "", 800) });
    } catch (e) { log(`skip feed "${q}": ${e.message.slice(0, 60)}`); }
    if (process.env.EVENTS_FEED_URL) break;
  }
  const known = data.items.map(x => norm(x.name));
  let added = 0, checked = 0;
  for (const a of articles.slice(0, MAX_NEW_ARTICLES)) {
    seen.add(a.link); checked++;
    let j;
    try {
      const txt = await ask(`Is this news item about ONE specific upcoming trade show, expo, fair or industry conference relevant to industrial automation, manufacturing, electrical or energy professionals? Use only the text below.
TITLE: ${a.title}
TEXT: ${a.text}
TODAY: ${today}
Return only JSON: {"is_event": true/false, "name": "official event name with year", "start": "YYYY-MM-DD or empty", "end": "YYYY-MM-DD or empty", "city": "", "region": "province/state code like ON, QC, AB, TX, or empty", "country": "two-letter code", "venue": "", "official_url": "the organizer's https website only if it appears in the text, else empty", "about": "one short line, max 15 words, your own words"}
Set is_event false if the dates are not stated in the text, or if it is a past event, a webinar, or a company's own sales event.`);
      j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
    } catch (e) { log(`AI: ${e.message.slice(0, 60)}`); continue; }
    if (!j.is_event || !isDate(j.start) || j.start < today || !j.name) continue;
    const end = isDate(j.end) && j.end >= j.start ? j.end : j.start;
    const key = norm(j.name);
    if (!key || known.some(k => k && (k === key || k.includes(key) || key.includes(k)))) continue;
    known.push(key);
    data.items.push({
      id: slug(`${j.name}-${j.start.slice(0, 4)}`), name: clean(j.name, 100), start: j.start, end,
      city: clean(j.city, 40), region: clean(j.region, 4).toUpperCase(), country: clean(j.country, 2).toUpperCase(), venue: clean(j.venue, 80),
      url: httpsOnly(j.official_url) || httpsOnly(a.link), about: clean(j.about, 120),
      note: httpsOnly(j.official_url) ? "Found in the news: confirm the details" : "Found in the news: find the organizer's site before approving",
      source: "auto", status: "pending", foundIn: httpsOnly(a.link), foundAt: new Date().toISOString()
    });
    added++; log(`+ pending: ${j.name} (${j.start}, ${j.city || "?"})`);
  }
  data.items.sort((x, y) => String(x.start).localeCompare(String(y.start)));
  data.items = data.items.filter(x => (x.end || x.start || "9999") >= new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10));   // drop events more than 2 months past
  data.updated = today;
  await fs.writeFile(FILE, JSON.stringify(data, null, 1) + "\n");
  await fs.mkdir(path.dirname(SEEN), { recursive: true });
  await fs.writeFile(SEEN, JSON.stringify({ links: [...seen].slice(-1500) }) + "\n");
  log(`checked ${checked} articles, ${added} new events waiting for your approval`);
}
main().catch(e => { console.error(e); process.exit(1); });
