// "Write it for me" for ads: reads an advertiser's website and drafts the ad text with the free AI.
// Started from the Control room (Ads → Write it for me). Saves a draft into public/ads.json, switched off, for you to check.
import fs from "node:fs/promises";
import { askJSON, aiAvailable } from "./ai.mjs";

const FILE = "public/ads.json";
const id = String(process.env.AD_ID || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40);
const placement = ["card", "banner", "line"].includes(process.env.AD_PLACEMENT) ? process.env.AD_PLACEMENT : "card";
const notes = String(process.env.AD_NOTES || "").slice(0, 200);
let url;
try { url = new URL(process.env.AD_URL || ""); if (url.protocol !== "https:") throw 0; } catch { console.log("No valid https website given."); process.exit(1); }
if (!id) { console.log("No ad id given."); process.exit(1); }
if (!aiAvailable()) { console.log("The AI isn't set up (Cloudflare secrets missing)."); process.exit(1); }

// 1) read the website (text only, nothing is run)
let page = "", themeColor = "";
try {
  const r = await fetch(url, { redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (TechZineer ad writer)" }, signal: AbortSignal.timeout(15000) });
  const html = (await r.text()).slice(0, 400000);
  themeColor = (html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["'](#[0-9a-f]{6})["']/i) || [])[1] || "";
  const pick = (re) => [...html.matchAll(re)].map(m => m[1]).join(" \n");
  page = [pick(/<title[^>]*>([\s\S]*?)<\/title>/gi), pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/gi),
    pick(/<meta[^>]+property=["']og:(?:title|description|site_name)["'][^>]+content=["']([^"']+)/gi), pick(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi), pick(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .join("\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&#?\w+;/g, " ").replace(/\s+/g, " ").slice(0, 4000);
} catch (e) { console.log("Couldn't read the website:", e.message); }

// 2) ask the AI for a draft
const lim = placement === "card" ? 70 : 45;
const j = await askJSON(`You write a short, honest ad for TechZineer, a news app for industrial automation and electrical professionals (engineers, technicians, contractors, buyers).
Advertiser website: ${url.href}
${notes ? `What the advertiser wants to promote: ${notes}\n` : ""}Text from their website (may be incomplete):
"""${page || "(could not be read)"}"""

Rules: only claims supported by the website text or the notes; no prices, percentages or awards unless stated there; plain professional English; no emojis; no ALL CAPS.
Answer only JSON:
{"advertiser":"company name, short (max 40 chars)","headline":"max ${lim} characters","text":"max 160 characters, one or two sentences","button":"2-3 words, e.g. Learn more, See products, Get a quote","color":"the company's main brand colour as #rrggbb, or null if unknown"}`, { maxTokens: 400, temperature: 0.4 });
if (!j || !j.advertiser) { console.log("The AI didn't return a usable draft."); process.exit(1); }
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t; const cut = t.slice(0, n + 1); return (cut.lastIndexOf(" ") > n * 0.6 ? cut.slice(0, cut.lastIndexOf(" ")) : t.slice(0, n)).replace(/[\s,;:–-]+$/, ""); };
const hex = c => /^#[0-9a-f]{6}$/i.test(c || "") ? c.toLowerCase() : "";

// 3) save it as a draft (switched off)
const data = JSON.parse(await fs.readFile(FILE, "utf8").catch(() => '{"enabled":false,"ads":[]}'));
data.ads = data.ads || [];
let ad = data.ads.find(a => a.id === id);
if (!ad) { ad = { id, placement, design: "auto", on: false, regions: [] }; data.ads.push(ad); }
Object.assign(ad, {
  advertiser: clip(j.advertiser, 40), headline: placement === "line" ? "" : clip(j.headline, lim), text: placement === "card" ? clip(j.text, 160) : "",
  button: clip(j.button, 18) || "Learn more", link: ad.link || url.href, color: hex(j.color) || hex(themeColor) || ad.color || "#0d3b66",
  name: ad.name || `${clip(j.advertiser, 40)} (draft)`, draft: true, on: false, writtenAt: new Date().toISOString()
});
await fs.writeFile(FILE, JSON.stringify(data, null, 2) + "\n");
console.log(`Draft saved for ${ad.advertiser}: "${ad.headline || ad.button}"`);
