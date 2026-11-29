#!/usr/bin/env node
// TechZineer Daily social robot.
//
//   node scripts/social.mjs prep   new stories -> drafts awaiting your approval (data/social-inbox.json)
//   node scripts/social.mjs post   approved posts whose time has come -> published; results go to
//                                  data/social-status.json. Platforms without keys are posted by hand.
//
// Who writes what (so the robot and the dashboard never overwrite each other):
//   data/social-inbox.json   robot  - new drafts
//   data/social.json         you    - settings, approvals, captions, times (admin dashboard)
//   data/social-status.json  robot  - what was posted, links, errors, robot health
//
// Nothing is ever posted without your approval in the admin dashboard.
// Keys come from GitHub secrets only (see README "Social media"). Missing keys = that platform is manual.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEWS = path.join(ROOT, "public", "news.json");
const QUEUE = process.env.SOCIAL_FILE || path.join(ROOT, "data", "social.json");
const INBOX = process.env.SOCIAL_INBOX_FILE || path.join(ROOT, "data", "social-inbox.json");
const STATUS = process.env.SOCIAL_STATUS_FILE || path.join(ROOT, "data", "social-status.json");
const STATS = process.env.SOCIAL_STATS_FILE || path.join(ROOT, "data", "social-stats.json");
const CONFIG = process.env.APP_CONFIG_FILE || path.join(ROOT, "public", "config.json");
const SITE = (process.env.SITE_URL || "").replace(/\/$/, "");
const GH_TOKEN = process.env.GITHUB_TOKEN;
const GH_MODELS = (process.env.GH_MODEL || "openai/gpt-4o-mini,openai/gpt-4o").split(",");
const GRAPH = process.env.META_GRAPH_URL || "https://graph.facebook.com/v21.0";
const LI_API = process.env.LINKEDIN_API_URL || "https://api.linkedin.com";
const DRY = process.env.SOCIAL_DRY_RUN === "1";
const log = (...a) => console.log("[social]", ...a);

export const PLATFORMS = ["linkedin", "instagram", "facebook", "tiktok", "youtube"];
const env = k => (process.env[k] || "").trim();
// One key per platform: META_PAGE_TOKEN (Facebook Page + its linked Instagram) and LINKEDIN_TOKEN.
// The IDs are looked up automatically; META_PAGE_ID, IG_USER_ID and LINKEDIN_AUTHOR can override them.
const connected = {
  linkedin: !!env("LINKEDIN_TOKEN"),
  instagram: !!env("META_PAGE_TOKEN"),
  facebook: !!env("META_PAGE_TOKEN"),
  tiktok: false,      // needs TikTok's app review before public posting: posted by hand from the dashboard
  youtube: false      // same for YouTube uploads: posted by hand from the dashboard
};

const DEFAULT_SETTINGS = {
  requireApproval: true,
  tz: "America/Toronto",
  channels: {
    linkedin: { on: true, times: ["08:30", "12:15"], tags: "#IndustrialAutomation #Manufacturing #PLC" },
    instagram: { on: true, times: ["11:30", "19:00"], tags: "#automation #engineering #robotics #manufacturing #techzineer" },
    facebook: { on: true, times: ["13:00"], tags: "#Automation #Manufacturing" },
    tiktok: { on: true, times: ["18:30"], tags: "#automation #engineering #technews #robotics" },
    youtube: { on: true, times: ["17:00"], tags: "#Shorts #Automation #Engineering" }
  }
};

/* ---------- files ---------- */
async function readJSON(p, d) { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return d; } }
async function writeJSON(p, v) { await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, JSON.stringify(v, null, 2) + "\n"); }
const clean = (s, n = 2200) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
const httpsOnly = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const storyLink = st => SITE ? `${SITE}/news/${encodeURIComponent(st.id)}/` : httpsOnly(st.url);   // our story page: video + summary + link to the original
const mediaUrl = rel => SITE && rel && /^(videos|learn)\/[a-z0-9-]+\.(mp4|jpg)$/.test(rel) ? `${SITE}/${rel}` : "";

/* ---------- captions ---------- */
function templateCaptions(st, s) {
  const link = storyLink(st), t = s.channels;
  return {
    linkedin: `${st.title}\n\n${st.body}\n\nWhy it matters: ${st.why}\n\nFull story: ${link}\n\n${t.linkedin.tags}`,
    instagram: `${st.title} ⚡\n\n${st.why}\n\nFull 60-second story: link in bio (TechZineer Daily).\n\n${t.instagram.tags}`,
    facebook: `${st.title}\n\n${st.why}\n\nRead it in 60 seconds: ${link}\n\n${t.facebook.tags}`,
    tiktok: `${st.title} ⚡ ${st.why}\n\n${t.tiktok.tags}`,
    youtube: `${st.title.slice(0, 90)} #Shorts\n\n${st.body}\n\nWhy it matters: ${st.why}\n\nFull story: ${link}\n\n${t.youtube.tags}`
  };
}
async function aiCaptions(st, s) {
  if (!GH_TOKEN) return null;
  const prompt = `You write social posts for TechZineer Daily, an industrial automation news app for engineers, technicians and sales people in North America.
Story headline: ${st.title}
Summary: ${st.body}
Why it matters: ${st.why}
Link: ${storyLink(st)}

Write one post per platform, in plain text, no markdown, factual (only use facts given above):
- linkedin: 3 short paragraphs, professional, end with "Full story: <link>" then these hashtags: ${s.channels.linkedin.tags}
- instagram: punchy hook line with one emoji, 2 short lines, "Full story: link in bio", then: ${s.channels.instagram.tags}
- facebook: conversational, 2-3 sentences, then "Read it in 60 seconds: <link>", then: ${s.channels.facebook.tags}
- tiktok: under 150 characters before hashtags: ${s.channels.tiktok.tags}
- youtube: first line is a title under 90 characters ending with #Shorts, then a blank line and a 2-3 sentence description with the link, then: ${s.channels.youtube.tags}
Return only JSON: {"linkedin":"...","instagram":"...","facebook":"...","tiktok":"...","youtube":"..."}`;
  for (const model of GH_MODELS) {
    try {
      const r = await fetch(process.env.GH_MODELS_URL || "https://models.github.ai/inference/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${GH_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: model.trim(), temperature: 0.4, max_tokens: 900, messages: [{ role: "user", content: prompt }] })
      });
      if (!r.ok) { log(`captions: ${model} ${r.status}`); continue; }
      const txt = (await r.json()).choices?.[0]?.message?.content || "";
      const j = JSON.parse(txt.slice(txt.indexOf("{"), txt.lastIndexOf("}") + 1));
      if (PLATFORMS.every(p => typeof j[p] === "string" && j[p].length > 10)) return j;
    } catch (e) { log("captions:", e.message); }
  }
  return null;
}

/* next free suggested time for a platform, in the dashboard's time zone */
function tzOffsetMin(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(date).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - date.getTime()) / 60000;
}
export function suggestTime(platform, s, taken = [], from = new Date()) {
  const times = s.channels[platform]?.times?.length ? s.channels[platform].times : ["12:00"];
  for (let day = 0; day < 14; day++) {
    for (const hm of times) {
      const [h, m] = hm.split(":").map(Number);
      const local = new Date(from.getTime() + day * 864e5);
      const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(local);
      const guess = new Date(`${ymd}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
      const at = new Date(guess.getTime() - tzOffsetMin(guess, s.tz) * 60000);
      if (at.getTime() < from.getTime() + 20 * 60000) continue;
      if (taken.includes(at.toISOString())) continue;
      return at.toISOString();
    }
  }
  return new Date(from.getTime() + 864e5).toISOString();
}

/* ---------- prep ---------- */
const settingsOf = q => ({ ...DEFAULT_SETTINGS, ...(q.settings || {}), channels: { ...DEFAULT_SETTINGS.channels, ...(q.settings?.channels || {}) } });
async function prep() {
  const news = await readJSON(NEWS, { items: [] });
  const q = await readJSON(QUEUE, { posts: [] }), inbox = await readJSON(INBOX, { posts: [] });
  const settings = settingsOf(q);
  const known = new Set([...q.posts, ...inbox.posts].map(p => p.storyId));
  let added = 0; const fresh = [];
  for (const st of news.items.slice(0, 20)) {
    if (known.has(st.id) || added >= 8) continue;
    const caps = (await aiCaptions(st, settings)) || templateCaptions(st, settings);
    const platforms = {};
    for (const p of PLATFORMS) platforms[p] = { on: !!settings.channels[p]?.on, caption: clean(caps[p]) };
    fresh.push({
      id: `p-${st.id}`.slice(0, 90), storyId: st.id, title: clean(st.title, 200), cat: st.cat, co: st.co, region: st.region || "global",
      thumb: st.thumb || "", poster: st.poster || "", video: st.video || "", vvideo: st.vvideo || "", vposter: st.vposter || "", link: storyLink(st),
      created: new Date().toISOString(), platforms
    });
    added++;
  }
  inbox.posts = [...fresh, ...inbox.posts];
  const byId = new Map(news.items.map(s => [s.id, s]));      // add media made after the draft was written
  for (const p of inbox.posts) { const s = byId.get(p.storyId); if (s) for (const k of ["thumb", "poster", "video", "vvideo", "vposter"]) if (s[k] && !p[k]) p[k] = s[k]; }
  const decided = new Set(q.posts.map(p => p.id));
  inbox.posts = inbox.posts.filter(p => !decided.has(p.id) || Date.parse(p.created) > Date.now() - 14 * 864e5).slice(0, 150);
  await writeJSON(INBOX, inbox);
  log(`prep: ${added} new drafts awaiting approval`);
}

/* ---------- publishers ---------- */
async function jfetch(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) });
  const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
  if (!r.ok) throw new Error(j.error?.message || j.message || `${r.status} ${t.slice(0, 160)}`);
  return { j, headers: r.headers };
}
const form = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== ""));

const ids = {};
async function metaIds() {
  if (ids.meta) return ids.meta;
  const tok = env("META_PAGE_TOKEN");
  let page = env("META_PAGE_ID"), ig = env("IG_USER_ID");
  if (!page) page = (await jfetch(`${GRAPH}/me?fields=id&access_token=${encodeURIComponent(tok)}`)).j.id;
  if (!ig) { try { ig = (await jfetch(`${GRAPH}/${page}?fields=instagram_business_account&access_token=${encodeURIComponent(tok)}`)).j.instagram_business_account?.id || ""; } catch {} }
  return (ids.meta = { page, ig });
}
async function liAuthor() {
  if (env("LINKEDIN_AUTHOR")) return env("LINKEDIN_AUTHOR");
  if (!ids.li) ids.li = "urn:li:person:" + (await jfetch(`${LI_API}/v2/userinfo`, { headers: { Authorization: `Bearer ${env("LINKEDIN_TOKEN")}` } })).j.sub;
  return ids.li;
}

async function postFacebook(p, cap) {
  const tok = env("META_PAGE_TOKEN"), { page } = await metaIds();
  const vurl = mediaUrl(p.vvideo || p.video);
  if (vurl) {
    const { j } = await jfetch(`${GRAPH}/${page}/videos`, { method: "POST", body: form({ file_url: vurl, description: cap, access_token: tok }) });
    return { url: `https://www.facebook.com/${page}/videos/${j.id}`, id: j.id, kind: "video" };
  }
  const { j } = await jfetch(`${GRAPH}/${page}/feed`, { method: "POST", body: form({ message: cap, link: p.link, access_token: tok }) });
  return { url: `https://www.facebook.com/${j.id}`, id: j.id, kind: "post" };
}
async function postInstagram(p, cap) {
  const tok = env("META_PAGE_TOKEN"), { ig } = await metaIds();
  if (!ig) throw new Error("No Instagram account is linked to your Facebook Page (needs a Business or Creator account)");
  const vurl = mediaUrl(p.vvideo), iurl = mediaUrl(p.vposter || p.poster);
  if (!vurl && !iurl) throw new Error("no vertical video or image on the live site yet");
  const body = vurl ? { media_type: "REELS", video_url: vurl, caption: cap, share_to_feed: "true", access_token: tok }
                    : { image_url: iurl, caption: cap, access_token: tok };
  const { j: c } = await jfetch(`${GRAPH}/${ig}/media`, { method: "POST", body: form(body) });
  for (let i = 0; i < 30; i++) {                       // video processing: wait up to ~5 minutes
    const { j: st } = await jfetch(`${GRAPH}/${c.id}?fields=status_code&access_token=${encodeURIComponent(tok)}`);
    if (st.status_code === "FINISHED") break;
    if (st.status_code === "ERROR") throw new Error("Instagram could not process the video");
    await new Promise(r => setTimeout(r, DRY ? 10 : 10000));
  }
  const { j } = await jfetch(`${GRAPH}/${ig}/media_publish`, { method: "POST", body: form({ creation_id: c.id, access_token: tok }) });
  let url = "https://www.instagram.com/";
  try { const { j: m } = await jfetch(`${GRAPH}/${j.id}?fields=permalink&access_token=${encodeURIComponent(tok)}`); if (httpsOnly(m.permalink)) url = m.permalink; } catch {}
  return { url, id: j.id };
}
// LinkedIn's text format: reserved characters must be escaped; hashtags use {hashtag|\#|word}
export function liText(t) {
  return t.replace(/[\\(){}\[\]<>@|~_*]/g, m => "\\" + m)
    .replace(/#([A-Za-z][A-Za-z0-9]*)/g, "\u0000H$1\u0000")
    .replace(/#/g, "\\#")
    .replace(/\u0000H([A-Za-z0-9]+)\u0000/g, "{hashtag|\\#|$1}");
}
function liVersion() { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 2); return env("LINKEDIN_VERSION") || `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`; }
async function postLinkedIn(p, cap) {
  const body = {
    author: await liAuthor(), commentary: liText(cap),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { article: { source: p.link, title: p.title } },
    lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false
  };
  const { headers } = await jfetch(`${LI_API}/rest/posts`, {
    method: "POST", body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${env("LINKEDIN_TOKEN")}`, "Content-Type": "application/json", "LinkedIn-Version": liVersion(), "X-Restli-Protocol-Version": "2.0.0" }
  });
  const urn = headers.get("x-restli-id") || headers.get("x-linkedin-id") || "";
  return { url: urn ? `https://www.linkedin.com/feed/update/${urn}` : "https://www.linkedin.com/feed/", id: urn };
}
const PUBLISH = { facebook: postFacebook, instagram: postInstagram, linkedin: postLinkedIn };

/* ---------- post ---------- */
async function post() {
  const q = await readJSON(QUEUE, { posts: [] }), settings = settingsOf(q);
  const st = await readJSON(STATUS, {}); st.results = st.results || {};
  const news = await readJSON(NEWS, { items: [] }), media = new Map(news.items.map(s => [s.id, s]));
  const now = Date.now(), errors = [];
  let sent = 0, ready = 0;
  for (const p of q.posts) {
    if (p.state !== "approved") continue;
    const m = media.get(p.storyId); if (m) for (const k of ["poster", "video", "vvideo", "vposter"]) p[k] = m[k] || p[k];
    for (const [name, pl] of Object.entries(p.platforms || {})) {
      let res = (st.results[p.id] ||= {})[name] || {};
      if ((res.attempt || 0) !== (pl.attempt || 0)) res = { attempt: pl.attempt || 0 };   // you pressed Retry
      if (!pl.on || !pl.at || pl.done || Date.parse(pl.at) > now || ["posted", "failed"].includes(res.state)) continue;
      if (!settings.channels?.[name]?.on) continue;
      if (!connected[name]) { ready++; continue; }                    // the dashboard shows a "Post now" button
      if (Date.parse(pl.at) < now - 24 * 3600e3) {                     // never flood a feed with a backlog
        res.state = "failed"; res.error = "Missed: more than a day late. Pick a new time in the calendar and press Retry.";
        st.results[p.id][name] = res; errors.push({ at: new Date().toISOString(), platform: name, post: p.title.slice(0, 80), error: res.error }); continue;
      }
      try {
        const out = DRY ? { url: `https://example.test/${name}/${p.id}`, id: "dry" } : await PUBLISH[name](p, clean(pl.caption));
        res.postUrl = out.url; res.id = out.id; if (out.kind) res.kind = out.kind;
        res.state = "posted"; res.postedAt = new Date().toISOString(); delete res.error; sent++;
        log(`posted to ${name}: ${p.title.slice(0, 60)}`);
      } catch (e) {
        res.tries = (res.tries || 0) + 1; res.error = clean(e.message, 300);
        if (res.tries >= 3) res.state = "failed";                      // retries on the next 2 runs, then stops
        errors.push({ at: new Date().toISOString(), platform: name, post: p.title.slice(0, 80), error: res.error });
        log(`FAILED ${name}: ${res.error}`);
      }
      st.results[p.id][name] = res;
    }
  }
  const live = new Set(q.posts.map(p => p.id));
  for (const id of Object.keys(st.results)) if (!live.has(id)) delete st.results[id];
  await writeJSON(STATUS, {
    lastRun: new Date().toISOString(), connected, results: st.results,
    runs: [...(st.runs || []), { at: new Date().toISOString(), posted: sent, ready, failed: errors.length }].slice(-200),
    errors: [...errors, ...(st.errors || [])].slice(0, 30)
  });
  log(`post: ${sent} published, ${ready} waiting for you to post by hand, ${errors.length} errors`);
}

/* ---------- stats: views, likes, comments, shares ---------- */
const num = v => Number.isFinite(+v) ? +v : 0;
async function tryJ(url, opts) { try { return (await jfetch(url, opts)).j; } catch (e) { return null; } }
function ytId(u) { try { const x = new URL(u); if (x.hostname === "youtu.be") return x.pathname.slice(1, 12); const m = x.pathname.match(/\/shorts\/([\w-]{11})/); return m ? m[1] : x.searchParams.get("v"); } catch { return null; } }
async function metaStats(k, res) {
  const tok = encodeURIComponent(env("META_PAGE_TOKEN")), out = {};
  if (k === "instagram") {
    const m = await tryJ(`${GRAPH}/${res.id}?fields=like_count,comments_count&access_token=${tok}`);
    if (m) { out.likes = num(m.like_count); out.comments = num(m.comments_count); }
    for (const metric of ["views", "shares", "reach"]) {
      const i = await tryJ(`${GRAPH}/${res.id}/insights?metric=${metric}&access_token=${tok}`);
      const v = i?.data?.[0]?.values?.[0]?.value ?? i?.data?.[0]?.total_value?.value;
      if (v != null) out[metric] = num(v);
    }
    const c = await tryJ(`${GRAPH}/${res.id}/comments?fields=text,username,timestamp&limit=10&access_token=${tok}`);
    out.latest = (c?.data || []).map(x => ({ author: clean(x.username, 60), text: clean(x.text, 300), at: x.timestamp }));
  } else {
    const m = await tryJ(`${GRAPH}/${res.id}?fields=likes.summary(true).limit(0),comments.summary(true).limit(0)${res.kind === "post" ? ",shares" : ""}&access_token=${tok}`);
    if (m) { out.likes = num(m.likes?.summary?.total_count); out.comments = num(m.comments?.summary?.total_count); if (m.shares) out.shares = num(m.shares.count); }
    const i = res.kind === "post" ? null : await tryJ(`${GRAPH}/${res.id}/video_insights?metric=total_video_views&access_token=${tok}`);
    const v = i?.data?.[0]?.values?.[0]?.value; if (v != null) out.views = num(v);
    const c = await tryJ(`${GRAPH}/${res.id}/comments?fields=message,from{name},created_time&limit=10&access_token=${tok}`);
    out.latest = (c?.data || []).map(x => ({ author: clean(x.from?.name || "Facebook user", 60), text: clean(x.message, 300), at: x.created_time }));
  }
  return out;
}
async function appStats(code) {
  const tok = env("GOATCOUNTER_TOKEN"); if (!tok || !/^[a-z0-9-]{2,40}$/.test(code || "")) return null;
  const base = process.env.GOATCOUNTER_URL || `https://${code}.goatcounter.com`, h = { headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" } };
  const start = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const total = await tryJ(`${base}/api/v0/stats/total?start=${start}`, h);
  const hits = await tryJ(`${base}/api/v0/stats/hits?start=${start}&limit=100`, h);
  const loc = await tryJ(`${base}/api/v0/stats/locations?start=${start}&limit=10`, h);
  const paths = (hits?.hits || []).map(x => ({ path: clean(x.path, 120), title: clean(x.title, 160), count: num(x.count ?? x.count_unique) }));
  return {
    updated: new Date().toISOString(), visitors30d: num(total?.total ?? total?.total_utc),
    stories: paths.filter(x => x.path.startsWith("/story/")).map(x => ({ id: x.path.slice(7), title: x.title, views: x.count })),
    videos: paths.filter(x => x.path.startsWith("/video/")).map(x => ({ id: x.path.slice(7), title: x.title, plays: x.count })),
    countries: (loc?.stats || []).map(x => ({ name: clean(x.name || x.id, 60), count: num(x.count) }))
  };
}
async function stats() {
  const q = await readJSON(QUEUE, { posts: [] }), st = await readJSON(STATUS, {}), old = await readJSON(STATS, {});
  const cfg = await readJSON(CONFIG, {});
  const out = { updated: new Date().toISOString(), posts: {}, comments: [], app: old.app || null, history: old.history || [] };
  const since = Date.now() - 45 * 864e5, yt = [];
  for (const p of q.posts) {
    if (!p.platforms || p.state !== "approved") continue;
    for (const [k, pl] of Object.entries(p.platforms)) {
      const res = st.results?.[p.id]?.[k] || {};
      const postedAt = pl.done ? pl.doneAt : res.postedAt;
      if (!postedAt || Date.parse(postedAt) < since) continue;
      let m = null;
      if ((k === "facebook" || k === "instagram") && res.id && res.id !== "dry" && env("META_PAGE_TOKEN")) m = await metaStats(k, res);
      if (k === "youtube" && pl.link && ytId(pl.link)) { yt.push({ id: ytId(pl.link), p, k }); continue; }
      if (pl.manualStats) m = { ...pl.manualStats, manual: true };
      if (!m) continue;
      for (const c of m.latest || []) out.comments.push({ ...c, platform: k, post: p.id, title: p.title, url: httpsOnly(res.postUrl || pl.link) });
      delete m.latest; (out.posts[p.id] ||= {})[k] = { ...m, postedAt };
    }
  }
  if (yt.length && env("YOUTUBE_API_KEY")) {
    const key = encodeURIComponent(env("YOUTUBE_API_KEY")), YT = process.env.YOUTUBE_API_URL || "https://www.googleapis.com/youtube/v3";
    for (let i = 0; i < yt.length; i += 50) {
      const batch = yt.slice(i, i + 50);
      const r = await tryJ(`${YT}/videos?part=statistics&id=${batch.map(x => x.id).join(",")}&key=${key}`);
      for (const v of r?.items || []) {
        const b = batch.find(x => x.id === v.id); if (!b) continue;
        (out.posts[b.p.id] ||= {}).youtube = { views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount), postedAt: b.p.platforms.youtube.doneAt };
      }
    }
    for (const b of yt.slice(0, 10)) {
      const c = await tryJ(`${YT}/commentThreads?part=snippet&videoId=${b.id}&maxResults=5&order=time&key=${key}`);
      for (const t of c?.items || []) { const s = t.snippet?.topLevelComment?.snippet || {}; out.comments.push({ author: clean(s.authorDisplayName, 60), text: clean(s.textOriginal, 300), at: s.publishedAt, platform: "youtube", post: b.p.id, title: b.p.title, url: `https://www.youtube.com/watch?v=${b.id}` }); }
    }
  } else for (const b of yt) if (b.p.platforms.youtube.manualStats) (out.posts[b.p.id] ||= {}).youtube = { ...b.p.platforms.youtube.manualStats, manual: true, postedAt: b.p.platforms.youtube.doneAt };
  out.comments.sort((a, b) => String(b.at).localeCompare(String(a.at))); out.comments = out.comments.slice(0, 60);
  const app = await appStats(cfg.goatcounter); if (app) out.app = app;
  // one snapshot per day of the running totals, so the dashboard can draw trends
  const tot = { views: 0, likes: 0, comments: 0, shares: 0 };
  for (const byP of Object.values(out.posts)) for (const m of Object.values(byP)) for (const k of Object.keys(tot)) tot[k] += num(m[k]);
  const day = new Date().toISOString().slice(0, 10);
  out.history = [...out.history.filter(h => h.day !== day), { day, ...tot, app: out.app?.visitors30d || 0 }].slice(-120);
  await writeJSON(STATS, out);
  log(`stats: ${Object.keys(out.posts).length} posts measured, ${out.comments.length} comments, app ${out.app ? "yes" : "not set up"}`);
}

const cmd = process.argv[2];
if (cmd === "prep") await prep();
else if (cmd === "post") await post();
else if (cmd === "stats") await stats();
else if (cmd) { console.log("usage: node scripts/social.mjs prep|post|stats"); process.exit(1); }
