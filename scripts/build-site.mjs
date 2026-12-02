#!/usr/bin/env node
// Builds the techzineer.com website from the same stories as the app:
//   public/index.html          home: today's briefing, video reels, latest stories
//   public/news/<id>/          one page per story: video report, our summary, link to the original
//   public/about/, privacy/    editorial, copyright and takedown policy; privacy
//   public/rss.xml, sitemap.xml, robots.txt
// Story pages stay online after a story leaves the app (data/archive.json), unless you remove it.
//
// Copyright: only our own words (AI-written summaries), our own videos and images, the publisher's name
// and a link to the original article. No publisher photos, no copied text, no company logos.

import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUB = path.join(ROOT, "public");
const SITE = (process.env.SITE_URL || "https://www.techzineer.com").replace(/\/$/, "");
const CONTACT = process.env.CONTACT_EMAIL || "techzineer@gmail.com";
const ARCHIVE = path.join(ROOT, "data", "archive.json");
const TZ = "America/Toronto";
const REG = { na: "North America", in: "India", asia: "Asia", global: "Global" };
const DEFAULT_TINT = ["#f6c324", "#1e262c"];
const CC = { CA: "🇨🇦 Canada", US: "🇺🇸 US", MX: "🇲🇽 Mexico", IN: "🇮🇳 India", GB: "🇬🇧 UK", DE: "🇩🇪 Germany", CN: "🇨🇳 China", JP: "🇯🇵 Japan", FR: "🇫🇷 France", IT: "🇮🇹 Italy" };
const PROV = { ON: "Ontario", QC: "Quebec", BC: "British Columbia", AB: "Alberta", MB: "Manitoba", SK: "Saskatchewan", NS: "Nova Scotia", NB: "New Brunswick", NL: "Newfoundland and Labrador", PE: "Prince Edward Island" };

const readJSON = async (p, d) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return d; } };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const httpsOnly = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const own = rel => (typeof rel === "string" && /^videos\/[a-z0-9-]+\.(mp4|jpg)$/.test(rel) && existsSync(path.join(PUB, rel))) ? rel : "";
const ownL = rel => (typeof rel === "string" && /^learn\/[a-z0-9-]+\.(mp4|jpg)$/.test(rel) && existsSync(path.join(PUB, rel))) ? rel : "";
let LESSONS = [];
let TOPICS = [];          // story topics for the strip under the menu
// published lessons (public/learn.json); the Learn menu link shows only when there are some
const hex = /^#[0-9a-f]{6}$/i;
const tintOf = s => Array.isArray(s.tint) && hex.test(s.tint[0]) && hex.test(s.tint[1]) ? s.tint : DEFAULT_TINT;
const fmt = (iso, o) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, ...o }).format(new Date(iso)); } catch { return ""; } };
const day = iso => !iso ? "" : /^\d{4}-\d{2}-\d{2}$/.test(iso) ? fmt(iso + "T12:00:00Z", { month: "short", day: "numeric", year: "numeric" }) : fmt(iso, { month: "short", day: "numeric", year: "numeric" });   // a date-only value is that calendar day
const when = st => st.date ? day(st.date) : (st.label || day(st.addedAt));      // some stories carry a label instead of a date
const sortKey = st => String(st.date || st.addedAt || "");
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function blocked(bl, st) {
  const low = x => String(x || "").toLowerCase(), text = low(st.title) + " " + low(st.body);
  return (bl.stories || []).includes(st.id) || (bl.stories || []).includes(st.url) ||
    (bl.companies || []).some(c => low(st.co) === low(c) || text.includes(low(c))) ||
    (bl.sources || []).some(s => low(st.src).includes(low(s)) || low(st.url).includes(low(s))) ||
    (bl.keywords || []).some(k => k && text.includes(low(k)));
}

/* ---------- shared bits ---------- */
const ICON_EXT = `<svg class="ext" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`;
const ICON_PLAY = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>`;
/* main menu: page, key, label; each gets a small line icon above its name */
const NAV = [["./#latest", "latest", "Latest"], ["./#watch", "watch", "Watch"], ["learn/", "learn", "Learning Hub"], ["events/", "events", "Events"], ["about/", "about", "About"]];
const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const NAV_ICON = {
  latest: ico('<path d="M4 5h16M4 10h16M4 15h10M4 20h7"/>'),
  watch: ico('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/>'),
  learn: ico('<path d="M2 8l10-5 10 5-10 5z"/><path d="M6 10v5c3 3 9 3 12 0v-5"/>'),
  events: ico('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  about: ico('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
};

function head({ title, desc, url, image, type = "website", extra = "", depth = 0 }) {
  const up = "../".repeat(depth);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="TechZineer">
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#d5dad4" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#11171b" media="(prefers-color-scheme: dark)">
<link rel="icon" href="${up}icons/favicon.png">
<link rel="apple-touch-icon" href="${up}icons/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="TechZineer" href="${SITE}/rss.xml">
<link rel="stylesheet" href="${up}site.css">
${extra}
</head>
<body>
<a class="skip" href="#main">Skip to the news</a>
<header class="hdr">
 <div class="hutil"><span class="hdate" id="hdate"></span><span class="htag">Industrial automation &amp; electrical news in 60 seconds</span><span class="hsp"></span><a class="hfollow" href="https://www.linkedin.com/in/tech-zineer-6b463b3b5/" rel="noopener" target="_blank">Follow on LinkedIn</a></div>
 <div class="hbar">
  <a class="mark" href="${up}./" aria-label="TechZineer home"><i aria-hidden="true"></i>TechZineer</a>
  <nav class="menu" aria-label="Main">
    ${NAV.map(([h, k, t]) => `<a href="${up}${h}" data-nav="${k}">${NAV_ICON[k]}<span>${t}</span></a>`).join("")}
  </nav>
  <div class="globewrap">
    <button class="globe" id="globeBtn" aria-label="Choose your region" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3z"/></svg><span id="globeTag">All</span></button>
    <div class="gmenu" id="gmenu" role="menu" hidden>
      <p>News from your country comes first</p>
      <button role="menuitemradio" data-loc="">🌐 Everywhere</button>
      <span class="gsec">North America</span>
      <button role="menuitemradio" data-loc="CA">🇨🇦 Canada</button>
      <button role="menuitemradio" data-loc="US">🇺🇸 United States</button>
      <button role="menuitemradio" data-loc="MX">🇲🇽 Mexico</button>
      <span class="gsec">Asia</span>
      <button role="menuitemradio" data-loc="IN">🇮🇳 India</button>
      <button role="menuitemradio" data-loc="ASIA">🌏 Rest of Asia</button>
    </div>
  </div>
  <a class="getapp" href="${up}app.html" aria-label="Open the app"><span class="long">Open the app</span><span class="short">Get app</span></a>
  <button class="burger" id="burgerBtn" aria-label="Menu" aria-expanded="false" aria-controls="mmenu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
 </div>
 <nav class="mmenu" id="mmenu" aria-label="Main" hidden>
  ${NAV.map(([h, k, t]) => `<a href="${up}${h}" data-nav="${k}">${NAV_ICON[k]}<span>${t}</span></a>`).join("")}<a href="https://www.linkedin.com/in/tech-zineer-6b463b3b5/" rel="noopener" target="_blank">${ico('<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-7 7-7s7 3 7 7M19 8v6M16 11h6"/>')}<span>Follow on LinkedIn</span></a>
 </nav>

</header>
<main id="main">`;
}
function foot(depth = 0) {
  const up = "../".repeat(depth);
  return `</main>
<footer class="ftr">
  <div class="fcol">
    <a class="mark" href="${up}./"><i aria-hidden="true"></i>TechZineer</a>
    <p>Automation and electrical news in 60 seconds, for the people who spec, sell, build and fix it.</p>
  </div>
  <div class="fcol">
    <p><b>How we write the news.</b> Every summary is written by TechZineer from public information, with help from AI, and links to the original publisher, where the full story lives. Videos are made by TechZineer with an AI voice.</p>
    <p>Company and product names belong to their owners. TechZineer is independent and not affiliated with them.</p>
  </div>
  <div class="fcol links">
    <a href="${up}about/">About and editorial policy</a>
    <a href="${up}about/#takedown">Request a correction or removal</a>
    <a href="${up}privacy/">Privacy</a>
    <a href="${SITE}/rss.xml">RSS feed</a>
    <a href="${up}app.html">The app</a>
  </div>
  <p class="copy">© ${new Date().getFullYear()} TechZineer</p>
</footer>
<script src="${up}site.js" defer></script>
</body>
</html>`;
}
function art(st, cls = "") {   // brand-coloured stand-in when a story has no image of its own
  const [a, b] = tintOf(st);
  return `<span class="art ${cls}" style="--a:${a};--b:${b}" aria-hidden="true"><i></i></span>`;
}
function plateColors(st) {          // company colour with white or black text, whichever reads better
  const bg = tintOf(st)[0];
  const lin = c => (c /= 255) <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  const L = .2126 * lin(parseInt(bg.slice(1, 3), 16)) + .7152 * lin(parseInt(bg.slice(3, 5), 16)) + .0722 * lin(parseInt(bg.slice(5, 7), 16));
  return `--pb:${bg};--pf:${(L + .05) / .05 > 1.05 / (L + .05) ? "#111" : "#fff"}`;
}
function plate(st) {
  const name = st.co && st.co !== "Industry" ? st.co : String(st.src || "").split(/[\/|·]/)[0].trim().slice(0, 28);
  return name ? `<span class="plate" style="${plateColors(st)}">${esc(name)}</span>` : "";
}
function card(st, up = "") {
  const thumb = own(st.poster) || own(st.thumb), src = httpsOnly(st.url), [a] = tintOf(st);
  return `<article class="card" data-cat="${esc(slug(st.cat))}" data-region="${esc(st.region || "global")}" data-country="${esc(st.country || "")}" style="--a:${a}">
    <a class="pic" href="${up}news/${esc(st.id)}/" aria-label="Watch: ${esc(st.title)}">${thumb ? `<img src="${up}${esc(thumb)}" alt="" loading="lazy" width="640" height="360">` : art(st)}${own(st.video) ? `<span class="playbtn">${ICON_PLAY}</span><span class="dur">${st.videoDur ? Math.floor(st.videoDur / 60) + ":" + String(Math.round(st.videoDur % 60)).padStart(2, "0") : ""}</span>` : ""}</a>
    <div class="txt">
      <p class="tag"><span class="cat">${esc(st.cat)}</span>${plate(st)}${CC[st.country] ? `<span class="cc">${CC[st.country]}</span>` : ""}</p>
      <h3><a href="${up}news/${esc(st.id)}/">${esc(st.title)}</a></h3>
      <p class="sum">${esc(st.body)}</p>
      <p class="meta"><time datetime="${esc(st.date || st.addedAt || "")}">${esc(when(st))}</time>${src ? `<a class="src" href="${esc(src)}" target="_blank" rel="noopener">Read on ${esc(st.src)} ${ICON_EXT}</a>` : `<span>${esc(st.src)}</span>`}</p>
    </div>
  </article>`;
}

/* ---------- events ---------- */
const evToday = () => new Date().toISOString().slice(0, 10);
const upcoming = evs => evs.filter(x => x.status === "live" && /^\d{4}-\d{2}-\d{2}$/.test(x.start || "") && (x.end || x.start) >= evToday()).sort((a, b) => a.start.localeCompare(b.start));
function evWhen(x) {
  const o = { month: "short", day: "numeric", timeZone: "UTC" }, A = new Date(x.start + "T12:00:00Z"), B = new Date((x.end || x.start) + "T12:00:00Z");
  const same = x.start === (x.end || x.start), sameM = A.getUTCMonth() === B.getUTCMonth();
  return { m: A.toLocaleDateString("en-CA", { month: "short", timeZone: "UTC" }), d: same ? String(A.getUTCDate()) : `${A.getUTCDate()}–${sameM ? B.getUTCDate() : B.toLocaleDateString("en-CA", o)}`, y: A.getUTCFullYear() };
}
function evPlace(x) { return [x.city, x.country === "CA" ? PROV[x.region] || x.region : x.region, x.country === "CA" || x.country === "US" ? "" : (CC[x.country] || x.country).replace(/^\S+\s/, "")].filter(Boolean).join(", "); }
function evRow(x) {
  const w = evWhen(x), url = httpsOnly(x.url), now = x.start <= evToday();
  return `<article class="ev"><div class="evd"><b>${esc(w.m)}</b><span>${esc(w.d)}</span><small>${w.y}</small></div>
    <div class="evb"><h3>${esc(x.name)}</h3><p class="evp">${CC[x.country] ? CC[x.country].split(" ")[0] + " " : ""}${esc(evPlace(x))}${x.venue ? ` · ${esc(x.venue)}` : ""}</p>
    ${x.about ? `<p class="eva">${esc(x.about)}</p>` : ""}${x.note ? `<p class="evw">${esc(x.note)}</p>` : ""}
    <p class="evl">${now ? `<span class="evlive">Happening now</span>` : ""}${url ? `<a class="src" href="${esc(url)}" target="_blank" rel="noopener">Organizer's site ${ICON_EXT}</a>` : ""}</p></div></article>`;
}
/* ---------- Learn ---------- */
const lenOf = s => s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "";
const isoDur = s => `PT${Math.floor(s / 60)}M${Math.round(s % 60)}S`;
function lessonCard(l, up = "") {
  return `<a class="lcard${l.portrait ? " tall" : ""}" href="${up}learn/${esc(l.id)}/">
    <span class="lpic"><img src="${up}${esc(l.poster)}" alt="" loading="lazy" width="640" height="360"><span class="playbtn">${ICON_PLAY}</span><span class="dur">${esc(lenOf(l.dur))}</span></span>
    <span class="ltxt"><span class="ltopic">${esc(l.topic)}</span><b>${esc(l.title)}</b>${l.about ? `<span class="labout">${esc(l.about)}</span>` : ""}</span></a>`;
}
function learnPage(lessons) {
  const topics = [...new Set(lessons.map(l => l.topic))];
  return head({ title: "Learning Hub: industrial automation lessons | TechZineer", desc: "Short animated lessons on industrial automation and electrical products: what they are, how they work and where they're used.", url: `${SITE}/learn/`, image: lessons[0] ? `${SITE}/${lessons[0].poster}` : `${SITE}/icons/icon-512.png`, depth: 1 }) + `
<section class="learnpage">
  <h1>Learning Hub</h1>
  <p class="lede">Short animated lessons on automation and electrical products: what they are, how they work and where they're used.</p>
  ${lessons.length ? "" : `<div class="lempty"><b>The first lessons are on their way.</b><span>Short videos on VFDs, PLCs, sensors and more will appear here soon. Meanwhile, catch up on today's news.</span><a class="getapp" href="../#latest">Read the latest news</a></div>`}
  ${topics.length > 1 ? `<div class="chips" role="group" aria-label="Topic"><button class="on" data-f="ltopic" data-v="">All topics</button>${topics.map(t => `<button data-f="ltopic" data-v="${esc(slug(t))}">${esc(t)}</button>`).join("")}</div>` : ""}
  <div class="lgrid">${lessons.map(l => `<div class="lwrap" data-ltopic="${esc(slug(l.topic))}">${lessonCard(l, "../")}</div>`).join("")}</div>
</section>` + foot(1);
}
function lessonPage(l, more) {
  const url = `${SITE}/learn/${l.id}/`;
  const ld = { "@context": "https://schema.org", "@type": "VideoObject", name: l.title, description: l.about || l.title, thumbnailUrl: [`${SITE}/${l.poster}`],
    uploadDate: l.date || new Date().toISOString().slice(0, 10), duration: isoDur(l.dur || 0), contentUrl: `${SITE}/${l.video}`, publisher: { "@type": "Organization", name: "TechZineer" } };
  return head({ title: `${l.title} | TechZineer Learn`, desc: l.about || l.title, url, image: `${SITE}/${l.poster}`, type: "video.other", depth: 2,
    extra: `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` }) + `
<article class="lesson${l.portrait ? " tall" : ""}">
  <p class="crumbs"><a href="../">Learn</a> · ${esc(l.topic)}</p>
  <h1>${esc(l.title)}</h1>
  <div class="lplayer"><video controls playsinline preload="metadata" poster="../../${esc(l.poster)}" src="../../${esc(l.video)}"></video></div>
  ${l.about ? `<p class="lede">${esc(l.about)}</p>` : ""}
  <p class="meta">${l.date ? `<time datetime="${esc(l.date)}">${esc(day(l.date))}</time> · ` : ""}${esc(lenOf(l.dur))}</p>
</article>
${more.length ? `<section class="more"><div class="sh"><h2>More lessons</h2><a class="more" href="../">All lessons</a></div><div class="lgrid">${more.map(m => lessonCard(m, "../../")).join("")}</div></section>` : ""}` + foot(2);
}

function eventsPage(evs) {
  const up = upcoming(evs), groups = [], used = new Set();
  const add = (t, f) => { const g = up.filter(x => !used.has(x.id) && f(x)); g.forEach(x => used.add(x.id)); if (g.length) groups.push([t, g]); };
  add("Canada", x => x.country === "CA");
  add("United States & Mexico", x => x.country === "US" || x.country === "MX"); add("Around the world", () => true);
  return head({ title: "Trade shows and events | TechZineer", desc: "Upcoming industrial automation, manufacturing and electrical trade shows in North America and worldwide.", url: `${SITE}/events/`, image: `${SITE}/icons/icon-512.png`, depth: 1 }) + `
<section class="evpage">
  <h1>Trade shows &amp; events</h1>
  <p class="lede">Automation, manufacturing, electrical and energy shows worth knowing about, in North America and around the world.</p>
  ${groups.length ? groups.map(([t, g]) => `<h2 class="evgroup">${esc(t)}</h2><div class="evlist">${g.map(evRow).join("")}</div>`).join("") : `<p class="none">No upcoming events listed yet.</p>`}
  <p class="attrib">Dates and venues can change. Always confirm on the organizer's website before you travel. Know an event we're missing? <a href="mailto:${CONTACT}">Tell us</a>.</p>
</section>` + foot(1);
}

/* ---------- pages ---------- */
function homePage(items, news, cfg, evs) {
  // Top story: breaking news if set; otherwise it rotates every 6 hours through the 4 newest video stories, so the page always looks fresh
  const pool = items.filter(s => own(s.video)).slice(0, 4);
  const lead = items.find(s => s.id === cfg.breaking?.id && (!cfg.breaking.until || Date.parse(cfg.breaking.until) > Date.now()))
    || (pool.length ? pool[Math.floor(Date.now() / 21600000) % pool.length] : items[0]);
  const top = items.filter(s => s !== lead).slice(0, 5);
  const reels = items.filter(s => own(s.video)).slice(0, 12);      // landscape 16:9 reports on the website
  const cats = [...new Set(items.map(s => s.cat))];
  const updated = news.updatedAt || new Date().toISOString();
  const isBreaking = lead && lead.id === cfg.breaking?.id;
  const banner = cfg.banner?.on && cfg.banner.text ? `<div class="note ${cfg.banner.kind === "alert" ? "alert" : ""}" role="status"><span>${esc(String(cfg.banner.text).slice(0, 160))}</span>${httpsOnly(cfg.banner.link) ? `<a href="${esc(httpsOnly(cfg.banner.link))}" target="_blank" rel="noopener">Open</a>` : ""}</div>` : "";
  const leadMedia = lead && own(lead.video)
    ? `<video controls playsinline preload="none" poster="${esc(own(lead.poster))}" src="${esc(own(lead.video))}"></video>`
    : lead ? art(lead, "big") : "";
  return head({ title: "TechZineer: automation and electrical news in 60 seconds", desc: "Short, plain-English news and video reports on PLCs, drives, electrical power, robotics and OT security. Every story links to its original source.", url: SITE + "/", image: lead && own(lead.poster) ? `${SITE}/${own(lead.poster)}` : `${SITE}/icons/icon-512.png` }) + `
${banner}
<section class="mast">
  <p class="date">${esc(fmt(updated, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}</p>
  <p class="live"><i aria-hidden="true"></i>Updated ${esc(fmt(updated, { hour: "numeric", minute: "2-digit" }))} ET · new stories every 6 hours</p>
</section>

${lead ? `<section class="brief" aria-labelledby="brief-h">
  <div class="monitor" style="--a:${tintOf(lead)[0]}">
    <div class="screen">${leadMedia}</div>
    <div class="lead">
      <p class="tag">${isBreaking ? `<span class="brk">Breaking</span>` : `<span class="cat">${esc(lead.cat)}</span>`}${plate(lead)}</p>
      <h1 id="brief-h"><a href="news/${esc(lead.id)}/">${esc(lead.title)}</a></h1>
      <p class="sum">${esc(lead.body)}</p>
      ${lead.why ? `<details class="why"><summary>Why it matters</summary><p>${esc(lead.why)}</p></details>` : ""}
      <p class="meta"><time datetime="${esc(lead.date || lead.addedAt || "")}">${esc(when(lead))}</time>${httpsOnly(lead.url) ? `<a class="src" href="${esc(httpsOnly(lead.url))}" target="_blank" rel="noopener">Read on ${esc(lead.src)} ${ICON_EXT}</a>` : ""}</p>
    </div>
  </div>
  <ol class="top" aria-label="Top stories">
    ${top.map(s => `<li data-region="${esc(s.region || "global")}"><a href="news/${esc(s.id)}/"><span class="tc">${esc(s.cat)}</span>${esc(s.title)}</a></li>`).join("")}
  </ol>
</section>` : ""}

${reels.length ? `<section class="reels" id="watch" aria-labelledby="watch-h">
  <div class="sh"><h2 id="watch-h">Watch the briefing</h2>
    <div class="railnav"><p>Each story in under a minute</p>
      <button class="rarr" data-rail="-1" aria-label="Previous videos" aria-controls="reelStrip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <button class="rarr" data-rail="1" aria-label="Next videos" aria-controls="reelStrip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    </div></div>
  <div class="strip" id="reelStrip">
    ${reels.map(s => `<figure class="reel" data-region="${esc(s.region || "global")}" style="--a:${tintOf(s)[0]}">
      <button class="rplay" data-src="${esc(own(s.video))}" data-poster="${esc(own(s.poster))}" aria-label="Play: ${esc(s.title)}">
        ${own(s.poster) ? `<img src="${esc(own(s.poster))}" alt="" loading="lazy" width="1280" height="720">` : art(s)}<span class="playbtn">${ICON_PLAY}</span>${s.videoDur ? `<span class="dur">${Math.floor(s.videoDur / 60)}:${String(Math.round(s.videoDur % 60)).padStart(2, "0")}</span>` : ""}</button>
      <figcaption><a href="news/${esc(s.id)}/">${esc(s.title)}</a></figcaption>
    </figure>`).join("")}
  </div>
</section>` : ""}

${LESSONS.length ? `<section class="learnband" aria-labelledby="learn-h">
  <div class="sh"><h2 id="learn-h">Learn</h2><a class="more" href="learn/">All lessons</a></div>
  <div class="lgrid">${LESSONS.slice(0, 3).map(l => lessonCard(l)).join("")}</div>
</section>` : ""}

${evs && upcoming(evs).length ? `<section class="evband" aria-labelledby="ev-h">
  <div class="sh"><h2 id="ev-h">Upcoming trade shows</h2><a class="more" href="events/">All events</a></div>
  <div class="evstrip">${upcoming(evs).slice(0, 4).map(x => { const w = evWhen(x); return `<a class="evcard" href="events/"><span class="evd"><b>${esc(w.m)}</b><span>${esc(w.d)}</span><small>${w.y}</small></span><span class="evt"><b>${esc(x.name)}</b><small>${CC[x.country] ? CC[x.country].split(" ")[0] + " " : ""}${esc(evPlace(x))}</small></span></a>`; }).join("")}</div>
</section>` : ""}

<section class="latest" id="latest" aria-labelledby="latest-h">
  <div class="sh"><h2 id="latest-h">Latest</h2><p class="lcount" id="lcount" aria-live="polite">${Math.min(60, items.length)} stories</p></div>
  ${(() => { const list = items.slice(0, 60), n = {}; for (const s of list) n[slug(s.cat)] = (n[slug(s.cat)] || 0) + 1;
    const cats = [...new Set(list.map(s => s.cat))].filter(c => !/^events?$/i.test(c)).sort((x, y) => n[slug(y)] - n[slug(x)]);
    return cats.length > 1 ? `<nav class="topicbar" aria-label="Show news by topic"><div class="tbin">
      <button data-f="cat" data-v="" class="on" aria-pressed="true">All topics<span>${list.length}</span></button>
      ${cats.map(c => `<button data-f="cat" data-v="${esc(slug(c))}" aria-pressed="false">${esc(c)}<span>${n[slug(c)]}</span></button>`).join("")}</div></nav>` : ""; })()}
  <div class="grid">${items.slice(0, 60).map(s => card(s)).join("")}</div>
  <p class="none" hidden>No stories in this topic yet.</p>
</section>

<section class="promo">
  <div><h2>The whole briefing on your phone</h2><p>Swipe through 60-word stories, watch the video reports, or listen hands-free on the way to site.</p></div>
  <a class="btn" href="app.html">Open the TechZineer app</a>
</section>
` + foot(0);
}

function storyPage(st, related) {
  const video = own(st.video), poster = own(st.poster), src = httpsOnly(st.url), url = `${SITE}/news/${st.id}/`;
  const ld = { "@context": "https://schema.org", "@type": "NewsArticle", headline: st.title, description: st.body, datePublished: st.date || st.addedAt, dateModified: st.addedAt || st.date,
    image: poster ? [`${SITE}/${poster}`] : undefined, author: { "@type": "Organization", name: "TechZineer" },
    publisher: { "@type": "Organization", name: "TechZineer", logo: { "@type": "ImageObject", url: `${SITE}/icons/icon-512.png` } },
    isBasedOn: src || undefined, mainEntityOfPage: url };
  const share = encodeURIComponent(url), stitle = encodeURIComponent(st.title);
  return head({ title: `${st.title} | TechZineer`, desc: st.body, url, image: poster ? `${SITE}/${poster}` : `${SITE}/icons/icon-512.png`, type: "article", depth: 2,
    extra: `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` }) + `
<article class="story" style="--a:${tintOf(st)[0]}">
  <p class="crumbs"><a href="../../">Home</a> / <a href="../../?topic=${esc(slug(st.cat))}#latest">${esc(st.cat)}</a></p>
  <h1>${esc(st.title)}</h1>
  <p class="meta"><time datetime="${esc(st.date || st.addedAt || "")}">${esc(when(st))}</time>${plate(st)}<span>${esc(REG[st.region] || "Global")}</span><span>Source: ${esc(st.src)}</span></p>
  <div class="monitor solo"><div class="screen">${video ? `<video controls playsinline preload="metadata" poster="../../${esc(poster)}" src="../../${esc(video)}"></video>` : art(st, "big")}</div></div>
  <div class="cols">
    <div class="body">
      <p class="sum big">${esc(st.body)}</p>
      ${st.why ? `<details class="why"><summary>Why it matters</summary><p>${esc(st.why)}</p></details>` : ""}
      ${src ? `<a class="btn cta" href="${esc(src)}" target="_blank" rel="noopener">Read the full story on ${esc(st.src)} ${ICON_EXT}</a>` : ""}
      <p class="attrib">Summary and video by TechZineer. The original reporting belongs to ${esc(st.src)}. See something wrong? <a href="../../about/#takedown">Tell us</a>.</p>
    </div>
    <aside class="share" aria-label="Share">
      <h2>Share</h2>
      <a href="https://www.linkedin.com/sharing/share-offsite/?url=${share}" target="_blank" rel="noopener">LinkedIn</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=${share}" target="_blank" rel="noopener">Facebook</a>
      <a href="https://x.com/intent/post?url=${share}&amp;text=${stitle}" target="_blank" rel="noopener">X</a>
      <a href="https://wa.me/?text=${stitle}%20${share}" target="_blank" rel="noopener">WhatsApp</a>
      <button data-copy="${esc(url)}">Copy link</button>
      <a class="inapp" href="../../app.html?story=${esc(st.id)}">Open in the app</a>
    </aside>
  </div>
</article>
${related.length ? `<section class="latest more"><div class="sh"><h2>More in ${esc(st.cat)}</h2></div><div class="grid">${related.map(s => card(s, "../../")).join("")}</div></section>` : ""}
` + foot(2);
}

function aboutPage() {
  return head({ title: "About TechZineer", desc: "How TechZineer writes, credits and corrects the news.", url: `${SITE}/about/`, image: `${SITE}/icons/icon-512.png`, depth: 1 }) + `
<article class="prose">
  <h1>About TechZineer</h1>
  <p>TechZineer is short-form news for industrial automation and electrical: PLCs and controls, drives and motors, electrical and power equipment, robotics, OT security and the companies behind them. Each story is told in about 60 words and a video report under a minute, so technicians, electricians, integrators, engineers and sales teams can stay current in a few minutes a day.</p>
  <h2>How stories are made</h2>
  <ul>
    <li>We find stories in public news feeds and company announcements.</li>
    <li>Summaries are written in our own words with the help of AI and checked against the source text. We don't copy sentences, headlines, photos or videos from other publishers.</li>
    <li>Every story names its source and links to the original article, where the full reporting lives.</li>
    <li>Video reports are made by TechZineer, read by an AI voice. They use company colours, never company logos.</li>
  </ul>
  <h2>Independence</h2>
  <p>Company and product names and trademarks belong to their owners. TechZineer is independent and is not affiliated with, sponsored by or endorsed by the companies we cover, unless a story clearly says so.</p>
  <h2 id="takedown">Corrections and removal requests</h2>
  <p>If a summary is wrong, or you own content and want a story removed, email <a href="mailto:${CONTACT}">${CONTACT}</a> with the story's link and what should change. We aim to act within two business days. Removed stories disappear from the website, the app and our social channels.</p>
  <h2>AI disclosure</h2>
  <p>AI helps us draft summaries, write captions and narrate videos. A person reviews what is posted on our social channels. Always check the original source before making decisions based on a summary.</p>
</article>` + foot(1);
}
function privacyPage() {
  return head({ title: "Privacy | TechZineer", desc: "What TechZineer collects (very little).", url: `${SITE}/privacy/`, image: `${SITE}/icons/icon-512.png`, depth: 1 }) + `
<article class="prose">
  <h1>Privacy</h1>
  <p>No account and no tracking cookies. The website and app count page and video views with GoatCounter, which doesn't use cookies or collect personal information, and respect your browser's Do Not Track setting.</p>
  <p>Your saved stories, topics and settings in the app stay on your own device. Links to other websites, like the original news sources and social networks, follow those websites' own privacy policies.</p>
  <p>Questions: <a href="mailto:${CONTACT}">${CONTACT}</a></p>
</article>` + foot(1);
}

/* ---------- feeds ---------- */
const xml = s => esc(s);
function rss(items) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>TechZineer</title><link>${SITE}/</link><description>Automation and electrical news in 60 seconds</description><language>en-ca</language>
<atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>
${items.slice(0, 40).map(s => `<item><title>${xml(s.title)}</title><link>${SITE}/news/${s.id}/</link><guid isPermaLink="true">${SITE}/news/${s.id}/</guid>${s.date ? `<pubDate>${new Date(s.date).toUTCString()}</pubDate>` : ""}<category>${xml(s.cat)}</category><description>${xml(s.body + (s.src ? ` (Source: ${s.src})` : ""))}</description></item>`).join("\n")}
</channel></rss>
`;
}
function sitemap(items) {
  const urls = [[`${SITE}/`, new Date().toISOString()], [`${SITE}/events/`], [`${SITE}/learn/`], ...LESSONS.map(l => [`${SITE}/learn/${l.id}/`, l.date]), [`${SITE}/about/`], [`${SITE}/privacy/`], ...items.map(s => [`${SITE}/news/${s.id}/`, s.addedAt || s.date])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, m]) => `<url><loc>${xml(u)}</loc>${m ? `<lastmod>${xml(String(m).slice(0, 10))}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
}

/* ---------- main ---------- */
async function main() {
  const news = await readJSON(path.join(PUB, "news.json"), { items: [] });
  const bl = await readJSON(path.join(PUB, "blocklist.json"), {});
  const cfg = await readJSON(path.join(PUB, "config.json"), {});
  const evs = (await readJSON(path.join(PUB, "events.json"), { items: [] })).items || [];
  const archive = await readJSON(ARCHIVE, { items: [] });
  LESSONS = ((await readJSON(path.join(PUB, "learn.json"), { items: [] })).items || [])
    .filter(l => l && /^[a-z0-9-]{3,70}$/.test(l.id) && l.title && ownL(l.video) && ownL(l.poster))
    .map(l => ({ ...l, title: String(l.title).slice(0, 120), about: String(l.about || "").slice(0, 400), topic: String(l.topic || "Basics").slice(0, 40), dur: +l.dur || 0 }));
  const KEEP = ["id", "title", "body", "why", "cat", "co", "src", "url", "date", "label", "addedAt", "region", "country", "tint"];
  const byId = new Map(archive.items.map(s => [s.id, s]));
  for (const s of news.items) byId.set(s.id, Object.fromEntries(KEEP.filter(k => s[k] != null).map(k => [k, s[k]])));
  const live = new Map(news.items.map(s => [s.id, s]));
  const ok = s => s && /^[a-z0-9-]{1,90}$/.test(s.id) && s.title && !blocked(bl, s);
  // the app's order first (newest first, as the news robot ranks them), then older archived stories by date
  let items = [...news.items.filter(ok), ...[...byId.values()].filter(s => ok(s) && !live.has(s.id)).sort((a, b) => sortKey(b).localeCompare(sortKey(a)))];
  items = items.slice(0, 1000);
  { const n = {}; for (const st of items.slice(0, 300)) if (st.cat) n[st.cat] = (n[st.cat] || 0) + 1; TOPICS = Object.keys(n).filter(c => !/^events?$/i.test(c)).sort((x, y) => n[y] - n[x]).slice(0, 10); }   // "Events" left out: it has its own page in the menu
  await fs.mkdir(path.dirname(ARCHIVE), { recursive: true });
  await fs.writeFile(ARCHIVE, JSON.stringify({ items: items.map(s => Object.fromEntries(KEEP.filter(k => s[k] != null).map(k => [k, s[k]]))) }, null, 1) + "\n");

  await fs.rm(path.join(PUB, "news"), { recursive: true, force: true });
  for (const st of items) {
    const related = items.filter(x => x.cat === st.cat && x.id !== st.id).slice(0, 3);
    await fs.mkdir(path.join(PUB, "news", st.id), { recursive: true });
    await fs.writeFile(path.join(PUB, "news", st.id, "index.html"), storyPage(st, related));
  }
  await fs.writeFile(path.join(PUB, "index.html"), homePage(items, news, cfg, evs));
  for (const [dir, html] of [["about", aboutPage()], ["privacy", privacyPage()], ["events", eventsPage(evs)]]) {
    await fs.mkdir(path.join(PUB, dir), { recursive: true }); await fs.writeFile(path.join(PUB, dir, "index.html"), html);
  }
  // lesson pages live beside the lesson videos in public/learn/: only remove page folders, never videos
  const LDIR = path.join(PUB, "learn");
  if (existsSync(LDIR)) for (const d of await fs.readdir(LDIR, { withFileTypes: true })) if (d.isDirectory()) await fs.rm(path.join(LDIR, d.name), { recursive: true, force: true });
  await fs.rm(path.join(LDIR, "index.html"), { force: true });
  await fs.mkdir(LDIR, { recursive: true }); await fs.writeFile(path.join(LDIR, "index.html"), learnPage(LESSONS));   // always there, even before the first lesson
  if (LESSONS.length) {
    for (const l of LESSONS) {
      const more = LESSONS.filter(x => x.id !== l.id && x.topic === l.topic).concat(LESSONS.filter(x => x.id !== l.id && x.topic !== l.topic)).slice(0, 3);
      await fs.mkdir(path.join(LDIR, l.id), { recursive: true }); await fs.writeFile(path.join(LDIR, l.id, "index.html"), lessonPage(l, more));
    }
  }
  await fs.writeFile(path.join(PUB, "rss.xml"), rss(items));
  await fs.writeFile(path.join(PUB, "sitemap.xml"), sitemap(items));
  await fs.writeFile(path.join(PUB, "robots.txt"), `User-agent: *\nAllow: /\nDisallow: /admin/\nSitemap: ${SITE}/sitemap.xml\n`);
  console.log(`[site] built: home + ${items.length} story pages for ${SITE}`);
}
main().catch(e => { console.error(e); process.exit(1); });
