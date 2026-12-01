// TechZineer Daily news updater
// Reads RSS feeds, has Claude write ~60-word summaries in its own words, finds an image,
// and saves everything to public/news.json. Runs every 6 hours on GitHub Actions.
//
// Run locally:  ANTHROPIC_API_KEY=sk-... node scripts/update-news.mjs
// Dry run (no AI, no write):  DRY_RUN=1 node scripts/update-news.mjs

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askAI, askJSON, aiAvailable, aiName } from "./ai.mjs";
import Parser from "rss-parser";
import { tintFor, learnBrandColors, DEFAULT_TINT } from "./brands.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEWS_FILE = process.env.NEWS_FILE || path.join(ROOT, "public", "news.json");
const FEEDS_FILE = process.env.FEEDS_FILE || path.join(ROOT, "scripts", "feeds.json");
const BLOCK_FILE = process.env.BLOCK_FILE || path.join(ROOT, "public", "blocklist.json");
const PENDING_FILE = process.env.PENDING_FILE || path.join(ROOT, "data", "news-pending.json");   // stories waiting for your approval
const CONFIG_FILE = process.env.CONFIG_FILE || path.join(ROOT, "public", "config.json");
const HEALTH_FILE = process.env.HEALTH_FILE || path.join(ROOT, "data", "sources-status.json");   // per-source health for the Control room

// AI for summaries: see scripts/ai.mjs (free Cloudflare Workers AI by default; Claude if ANTHROPIC_API_KEY is set).
const DRY_RUN = !!process.env.DRY_RUN;
const MIN_SCORE = +(process.env.MIN_SCORE || 7);       // AI usefulness score (0-10) a story needs to be published
const PENDING_DAYS = 3, MAX_WAITING = 40;               // unapproved stories expire after 3 days; at most 40 wait at once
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

// Cheap second pass: ONE AI request rates up to 60 headlines at once, so full summaries (the expensive
// part) are written only for the most useful few. Low-rated headlines are remembered for 7 days.
async function screenHeadlines(fresh, room, pend, nowIso) {
  const pool = [];
  for (const it of fresh) {
    const junk = junkTitle(it.title);
    if (junk) { log(`  - skipped (${junk}): ${it.title.slice(0, 70)}`); pend.screened.push({ title: it.title, url: it.link, at: nowIso }); continue; }
    pool.push(it);
    if (pool.length >= 60) break;
  }
  if (!pool.length) return [];
  const list = pool.map((it, i) => `${i}. ${it.title.slice(0, 140)} (${it.src || ""})`).join("\n");
  const prompt = `You pick news for TechZineer Daily, read by automation and controls engineers, electricians, system integrators, maintenance teams and technical sales people.
Rate each headline 0-10 for how useful it is to them:
9-10 new automation/electrical products (PLCs, drives, motors, robots, sensors, switchgear, UPS, protection, control software) or major news from automation/electrical companies (Schneider, Siemens, Rockwell, ABB, Eaton, Mitsubishi, Omron, Beckhoff, Hubbell, Legrand and similar)
7-8 concrete projects in the trade (plants, factory automation, substations, grid, battery storage, EV charging, data-centre power), electrical codes/standards/safety, OT cybersecurity, trades training, funding for automation or electrical work
0-6 everything else (general business, politics, labour, stocks, market reports, opinion, vehicles, unrelated IT)
Be strict. Reply with JSON only, listing ONLY headlines rated 7 or more, best first: {"keep":[[index,score],...]}

Headlines:
${list}`;
  let keep = [];
  try {
    const j = await askJSON(prompt, { maxTokens: 400, temperature: 0 });
    keep = (Array.isArray(j.keep) ? j.keep : []).map(k => Array.isArray(k) ? k : [k, 7])
      .filter(([i, sc]) => Number.isInteger(+i) && pool[+i] && +sc >= MIN_SCORE);
  } catch (e) {
    log(`  ! headline check failed: ${e.message.slice(0, 160)}`);
    if (/used up|refused/.test(e.message)) return [];
    return pool.slice(0, room + 3);              // fall back to the old way for this run
  }
  const kept = new Set(keep.map(([i]) => +i));
  pool.forEach((it, i) => { if (!kept.has(i)) pend.screened.push({ title: it.title, url: it.link, at: nowIso }); });
  pend.screened = pend.screened.slice(-800);
  log(`headline check: ${pool.length} rated in one request, ${kept.size} worth a full summary`);
  keep.slice(0, 8).forEach(([i, sc]) => log(`  ✓ ${sc}/10 ${pool[+i].title.slice(0, 80)}`));
  return keep.map(([i]) => pool[+i]).slice(0, room + 3);   // a few spares in case a page has too little text
}

// Free first pass: obvious non-news is dropped before any AI is used
const JUNK = [
  [/\bmarket\b.{0,40}\b(20[3-9]\d|forecast|size|share|outlook|cagr|report)\b/i, "market research report"],
  [/\b(stocks?|shares)\b.{0,30}\b(watch|buy|sell|worth|pick|gain|lift|fall|rally|surge)|\b(TSXV?|NYSE|NASDAQ|ASX):\s?[A-Z]/i, "stock tips"],
  [/^\s*(opinion|editorial|letter|column|commentary|[A-Z]{3,}):/i, "opinion piece"],
  [/\b(under 40|award(s|ed)?|honou?red|obituary|dies at)\b/i, "awards or people"],
  [/\b(strike|lockout|picket|labou?r (group|union|dispute|action))\b|(?<!european )\bunions?\b/i, "labour dispute"],
  [/\b(premier|minister|senator|mp|mla|election|parliament)\b.{0,40}\b(talks?|meets?|discuss|says|calls?)\b/i, "politics"]
];
function junkTitle(t) { for (const [re, why] of JUNK) if (re.test(t || "")) return why; return ""; }

async function summarize(item, extraDesc) {
  const prompt = `You write for TechZineer Daily, a short-news app for industrial automation and electrical professionals (technicians, electricians, electrical contractors, integrators, distributors, engineers).

Story information (this is ALL you know; do not add facts from memory):
HEADLINE: ${item.title}
SOURCE: ${item.src}
DATE: ${item.date.slice(0, 10)}
TEXT: ${(item.snippet + " " + (extraDesc || "")).trim() || "(none)"}

Return ONLY a JSON object, no other text:
{
  "score": 0-10,            // how useful this is to automation and electrical professionals (rules below)
  "relevant": true/false,   // true only if score is 7 or more
  "enough": true/false,     // false if the text above is too thin to write an accurate summary
  "title": "clear headline, max 14 words, your own wording",
  "body": "55-65 word summary in your own words. Plain, factual, no hype. Only facts stated above.",
  "why": null, or ONLY when this story has a concrete, important impact for automation and electrical people (a price increase, a product discontinued or recalled, a new code, standard or regulation, a supply shortage, a major project that will need equipment, an acquisition that changes who sells what): one short line, max 20 words, naming that specific impact. Most stories should get null. Never write a generic line like "drives demand for electrical infrastructure" or "highlights the importance of automation",
  "cat": one of ${JSON.stringify(CATS)},
  "co": "main company name, short (e.g. Schneider, Siemens, Rockwell, ABB), or 'Industry'",
  "global": true/false,     // true if the news matters to readers worldwide (e.g. a global product launch or company results), false if it is mainly local to one country or region
  "country": "two-letter country code (CA, US, MX, IN, DE, ...) if the story is mainly about one country (a plant, a law, a local event), otherwise empty"
}
Scoring rules (be strict; most general news scores low):
- 9-10: new automation or electrical products, PLCs, drives, motors, robots, sensors, switchgear, UPS, protection, software for controls; major news from automation or electrical companies (Schneider, Siemens, Rockwell, ABB, Eaton, Mitsubishi, Omron, Beckhoff, Hubbell, Legrand and similar): launches, acquisitions, results, recalls
- 7-8: concrete projects people in the trade will work on or bid for (new plants, factory automation, substations, grid upgrades, battery storage, EV charging, data-centre power); electrical codes, standards and safety rules; OT cybersecurity; skills and training for electricians and technicians; government funding specifically for automation or electrical work
- 3-6: general manufacturing, trade, tariffs or economy news with no automation or electrical angle; vehicle launches; company news outside the industry
- 0-2: politics, labour disputes and strikes, executive appointments or awards at companies outside automation and electrical, stock tips and share-price stories, market research reports ("market to 2035"), opinion columns, accidents and crime, anything outside industry
When unsure, score lower.
Copyright rules: never copy sentences or the original headline; rewrite everything in your own words, never reuse more than 4 words in a row from the text, and use no quotations.`;

  const text = await askAI(prompt, { maxTokens: 600, temperature: 0.3 });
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

  // Review mode (Control room > Robots & app): new stories wait in data/news-pending.json until you approve them
  const cfg = JSON.parse(await fs.readFile(CONFIG_FILE, "utf8").catch(() => "{}"));
  const review = cfg.robot?.review !== false;
  const pend = JSON.parse(await fs.readFile(PENDING_FILE, "utf8").catch(() => '{"items":[],"decided":[]}'));
  pend.items = Array.isArray(pend.items) ? pend.items : []; pend.decided = Array.isArray(pend.decided) ? pend.decided : [];
  pend.screened = Array.isArray(pend.screened) ? pend.screened.filter(x => Date.now() - Date.parse(x.at || 0) < 7 * 864e5) : [];
  const nowIso = new Date().toISOString(), approvedNow = [];
  const remember = (st, how) => pend.decided.unshift({ id: st.id, title: st.title, url: st.url, src: st.src, how, at: nowIso });
  pend.items = pend.items.filter(st => {
    if (st.status === "approved" || (!review && st.status !== "rejected")) {          // approved (or review switched off): publish it
      const { status, foundAt, decidedAt, score, ...story } = st;
      story.addedAt = nowIso;
      if (!existing.some(e => e.id === story.id || e.url === story.url)) approvedNow.push(sanitize(story));   // never publish the same story twice
      if (!pend.decided.some(d => d.id === st.id)) remember(st, "approved");
      return false;
    }
    if (st.status === "rejected") { if (!pend.decided.some(d => d.id === st.id)) remember(st, "rejected"); return false; }
    if (Date.now() - Date.parse(st.foundAt || 0) > PENDING_DAYS * 864e5) { remember(st, "expired"); return false; }
    return true;
  });
  pend.decided = pend.decided.slice(0, 400);
  if (approvedNow.length) log(`${approvedNow.length} stories you approved are going live`);
  const known = [...existing, ...approvedNow, ...pend.items, ...pend.decided, ...pend.screened];

  const candidates = await readFeeds();
  log(`${candidates.length} candidate items from feeds`);

  // Drop anything we already have, and duplicates within this batch
  const fresh = [];
  for (const c of candidates) {
    if (known.some(e => e.url === c.link || similar(e.title, c.title))) continue;
    if (fresh.some(f => similar(f.title, c.title))) continue;
    fresh.push(c);
  }
  log(`${fresh.length} new stories after de-duplication`);
  if (DRY_RUN) { fresh.slice(0, 15).forEach(f => log("  •", f.title, "—", f.src)); return; }

  const added = [];
  const room = review ? Math.max(0, Math.min(MAX_NEW_PER_RUN, MAX_WAITING - pend.items.length)) : MAX_NEW_PER_RUN;
  if (!aiAvailable()) log("No AI available: add the CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN secrets.");
  else if (!room) log(`${pend.items.length} stories already waiting for your approval: not adding more until you decide`);
  else log(`summaries by ${aiName()}${review ? " (new stories wait for your approval)" : ""}`);
  let aiFails = 0;
  const shortlist = aiAvailable() && room ? await screenHeadlines(fresh, room, pend, nowIso) : [];
  for (const item of shortlist) {
    if (added.length >= room) break;
    try {
      const meta = await pageMeta(item.link);
      const s = await summarize(item, meta.description);
      aiFails = 0;
      const score = Number(s.score);
      // "enough" is the AI's own caution flag; this model sets it very often, so a solid summary (25+ words) is accepted anyway
      const words = String(s.body || "").split(/\s+/).filter(Boolean).length;
      const why = !(score >= MIN_SCORE) ? `score ${isNaN(score) ? "?" : score}` : !s.body ? "no summary" : (!s.enough && words < 25) ? "too little text" : "";
      if (why) { log(`  - skipped (${why}): ${item.title.slice(0, 70)}`); continue; }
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
      if (known.some(e => e.url === story.url || similar(e.title, story.title))) { log(`  - already have: ${story.title.slice(0, 60)}`); continue; }
      story.score = score;
      added.push(story);
      log(`  + ${story.cat.padEnd(16)} ${story.title}`);
    } catch (e) {
      log(`  ! error on "${item.title.slice(0, 60)}": ${e.message}`);
      if (/refused|used up|API 401|API 403|API 429/.test(e.message)) break;   // bad key or free limit reached: stop, try next run
      if (++aiFails >= 4) { log("  AI failed 4 times in a row: stopping summaries for this run"); break; }
    }
  }

  // Merge, sort newest first, trim old stories
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  const dateOf = n => new Date(n.date || n.addedAt || 0).getTime();
  let toPublish = added;
  if (review) {
    pend.items.push(...added.map(st => ({ ...st, status: "waiting", foundAt: nowIso })));
    toPublish = [];
  }
  toPublish = toPublish.map(({ score, ...st }) => st);
  pend.updatedAt = nowIso;
  await fs.mkdir(path.dirname(PENDING_FILE), { recursive: true });
  await fs.writeFile(PENDING_FILE, JSON.stringify(pend, null, 2) + "\n");

  let all = [...approvedNow, ...toPublish, ...existing].filter(st => !blocked(bl, st)).sort((a, b) => dateOf(b) - dateOf(a));
  if (aiAvailable()) await learnBrandColors([...all, ...pend.items].map(st => st.co), askJSON);   // logo colour for new companies
  for (const st of pend.items) st.tint = tintFor(st.co) || DEFAULT_TINT;
  await fs.writeFile(PENDING_FILE, JSON.stringify(pend, null, 2) + "\n");
  for (const st of all) { const t = tintFor(st.co) || tintFor(String(st.src || "").split(/[\/|·]/)[0].trim(), { unknown: false }); st.tint = t || DEFAULT_TINT; }   // company colours for cards and videos
  all = all.filter((n, i) => i < KEEP_MIN || dateOf(n) >= cutoff).slice(0, KEEP_MAX);

  await fs.writeFile(NEWS_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), items: all }, null, 2) + "\n");
  log(review ? `done: ${added.length} new waiting for approval (${pend.items.length} waiting in total), ${approvedNow.length} published, ${all.length} stories in the app`
             : `done: ${added.length} added, ${all.length} stories in the app`);
}

main().catch(e => { console.error(e); process.exit(1); });
