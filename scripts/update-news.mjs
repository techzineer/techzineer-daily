// TechZineer Daily news updater
// Reads RSS feeds, has Claude write ~60-word summaries in its own words, finds an image,
// and saves everything to public/news.json. Runs every 6 hours on GitHub Actions.
//
// Run locally:  ANTHROPIC_API_KEY=sk-... node scripts/update-news.mjs
// Dry run (no AI, no write):  DRY_RUN=1 node scripts/update-news.mjs

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Parser from "rss-parser";
import { tintFor } from "./brands.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEWS_FILE = process.env.NEWS_FILE || path.join(ROOT, "public", "news.json");
const FEEDS_FILE = process.env.FEEDS_FILE || path.join(ROOT, "scripts", "feeds.json");
const BLOCK_FILE = process.env.BLOCK_FILE || path.join(ROOT, "public", "blocklist.json");
const HEALTH_FILE = process.env.HEALTH_FILE || path.join(ROOT, "data", "sources-status.json");   // per-source health for the Control room

// AI for summaries. FREE by default: GitHub Models via the workflow's built-in GITHUB_TOKEN.
// Optional: set ANTHROPIC_API_KEY to use Claude instead (paid, a few dollars a month).
const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";
const GH_TOKEN = process.env.GITHUB_TOKEN;
const GH_MODELS = (process.env.GH_MODEL || "openai/gpt-4o-mini,openai/gpt-4o").split(",");
const DRY_RUN = !!process.env.DRY_RUN;
const MAX_NEW_PER_RUN = +(process.env.MAX_NEW || 10);   // caps API cost per run
const MAX_AGE_DAYS = 4;                                  // ignore older feed items
const KEEP_DAYS = 21, KEEP_MAX = 80, KEEP_MIN = 20;      // how much history the app keeps
const UA = "Mozilla/5.0 (compatible; TechZineerBot/1.0; +https://github.com/)";

const CATS = ["PLCs & Controls","Drives & Motors","Robotics","AI & Software","Electrical & Power","Cybersecurity","Products","Business","Events"];

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": UA },
  customFields: { item: [["media:content", "mediaContent", { keepArray: true }], ["media:thumbnail", "mediaThumb"], ["source", "source"]] }
});

const log = (...a) => console.log("[techzineer]", ...a);
const norm = t => (t || "").toLowerCase().replace(/&[a-z]+;/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const slug = t => norm(t).replace(/ /g, "-").slice(0, 70);
const stripHtml = h => (h || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// Rough "same story" test so the same news from two sites shows once
function similar(a, b) {
  const A = new Set(norm(a).split(" ").filter(w => w.length > 3));
  const B = new Set(norm(b).split(" ").filter(w => w.length > 3));
  if (!A.size || !B.size) return false;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size) >= 0.6;
}

function imageFromItem(it) {
  const mc = it.mediaContent?.find?.(m => m?.$?.url && (!m.$.medium || m.$.medium === "image"));
  if (mc) return mc.$.url;
  if (it.mediaThumb?.$?.url) return it.mediaThumb.$.url;
  if (it.enclosure?.url && /image/.test(it.enclosure.type || "image")) return it.enclosure.url;
  const m = (it["content:encoded"] || it.content || "").match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? m[1] : null;
}

// Fetch the article page for og:image / og:description (best effort, short timeout)
async function pageMeta(url) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (!res.ok || !(res.headers.get("content-type") || "").includes("html")) return {};
    const html = (await res.text()).slice(0, 300000);
    const meta = p => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']+)["']`, "i"))?.[1]
                   || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${p}["']`, "i"))?.[1];
    return { image: meta("og:image") || meta("twitter:image"), description: meta("og:description") || meta("description"), finalUrl: res.url };
  } catch { return {}; }
}

async function readFeeds() {
  const cfg = JSON.parse(await fs.readFile(FEEDS_FILE, "utf8"));
  const regions = cfg.regions || { na: { enabled: true, publisher: cfg.publisher || [], google: cfg.google || [], google_locale: { hl: "en-CA", gl: "CA", ceid: "CA:en" } } };
  const sources = [];
  for (const [rid, r] of Object.entries(regions)) {
    if (r.enabled === false) { log(`edition ${rid} is switched off`); continue; }
    const loc = r.google_locale || { hl: "en-CA", gl: "CA", ceid: "CA:en" };
    for (const f of r.publisher || []) sources.push({ ...f, type: "publisher", region: rid });
    for (const q of r.google || []) sources.push({ type: "google", name: "Google News", region: rid, key: "q:" + q,
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=${loc.hl}&gl=${loc.gl}&ceid=${loc.ceid}` });
  }
  const cutoff = Date.now() - MAX_AGE_DAYS * 864e5;
  const items = [];
  let health = {}; try { health = JSON.parse(await fs.readFile(HEALTH_FILE, "utf8")).sources || {}; } catch {}
  const seen = {}, now = new Date().toISOString();
  const mark = (s, ok, n, err) => {
    const k = s.key || s.url, p = health[k] || {};
    seen[k] = { name: s.type === "google" ? s.key.slice(2) : s.name, type: s.type, region: s.region, lastChecked: now,
      lastOk: ok ? now : (p.lastOk || ""), ok, items: n, fails: ok ? 0 : (p.fails || 0) + 1, error: ok ? "" : String(err || "").slice(0, 140),
      addedAt: p.addedAt || now };
  };
  for (const s of sources) {
    try {
      const feed = await parser.parseURL(s.url);
      let n = 0;
      for (const it of feed.items || []) {
        const date = new Date(it.isoDate || it.pubDate || Date.now());
        if (isNaN(date) || date < cutoff || !it.title || !it.link) continue;
        let title = it.title.trim(), src = s.name;
        if (s.type === "google") {               // Google titles look like "Headline - Source"
          const srcName = typeof it.source === "string" ? it.source : it.source?._;
          if (srcName) { src = srcName; title = title.replace(new RegExp(`\\s+-\\s+${srcName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), ""); }
        }
        items.push({ title, link: it.link, date: date.toISOString(), src, type: s.type, region: s.region,
          snippet: stripHtml(it.contentSnippet || it.content || it.summary || "").slice(0, 1200),
          image: imageFromItem(it) });
        n++;
      }
      mark(s, true, n);
      log(`ok   ${s.name.padEnd(20)} ${n} recent items  ${s.type === "google" ? decodeURIComponent(s.url.split("q=")[1].split("&")[0]) : ""}`);
    } catch (e) {
      mark(s, false, 0, e.message);
      log(`skip ${s.name.padEnd(20)} (${e.message.slice(0, 80)})`);
    }
  }
  if (!DRY_RUN) {
    await fs.mkdir(path.dirname(HEALTH_FILE), { recursive: true });
    await fs.writeFile(HEALTH_FILE, JSON.stringify({ updatedAt: now, sources: seen }, null, 1) + "\n");
  }
  // Publisher items first (they have images and real snippets), then newest first
  return items.sort((a, b) => (a.type === b.type ? 0 : a.type === "publisher" ? -1 : 1) || new Date(b.date) - new Date(a.date));
}

async function summarize(item, extraDesc) {
  const prompt = `You write for TechZineer Daily, a short-news app for industrial automation and electrical professionals (technicians, electricians, electrical contractors, integrators, distributors, engineers).

Story information (this is ALL you know; do not add facts from memory):
HEADLINE: ${item.title}
SOURCE: ${item.src}
DATE: ${item.date.slice(0, 10)}
TEXT: ${(item.snippet + " " + (extraDesc || "")).trim() || "(none)"}

Return ONLY a JSON object, no other text:
{
  "relevant": true/false,   // false if not about industrial automation, controls, drives, robotics, electrical equipment and power (switchgear, UPS, power distribution, power quality, grid and utilities, solar and storage, EV charging, data-centre power, electrical codes and safety), OT security, manufacturing tech, or the companies that make them
  "enough": true/false,     // false if the text above is too thin to write an accurate summary
  "title": "clear headline, max 14 words, your own wording",
  "body": "55-65 word summary in your own words. Plain, factual, no hype. Only facts stated above.",
  "why": "one short line (max 20 words) on why this matters to automation and electrical people",
  "cat": one of ${JSON.stringify(CATS)},
  "co": "main company name, short (e.g. Schneider, Siemens, Rockwell, ABB), or 'Industry'",
  "global": true/false,     // true if the news matters to readers worldwide (e.g. a global product launch or company results), false if it is mainly local to one country or region
  "country": "two-letter country code (CA, US, MX, IN, DE, ...) if the story is mainly about one country (a plant, a law, a local event), otherwise empty"
}
Copyright rules: never copy sentences or the original headline; rewrite everything in your own words, never reuse more than 4 words in a row from the text, and use no quotations.`;

  const text = API_KEY ? await askClaude(prompt) : await askGitHub(prompt);
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("No JSON in reply");
  return JSON.parse(json);
}

// ---- Security: only clean text and https links ever reach the app
const clean = (t, max) => String(t ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max);
function httpsOnly(u) {
  try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password ? x.href : null; } catch { return null; }
}
function sanitize(st) {
  st.title = clean(st.title, 160); st.body = clean(st.body, 700); st.why = st.why ? clean(st.why, 200) : null;
  st.src = clean(st.src, 60); st.co = clean(st.co, 20);
  st.url = httpsOnly(st.url); st.image = st.image ? httpsOnly(st.image) : null;
  st.id = String(st.id).replace(/[^a-z0-9-]/g, "").slice(0, 70) || ("story-" + Date.now());
  return st;
}

async function askClaude(prompt) {
  const res = await fetch((process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com") + "/v1/messages", {
    method: "POST",
    headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 600, messages: [{ role: "user", content: prompt }] })
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.content?.map(c => c.text || "").join("") || "";
}

let ghModelIdx = 0;
async function askGitHub(prompt) {
  while (ghModelIdx < GH_MODELS.length) {
    const model = GH_MODELS[ghModelIdx].trim();
    const res = await fetch(process.env.GH_MODELS_URL || "https://models.github.ai/inference/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${GH_TOKEN}`, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ model, temperature: 0.3, max_tokens: 600, messages: [{ role: "user", content: prompt }] })
    });
    if (res.ok) { const d = await res.json(); return d.choices?.[0]?.message?.content || ""; }
    const body = (await res.text()).slice(0, 200);
    if ((res.status === 400 || res.status === 404) && /model/i.test(body)) { log(`model ${model} unavailable, trying next`); ghModelIdx++; continue; }
    throw new Error(`GitHub Models API ${res.status}: ${body}`);
  }
  throw new Error("No GitHub model available (set GH_MODEL)");
}

async function loadBlocklist() {
  try { return JSON.parse(await fs.readFile(BLOCK_FILE, "utf8")); } catch { return { stories: [], companies: [], sources: [], keywords: [] }; }
}
function blocked(bl, st) {
  const low = x => String(x || "").toLowerCase();
  const text = low(st.title) + " " + low(st.body);
  return (bl.stories || []).some(x => x === st.id || x === st.url) ||
    (bl.companies || []).some(c => low(st.co) === low(c) || text.includes(low(c))) ||
    (bl.sources || []).some(x => low(st.src).includes(low(x)) || low(st.url).includes(low(x))) ||
    (bl.keywords || []).some(k => k && text.includes(low(k)));
}

async function main() {
  const bl = await loadBlocklist();
  const current = JSON.parse(await fs.readFile(NEWS_FILE, "utf8").catch(() => '{"items":[]}'));
  const existing = current.items || [];
  const candidates = await readFeeds();
  log(`${candidates.length} candidate items from feeds`);

  // Drop anything we already have, and duplicates within this batch
  const fresh = [];
  for (const c of candidates) {
    if (existing.some(e => e.url === c.link || similar(e.title, c.title))) continue;
    if (fresh.some(f => similar(f.title, c.title))) continue;
    fresh.push(c);
  }
  log(`${fresh.length} new stories after de-duplication`);
  if (DRY_RUN) { fresh.slice(0, 15).forEach(f => log("  •", f.title, "—", f.src)); return; }
  if (!API_KEY && !GH_TOKEN) { log("No AI available: run inside GitHub Actions (free) or set ANTHROPIC_API_KEY."); return; }
  log(`summaries by ${API_KEY ? "Claude (" + MODEL + ")" : "GitHub Models (free)"}`);

  const added = [];
  for (const item of fresh) {
    if (added.length >= MAX_NEW_PER_RUN) break;
    try {
      const meta = await pageMeta(item.link);
      const s = await summarize(item, meta.description);
      if (!s.relevant || !s.enough || !s.body) { log(`  - skipped: ${item.title.slice(0, 70)}`); continue; }
      const story = {
        id: slug(s.title || item.title),
        cat: CATS.includes(s.cat) ? s.cat : "Business",
        co: (s.co || "Industry").slice(0, 20),
        date: item.date, label: null, region: s.global ? "global" : ({ CA: "na", US: "na", MX: "na", IN: "in" }[String(s.country || "").toUpperCase()] || item.region || "na"), country: /^[A-Z]{2}$/.test(String(s.country || "").toUpperCase()) ? String(s.country).toUpperCase() : undefined,
        title: s.title || item.title, body: s.body, why: s.why || null,
        src: item.src,
        url: meta.finalUrl && !meta.finalUrl.includes("news.google.com") ? meta.finalUrl : item.link,
        image: item.image || meta.image || null,
        addedAt: new Date().toISOString()
      };
      sanitize(story);
      if (blocked(bl, story)) { log(`  - blocked by your rules: ${story.title.slice(0, 60)}`); continue; }
      if (!story.url) { log(`  - skipped (unsafe link): ${item.title.slice(0, 60)}`); continue; }
      added.push(story);
      log(`  + ${story.cat.padEnd(16)} ${story.title}`);
    } catch (e) {
      log(`  ! error on "${item.title.slice(0, 60)}": ${e.message}`);
      if (/API 401|API 403|API 429/.test(e.message)) break;   // bad key or free limit reached: stop, try next run
    }
  }

  // Merge, sort newest first, trim old stories
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  const dateOf = n => new Date(n.date || n.addedAt || 0).getTime();
  let all = [...added, ...existing].filter(st => !blocked(bl, st)).sort((a, b) => dateOf(b) - dateOf(a));
  for (const st of all) { const t = tintFor(st.co) || tintFor(String(st.src || "").split(/[\/|·]/)[0].trim()); if (t) st.tint = t; else delete st.tint; }   // company colours for cards and videos
  all = all.filter((n, i) => i < KEEP_MIN || dateOf(n) >= cutoff).slice(0, KEEP_MAX);

  await fs.writeFile(NEWS_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), items: all }, null, 2) + "\n");
  log(`done: ${added.length} added, ${all.length} stories in the app`);
}

main().catch(e => { console.error(e); process.exit(1); });
