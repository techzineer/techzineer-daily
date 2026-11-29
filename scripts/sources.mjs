// TechZineer source checker.
// When you add a new website in the Control room, it waits in feeds.json as a "trial" source.
// Each news run, this script looks for the site's news feed (or falls back to Google News for
// that site), collects a few sample headlines and saves them to data/source-trials.json.
// Nothing from a trial source is published until you approve it in the Control room.
//
// Run locally:  node scripts/sources.mjs

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Parser from "rss-parser";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FEEDS_FILE = process.env.FEEDS_FILE || path.join(ROOT, "scripts", "feeds.json");
const OUT_FILE = process.env.TRIALS_FILE || path.join(ROOT, "data", "source-trials.json");
const UA = "Mozilla/5.0 (compatible; TechZineerBot/1.0; +https://techzineer.com/about/)";
const MAX_CHECKS = 10;          // per run
const SAMPLES = 5;
const COMMON = ["/feed", "/feed/", "/rss", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml", "/news/feed", "/blog/feed", "/news/rss", "/rss/news"];

const parser = new Parser({ timeout: 12000, headers: { "User-Agent": UA } });
const log = (...a) => console.log("[sources]", ...a);
const clean = (t, max) => String(t ?? "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Only public https sites: no logins in the address, no private or local network addresses.
function safeUrl(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password) return null;
    const h = x.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;   // raw IP addresses
    return x.href;
  } catch { return null; }
}
const hostOf = u => new URL(u).hostname.replace(/^www\./, "");
const isLinkedIn = u => /(^|\.)linkedin\.com$/i.test(new URL(u).hostname);

async function tryFeed(url) {
  const u = safeUrl(url); if (!u) return null;
  try {
    const feed = await parser.parseURL(u);
    const items = (feed.items || []).filter(it => it.title && safeUrl(it.link));
    if (!items.length) return null;
    return { feedUrl: u, title: clean(feed.title, 80), items };
  } catch { return null; }
}

async function findFeedOnPage(site) {
  try {
    const r = await fetch(site, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(10000) });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("html")) return [];
    const html = (await r.text()).slice(0, 400000);
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(m => m[0])
      .filter(tag => /rel=["']?alternate/i.test(tag) && /type=["']?application\/(rss|atom)\+xml/i.test(tag))
      .map(tag => tag.match(/href=["']([^"']+)["']/i)?.[1]).filter(Boolean)
      .map(h => { try { return new URL(h, r.url).href; } catch { return null; } }).filter(Boolean);
    return [...new Set(links)].slice(0, 4);
  } catch { return []; }
}

async function check(trial, locale) {
  const site = safeUrl(trial.site);
  if (!site) return { status: "error", error: "The address must be a public website starting with https://" };
  if (isLinkedIn(site)) return { status: "unsupported", error: "LinkedIn doesn't allow robots to read profiles or posts. Add the company's own newsroom website instead." };

  // 1. The address itself is a feed  2. The page advertises a feed  3. Common feed addresses
  let found = await tryFeed(site);
  if (!found) for (const f of await findFeedOnPage(site)) if ((found = await tryFeed(f))) break;
  if (!found) { const base = new URL(site).origin; for (const p of COMMON) if ((found = await tryFeed(base + p))) break; }

  let method = "rss", query = "";
  if (!found) {            // 4. Google News for this site
    query = `site:${hostOf(site)}`;
    const g = `https://news.google.com/rss/search?q=${encodeURIComponent(query + " when:14d")}&hl=${locale.hl}&gl=${locale.gl}&ceid=${locale.ceid}`;
    found = await tryFeed(g); method = "google";
    if (found) found.feedUrl = "";
  }
  if (!found) return { status: "nothing", error: "No news found on this site yet. It may not publish news, or it blocks robots." };

  const samples = found.items.slice(0, SAMPLES).map(it => {
    const d = new Date(it.isoDate || it.pubDate || "");
    return { title: clean(it.title, 160), link: safeUrl(it.link), date: isNaN(d) ? "" : d.toISOString().slice(0, 10) };
  });
  const newest = samples.map(s => s.date).filter(Boolean).sort().pop() || "";
  return { status: "ready", method, feedUrl: found.feedUrl, query, feedTitle: found.title, samples, newest };
}

const feeds = JSON.parse(await fs.readFile(FEEDS_FILE, "utf8"));
let prev = {}; try { prev = JSON.parse(await fs.readFile(OUT_FILE, "utf8")).trials || {}; } catch {}
const out = {}, todo = [];
for (const [rid, r] of Object.entries(feeds.regions || {})) {
  const locale = r.google_locale || { hl: "en-CA", gl: "CA", ceid: "CA:en" };
  for (const t of r.trial || []) if (t && typeof t.id === "string" && /^[a-z0-9-]{1,80}$/.test(t.id)) todo.push({ t, rid, locale });
}
let n = 0;
for (const { t, rid, locale } of todo) {
  if (n >= MAX_CHECKS) { if (prev[t.id]) out[t.id] = prev[t.id]; continue; }
  n++;
  const res = await check(t, locale);
  out[t.id] = { ...res, region: rid, site: t.site, checkedAt: new Date().toISOString() };
  log(`${res.status.padEnd(11)} ${t.site} ${res.method ? "(" + res.method + ")" : ""} ${res.error || ""}`);
}
await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
await fs.writeFile(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), trials: out }, null, 1) + "\n");
log(`checked ${n} new source${n === 1 ? "" : "s"}`);
