"use strict";
/* TechZineer control room.
   Approve and schedule social posts, post by hand where a platform needs it, manage the app's stories,
   block rules and takedown log. Saves to your GitHub repository; robots do the posting and publishing.
   Without a connection it runs in demo mode with sample data (nothing is saved). */

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const APP = () => (conn?.site ? conn.site.replace(/\/$/, "") : "..");       // where the reader app lives
const media = rel => (typeof rel === "string" && /^(videos|learn)\/[a-z0-9-]+\.(jpg|mp4)$/.test(rel)) ? `${APP()}/${rel}` : "";
const plate = k => PL[k] ? `<span class="plate p-${k}">${PL[k].code}</span>` : "";
const httpsUrl = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : ""; } catch { return ""; } };
const REG = { na: "North America", in: "India", asia: "Asia", global: "Global" };
const PL = {
  linkedin:  { code: "LI", name: "LinkedIn",  frame: "card",     secrets: ["LINKEDIN_TOKEN"], how: "Posts to your LinkedIn profile as a link with preview. Posting as a company page needs LinkedIn's approval of your app." },
  instagram: { code: "IG", name: "Instagram", frame: "vertical", secrets: ["META_PAGE_TOKEN"], how: "Posts the vertical video as a Reel. Needs an Instagram Business or Creator account linked to your Facebook Page." },
  facebook:  { code: "FB", name: "Facebook",  frame: "card",     secrets: ["META_PAGE_TOKEN"], how: "Posts the video to your Facebook Page." },
  tiktok:    { code: "TT", name: "TikTok",    frame: "vertical", manual: "https://www.tiktok.com/upload", how: "You post with one tap from Post now. Automatic posting needs TikTok's review of your app (free, takes a few weeks)." },
  youtube:   { code: "YT", name: "YouTube Shorts", frame: "vertical", manual: "https://studio.youtube.com", how: "You post with one tap from Post now. Public automatic uploads need YouTube's review of your app." }
};
const KEYS = Object.keys(PL);
const DEFAULT_SETTINGS = {
  requireApproval: true, tz: "America/Toronto",
  channels: {
    linkedin: { on: true, times: ["08:30", "12:15"], tags: "#IndustrialAutomation #Manufacturing #PLC" },
    instagram: { on: true, times: ["11:30", "19:00"], tags: "#automation #engineering #robotics #manufacturing #techzineer" },
    facebook: { on: true, times: ["13:00"], tags: "#Automation #Manufacturing" },
    tiktok: { on: true, times: ["18:30"], tags: "#automation #engineering #technews #robotics" },
    youtube: { on: true, times: ["17:00"], tags: "#Shorts #Automation #Engineering" }
  }
};
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

let conn = store.get("tz_admin_conn", null);
let news = { items: [] }, block = { stories: [], companies: [], sources: [], keywords: [], log: [] };
let social = { settings: structuredClone(DEFAULT_SETTINGS), posts: [] }, inbox = { posts: [] }, status = { connected: {}, results: {}, runs: [], errors: [] };
let config = {}, feeds = { regions: {} }, stats = { posts: {}, comments: [], history: [] }, events = { items: [] };
const dirty = new Set();
let view = "overview", weekOffset = 0, removing = null, afterRemove = null;

/* ---------- helpers ---------- */
function toast(m) { const t = $("toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2400); }
function notice(html, kind = "") { const n = $("notice"); n.className = "notice " + kind; n.innerHTML = html; n.hidden = !html; }
function markDirty(what) { dirty.add(what); updateGuard(); renderAlarms(); }
const settings = () => social.settings;
const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const fmtDay = iso => new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
const fmtWhen = iso => `${fmtDay(iso)}, ${fmtTime(iso)}`;
const ago = iso => { if (!iso) return "never"; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const toLocalInput = iso => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const decidedIds = () => new Set(social.posts.map(p => p.id));
const pending = () => inbox.posts.filter(p => !decidedIds().has(p.id));
const approved = () => social.posts.filter(p => p.state === "approved");

/* the state of one post on one platform */
function plState(p, k) {
  const pl = p.platforms?.[k]; if (!pl || !pl.on || !settings().channels[k]?.on) return "off";
  if (pl.done) return "posted";
  let res = status.results?.[p.id]?.[k] || {};
  if ((res.attempt || 0) !== (pl.attempt || 0)) res = {};
  if (res.state === "posted") return "posted";
  if (res.state === "failed" || res.error) return "failed";
  if (!pl.at) return "off";
  if (Date.parse(pl.at) <= Date.now()) return status.connected?.[k] ? "sending" : "ready";
  return "scheduled";
}
const resultOf = (p, k) => status.results?.[p.id]?.[k] || {};
function postedAt(p, k) { const pl = p.platforms[k]; return pl.done ? pl.doneAt : resultOf(p, k).postedAt; }

/* suggested time: next free slot from the channel's posting times, in the channel's time zone */
function tzOffsetMin(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(date).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - date.getTime()) / 60000;
}
function suggestTime(k, extraTaken = []) {
  const s = settings(), times = s.channels[k]?.times?.length ? [...s.channels[k].times].sort() : ["12:00"];
  const taken = new Set([...extraTaken, ...approved().map(p => p.platforms?.[k]?.at).filter(Boolean)]);
  const from = Date.now();
  for (let day = 0; day < 30; day++) for (const hm of times) {
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(from + day * 864e5));
    const guess = new Date(`${ymd}T${hm}:00Z`);
    const at = new Date(guess.getTime() - tzOffsetMin(guess, s.tz) * 60000).toISOString();
    if (Date.parse(at) < from + 15 * 60000 || taken.has(at)) continue;
    return at;
  }
  return new Date(from + 864e5).toISOString();
}

/* ---------- GitHub ---------- */
const b64encode = str => { const bytes = new TextEncoder().encode(str); let bin = ""; bytes.forEach(b => bin += String.fromCharCode(b)); return btoa(bin); };
const b64decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0)));
async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${conn.repo}${path}`, {
    ...opts, headers: { Authorization: `Bearer ${conn.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers || {}) }
  });
  if (!r.ok && r.status !== 204) {
    const msg = (await r.json().catch(() => ({}))).message || r.statusText;
    throw Object.assign(new Error(`GitHub said: ${msg} (${r.status})`), { status: r.status });
  }
  return r.status === 204 ? null : r.json();
}
async function readFile(file, fallback) {
  try { const d = await gh(`/contents/${file}?ref=${encodeURIComponent(conn.branch)}`); return { json: JSON.parse(b64decode(d.content)), sha: d.sha }; }
  catch (e) { if (e.status === 404 && fallback !== undefined) return { json: fallback, sha: null }; throw e; }
}
async function writeFile(file, json, sha, message) {
  const body = { message, content: b64encode(JSON.stringify(json, null, 2) + "\n"), branch: conn.branch };
  if (sha) body.sha = sha;
  return (await gh(`/contents/${file}`, { method: "PUT", body: JSON.stringify(body) })).content.sha;
}
const dispatch = (wf, inputs) => gh(`/actions/workflows/${wf}/dispatches`, { method: "POST", body: JSON.stringify({ ref: conn.branch, ...(inputs ? { inputs } : {}) }) });

/* ---------- load ---------- */
async function getJSON(url, d) { try { const r = await fetch(url, { cache: "no-cache" }); return r.ok ? await r.json() : d; } catch (e) { return d; } }
function normalise() {
  social.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(social.settings || {}) };
  social.settings.channels = { ...structuredClone(DEFAULT_SETTINGS.channels), ...(social.settings.channels || {}) };
  social.posts = social.posts || []; inbox.posts = inbox.posts || [];
  status = { connected: {}, results: {}, runs: [], errors: [], ...status };
  block = { stories: [], companies: [], sources: [], keywords: [], log: [], ...block };
  config = { banner: { on: false, text: "", link: "", kind: "info" }, breaking: { id: "", until: "" }, goatcounter: "", robot: { videosPerRun: 4, vertical: true }, ...config };
  feeds = { regions: {}, ...feeds }; trials = { trials: {}, ...trials }; health = { sources: {}, ...health };
  learnAdmin = { items: [], ...learnAdmin }; learnMedia = { items: {}, ...learnMedia }; stats = { posts: {}, comments: [], history: [], ...stats }; events = { items: [], ...events };
}
async function load() {
  try {
    if (conn) {
      $("connText").textContent = "Website"; $("connectBtn").title = "Open techzineer.com"; $("connectBtn").classList.add("live"); $("connLamp").className = "lamp on";
      const ev = await readFile("public/events.json", { items: [] }); events = ev.json;
      const [n, b, s, i, st, c, f, sx] = await Promise.all([
        readFile("public/news.json"), readFile("public/blocklist.json", {}), readFile("data/social.json", {}),
        readFile("data/social-inbox.json", { posts: [] }), readFile("data/social-status.json", {}),
        readFile("public/config.json", {}), readFile("scripts/feeds.json", { regions: {} }), readFile("data/social-stats.json", {})]);
      news = n.json; block = b.json; social = s.json; inbox = i.json; status = st.json; config = c.json; feeds = f.json; stats = sx.json;
      const [tr, hs] = await Promise.all([readFile("data/source-trials.json", { trials: {} }), readFile("data/sources-status.json", { sources: {} })]);
      trials = tr.json; health = hs.json;
      const [la, lm] = await Promise.all([readFile("data/learn.json", { items: [] }), readFile("data/learn-media.json", { items: {} })]);
      learnAdmin = la.json; learnMedia = lm.json;
      await loadNewsPending(); await loadStudio(); await loadAds();
      notice("");
    } else {
      $("connText").textContent = "Demo mode"; $("connectBtn").title = "Connect the website"; $("connectBtn").classList.remove("live"); $("connLamp").className = "lamp";
      [news, block, social, inbox, status, config, feeds, stats] = await Promise.all([
        getJSON(`${APP()}/news.json`, { items: [] }), getJSON(`${APP()}/blocklist.json`, {}), getJSON("demo/social.json", {}),
        getJSON("demo/social-inbox.json", { posts: [] }), getJSON("demo/social-status.json", {}),
        getJSON(`${APP()}/config.json`, {}), getJSON("demo/feeds.json", { regions: {} }), getJSON("demo/social-stats.json", {})]);
      events = await getJSON(`${APP()}/events.json`, { items: [] });
      [trials, health] = await Promise.all([getJSON("demo/source-trials.json", { trials: {} }), getJSON("demo/sources-status.json", { sources: {} })]);
      [learnAdmin, learnMedia] = await Promise.all([getJSON("demo/learn.json", { items: [] }), getJSON("demo/learn-media.json", { items: {} })]);
      await loadNewsPending(); await loadStudio(); await loadAds();
      const demoPending = await getJSON("demo/events-pending.json", { items: [] });
      events.items = [...(events.items || []), ...(demoPending.items || []).filter(x => !(events.items || []).some(y => y.id === x.id))];
      notice("<b>Demo mode</b> with sample posts. Changes show here but aren't saved. Tap <b>Demo mode</b> at the top to connect the website.", "");
    }
  } catch (e) {
    notice(`Couldn't load: ${esc(e.message)}. Check the repository name, branch and access key.`, "err");
  }
  normalise(); dirty.clear(); updateGuard(); fillCats();
  if (location.hash === "#news" || (!load.done && reviewOn() && waitingNews().length)) { load.done = true; go("news"); } else renderAll();
  load.done = true;
}

/* ---------- render: shell ---------- */
function renderAll() { renderAlarms(); renderNavCounts(); renderView(); }
window.addEventListener("hashchange", () => { if (location.hash === "#news") go("news"); });
function renderNavCounts() {
  const n = pending().length; $("nApprove").textContent = n || "";
  $("nNews").textContent = reviewOn() ? (waitingNews().length || "") : "";
  const ne = (events.items || []).filter(x => x.status === "pending").length; $("nEvents").textContent = ne || ""; $("nStories").textContent = news.items.length || ""; $("nSources").textContent = trialsReady() || ""; $("nLearn").textContent = (learnAdmin.items || []).filter(it => learnState(it) === "processing").length || ""; if (typeof adState === "function" && $("nAds")) $("nAds").textContent = adsCfg.ads.filter(a => adState(a)[0] === "Showing").length || ""; moreBadge();
}
function renderView() {
  ({ studio: () => renderStudio(), news: () => renderNews(), learn: () => renderLearn(), sources: () => renderSources(), events: () => renderEvents(), overview: renderOverview, approvals: renderInbox, calendar: renderWeek, analytics: () => renderAnalytics(), controls: () => renderControls(), ads: () => renderAds(), channels: renderChannels, stories: renderStories, rules: renderRules, log: renderLog })[view]();
}
function go(v) {
  view = v;
  document.querySelectorAll(".nav [data-view]").forEach(b => { b.classList.toggle("on", b.dataset.view === v); b.setAttribute("aria-selected", b.dataset.view === v); });
  document.querySelectorAll(".view").forEach(s => s.hidden = s.id !== "view-" + v);
  $("moreBtn").classList.toggle("on", !!$("morePanel").querySelector(`[data-view="${v}"]`)); closeMore();
  renderView(); window.scrollTo({ top: 0 });
}

function alarms() {
  const list = [], ready = [], failed = [];
  for (const p of approved()) for (const k of KEYS) { const st = plState(p, k); if (st === "ready") ready.push(p); if (st === "failed") failed.push(p); }
  if (failed.length) list.push({ lvl: "red", text: `${failed.length} post${failed.length > 1 ? "s" : ""} failed to publish`, go: "overview" });
  const stale = status.lastRun && Date.now() - Date.parse(status.lastRun) > 3 * 3600e3 && approved().length;
  if (stale) list.push({ lvl: "red", text: `Posting robot last ran ${ago(status.lastRun)}`, go: "overview" });
  if (ready.length) list.push({ lvl: "amber", text: `${ready.length} post${ready.length > 1 ? "s" : ""} ready for you to post by hand`, go: "overview" });
  const nn = reviewOn() ? newsUndecided() : 0; if (nn) list.push({ lvl: "amber", text: `${nn} news stor${nn > 1 ? "ies" : "y"} waiting for your approval`, go: "news" });
  const n = pending().length; if (n) list.push({ lvl: "amber", text: `${n} social post${n > 1 ? "s" : ""} awaiting your approval`, go: "approvals" });
  const ne = (events.items || []).filter(x => x.status === "pending").length; if (ne) list.push({ lvl: "amber", text: `${ne} event${ne > 1 ? "s" : ""} found by the robot to review`, go: "events" });
  const nl = learnFailedCount(); if (nl) list.push({ lvl: "red", text: `${nl} lesson video${nl > 1 ? "s" : ""} couldn't be processed`, go: "learn" });
  const ns = trialsReady(); if (ns) list.push({ lvl: "amber", text: `${ns} new source${ns > 1 ? "s" : ""} ready for your review`, go: "sources" });
  const nf = sourcesFailing(); if (nf) list.push({ lvl: "amber", text: `${nf} news source${nf > 1 ? "s" : ""} not working`, go: "sources" });
  if (dirty.size) list.push({ lvl: "info", text: conn ? "Unsaved changes: press Save at the top right" : "Demo mode: changes aren't saved", go: null });
  return list;
}
function renderAlarms() {
  const a = alarms();
  $("alarms").innerHTML = a.length ? a.map(x => `<button class="alarm ${x.lvl}" ${x.go ? `data-go="${x.go}"` : "disabled"}><i></i>${esc(x.text)}</button>`).join("")
    : `<div class="alarm ok"><i></i>All systems normal</div>`;
}

/* ---------- overview ---------- */
function weekPosted() { let n = 0; const wk = Date.now() - 7 * 864e5; for (const p of approved().concat(social.posts.filter(p => p.state !== "approved" && p.platforms))) for (const k of KEYS) if (plState(p, k) === "posted" && Date.parse(postedAt(p, k) || 0) > wk) n++; return n; }
function renderOverview() {
  let scheduled = 0; for (const p of approved()) for (const k of KEYS) if (plState(p, k) === "scheduled") scheduled++;
  const stations = [
    { label: "Stories found", n: news.items.length, go: "stories" },
    { label: "Awaiting approval", n: pending().length, go: "approvals", hot: pending().length > 0 },
    { label: "Scheduled posts", n: scheduled, go: "calendar" },
    { label: "Posted this week", n: weekPosted(), go: "calendar" }
  ];
  $("line").innerHTML = stations.map((s, i) => `
    ${i ? `<div class="pipe ${stations[i - 1].n ? "flow" : ""}" aria-hidden="true"><span></span></div>` : ""}
    <button class="station ${s.hot ? "hot" : ""}" data-go="${s.go}"><span class="tank"><b>${s.n}</b></span><span class="lbl">${s.label}</span></button>`).join("");

  $("faces").innerHTML = KEYS.map(k => {
    const ch = settings().channels[k], auto = !!status.connected?.[k];
    let lamp = !ch.on ? "" : auto ? "on" : "amber", mode = !ch.on ? "Off" : auto ? "Auto-post" : "You post";
    const fails = approved().some(p => plState(p, k) === "failed"); if (ch.on && fails) lamp = "red";
    const next = approved().map(p => plState(p, k) === "scheduled" ? p.platforms[k].at : null).filter(Boolean).sort()[0];
    let wk = 0; for (const p of social.posts) if (p.platforms && plState(p, k) === "posted" && Date.parse(postedAt(p, k) || 0) > Date.now() - 7 * 864e5) wk++;
    return `<button class="face f-${k}" data-go="channels">${plate(k)}<span class="fname">${PL[k].name}</span><i class="lamp ${lamp}"></i>
      <span class="mode">${mode}</span><span class="kv"><small>Next</small>${next ? esc(fmtWhen(next)) : "None scheduled"}</span><span class="kv"><small>This week</small>${wk} posted</span></button>`;
  }).join("");

  const needs = [];
  for (const p of approved()) for (const k of KEYS) {
    const st = plState(p, k);
    if (st === "ready") needs.push(`<div class="need">${plate(k)}<div><b>${esc(p.title)}</b><small>Ready since ${esc(fmtWhen(p.platforms[k].at))}</small></div><button class="btn primary" data-postnow="${esc(p.id)}|${k}">Post now</button></div>`);
    if (st === "failed") needs.push(`<div class="need bad">${plate(k)}<div><b>${esc(p.title)}</b><small>${esc(resultOf(p, k).error || "Failed")}</small></div><button class="btn ghost" data-retry="${esc(p.id)}|${k}">Retry</button><button class="btn ghost" data-postnow="${esc(p.id)}|${k}">Post by hand</button></div>`);
  }
  if (pending().length) needs.push(`<div class="need"><span class="plate">OK?</span><div><b>${pending().length} new stor${pending().length > 1 ? "ies" : "y"} to review</b><small>Approve to schedule them on your channels</small></div><button class="btn primary" data-go="approvals">Review</button></div>`);
  $("needs").innerHTML = needs.join("") || `<p class="empty">Nothing needs you. The robots have it.</p>`;

  // trend: posts per day, last 14 days
  const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 13 + i); return { d, n: 0 }; });
  for (const p of social.posts) if (p.platforms) for (const k of KEYS) if (plState(p, k) === "posted") {
    const t = Date.parse(postedAt(p, k) || 0); const i = days.findIndex((x, j) => t >= x.d && (j === 13 || t < days[j + 1].d)); if (i >= 0) days[i].n++;
  }
  const max = Math.max(4, ...days.map(x => x.n)), W = 14 * 26;
  $("trend").innerHTML = `<svg viewBox="0 0 ${W} 120" role="img" aria-label="Posts per day for the last 14 days">
    <line x1="0" y1="96" x2="${W}" y2="96" class="axis"/>
    ${days.map((x, i) => { const h = Math.round(x.n / max * 80); return `<rect x="${i * 26 + 5}" y="${96 - h}" width="16" height="${h}" rx="2" class="${i === 13 ? "today" : ""}"><title>${x.d.toLocaleDateString()}: ${x.n}</title></rect>${x.n ? `<text x="${i * 26 + 13}" y="${90 - h}" class="v">${x.n}</text>` : ""}<text x="${i * 26 + 13}" y="112" class="d">${x.d.toLocaleDateString([], { weekday: "narrow" })}</text>`; }).join("")}</svg>`;

  const lastRun = status.runs?.[status.runs.length - 1];
  $("health").innerHTML = `
    <dt><i class="lamp ${news.updatedAt && Date.now() - Date.parse(news.updatedAt) < 8 * 3600e3 ? "on" : "amber"}"></i>News robot</dt><dd>Updated ${esc(ago(news.updatedAt))} · runs every 6 h</dd>
    <dt><i class="lamp ${!status.lastRun ? "" : (status.errors || []).some(e => Date.now() - Date.parse(e.at) < 864e5) ? "red" : "on"}"></i>Posting robot</dt><dd>${status.lastRun ? `Ran ${esc(ago(status.lastRun))}${lastRun ? `, posted ${lastRun.posted}` : ""}` : "Hasn't run yet"} · runs hourly</dd>
    <dt><i class="lamp ${conn ? "on" : ""}"></i>Dashboard</dt><dd>${conn ? "Connected to the website" : "Demo mode"}</dd>`;
}

/* ---------- approvals ---------- */
const drafts = {}; // per-draft UI state: {tab, when, at}
function previewHtml(p, k, caption) {
  const poster = media(p.poster), v = media(p.vvideo || p.video), vposter = p.vvideo ? media(p.vposter) : poster;
  if (PL[k].frame === "vertical") return `
    <div class="phone"><div class="screen9">
      ${v ? `<video src="${v}" ${vposter ? `poster="${vposter}"` : ""} preload="none" playsinline controls muted></video>` : poster ? `<img src="${poster}" alt="">` : ""}
      <div class="ov"><b>@techzineerdaily</b><p>${esc(caption)}</p></div><span class="pf">${PL[k].name}</span>
    </div></div>`;
  let host = ""; try { host = new URL(p.link).hostname; } catch (e) {}
  return `<div class="cardframe"><div class="who"><span class="tile"></span><div><b>TechZineer</b><small>${PL[k].name} · now</small></div></div>
    <p class="cap">${esc(caption)}</p>
    <div class="linkcard">${poster ? `<img src="${poster}" alt="">` : ""}<div><b>${esc(p.title)}</b><small>${esc(host)}</small></div></div></div>`;
}
function renderInbox() {
  const list = pending();
  $("approveAll").hidden = !list.length;
  $("inbox").innerHTML = list.length ? list.map(p => {
    const ui = drafts[p.id] ||= { tab: KEYS.find(k => p.platforms[k]?.on) || "linkedin", when: "suggested", at: "" };
    const k = ui.tab, pl = p.platforms[k];
    const thumb = media(p.thumb) || media(p.poster);
    return `<article class="draft panel" data-draft="${esc(p.id)}">
      <header>${thumb ? `<img src="${thumb}" alt="">` : `<span class="noimg"></span>`}
        <div><h3>${esc(p.title)}</h3><p class="meta"><span>${esc(p.cat || "")}</span><span>${esc(p.co || "")}</span><span>${esc(REG[p.region] || "")}</span><span>Found ${esc(ago(p.created))}</span></p></div></header>
      <div class="chips" role="group" aria-label="Post to">
        ${KEYS.map(x => `<button class="chip c-${x} ${p.platforms[x]?.on ? "on" : ""} ${x === k ? "cur" : ""}" data-chip="${esc(p.id)}|${x}" aria-pressed="${!!p.platforms[x]?.on}"><i class="lamp ${p.platforms[x]?.on ? "on" : ""}"></i>${PL[x].code}</button>`).join("")}
        <span class="chiphelp">Tap a platform to edit it. Tap again to switch it on or off.</span>
      </div>
      <div class="editor">
        <div class="preview">${previewHtml(p, k, pl.caption)}</div>
        <div class="fields">
          <label>${PL[k].name} caption <small>${pl.caption.length} characters</small><textarea rows="8" data-cap="${esc(p.id)}|${k}">${esc(pl.caption)}</textarea></label>
          <label>When
            <select data-when="${esc(p.id)}"><option value="suggested" ${ui.when === "suggested" ? "selected" : ""}>Suggested times (best for each platform)</option><option value="now" ${ui.when === "now" ? "selected" : ""}>As soon as possible</option><option value="pick" ${ui.when === "pick" ? "selected" : ""}>Pick a time</option></select>
          </label>
          ${ui.when === "pick" ? `<input type="datetime-local" data-at="${esc(p.id)}" value="${esc(ui.at || toLocalInput(suggestTime(k)))}" aria-label="Post time">` : ""}
          ${ui.when === "suggested" ? `<ul class="slots">${KEYS.filter(x => p.platforms[x]?.on).map(x => `<li>${plate(x)}${esc(fmtWhen(suggestTime(x)))}${status.connected?.[x] ? "" : " <small>(you post)</small>"}</li>`).join("")}</ul>` : ""}
        </div>
      </div>
      <footer><button class="btn ghost" data-reject="${esc(p.id)}">Reject</button>${p.kind === "lesson" ? "" : `<button class="btn ghost" data-rejectremove="${esc(p.id)}">Reject and remove from app</button>`}<button class="btn primary" data-approve="${esc(p.id)}">Approve and schedule</button></footer>
    </article>`;
  }).join("") : `<div class="empty panel">All caught up. New stories appear here after the news robot runs.</div>`;
}
function approve(id, quiet) {
  const d = inbox.posts.find(p => p.id === id); if (!d) return;
  const ui = drafts[d.id] || { when: "suggested" }, taken = [];
  const p = structuredClone(d); p.state = "approved"; p.approvedAt = new Date().toISOString();
  for (const k of KEYS) {
    const pl = p.platforms[k] ||= { on: false, caption: "" };
    if (!pl.on) continue;
    pl.at = ui.when === "now" ? new Date().toISOString() : ui.when === "pick" && ui.at ? new Date(ui.at).toISOString() : suggestTime(k, taken);
    taken.push(pl.at);
  }
  social.posts = social.posts.filter(x => x.id !== p.id); social.posts.unshift(p);
  delete drafts[id]; markDirty("social");
  if (!quiet) { toast("Approved and scheduled"); renderAll(); }
}
function reject(id) {
  const d = inbox.posts.find(p => p.id === id); if (!d) return;
  social.posts.unshift({ id: d.id, storyId: d.storyId, title: d.title, state: "rejected", rejectedAt: new Date().toISOString() });
  delete drafts[id]; markDirty("social"); renderAll(); toast("Rejected. It won't be posted.");
}

/* ---------- calendar ---------- */
function weekStart() { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 1 + weekOffset * 7); return d; }   // yesterday + the next 6 days
function renderWeek() {
  const start = weekStart(), end = new Date(start); end.setDate(end.getDate() + 7);
  $("wkLabel").textContent = `${start.toLocaleDateString([], { month: "short", day: "numeric" })} – ${new Date(end - 1).toLocaleDateString([], { month: "short", day: "numeric" })}`;
  const items = [];
  for (const p of social.posts) if (p.platforms && p.state !== "rejected") for (const k of KEYS) {
    const pl = p.platforms[k]; const st = plState(p, k); if (st === "off") continue;
    const t = st === "posted" ? (postedAt(p, k) || pl.at) : pl.at; if (!t) continue;
    if (Date.parse(t) >= start && Date.parse(t) < end) items.push({ p, k, t, st });
  }
  items.sort((a, b) => a.t.localeCompare(b.t));
  const today = new Date().toDateString();
  $("week").innerHTML = [...Array(7)].map((_, i) => {
    const d = new Date(start); d.setDate(d.getDate() + i);
    const mine = items.filter(x => new Date(x.t).toDateString() === d.toDateString());
    return `<div class="day ${d.toDateString() === today ? "today" : ""} ${d < new Date().setHours(0, 0, 0, 0) ? "past" : ""}" data-day="${d.toISOString()}">
      <h4>${d.toLocaleDateString([], { weekday: "short" })} <b>${d.getDate()}</b></h4>
      ${mine.map(x => `<button class="slot s-${x.st} b-${x.k}" draggable="${x.st === "scheduled"}" data-slot="${esc(x.p.id)}|${x.k}"><i class="dot s-${x.st}"></i><span class="t">${esc(fmtTime(x.t))}</span>${plate(x.k)}<span class="h">${esc(x.p.title)}</span></button>`).join("") || `<span class="none">No posts</span>`}
    </div>`;
  }).join("");
}
function openEdit(id, k) {
  const p = social.posts.find(x => x.id === id); if (!p) return;
  const pl = p.platforms[k], st = plState(p, k), res = resultOf(p, k);
  $("editBody").innerHTML = `
    <h2 id="edTitle">${plate(k)} ${PL[k].name}</h2>
    <p class="quote">${esc(p.title)}</p>
    <p class="stline"><i class="dot s-${st}"></i>${({ scheduled: "Scheduled", ready: "Ready for you to post", sending: "Posting at the next robot run", posted: "Posted", failed: "Failed: " + esc(res.error || "") })[st] || ""}
      ${st === "posted" && httpsUrl(res.postUrl) ? ` · <a href="${esc(httpsUrl(res.postUrl))}" target="_blank" rel="noopener">View post</a>` : ""}</p>
    ${st === "posted" ? `
    <div class="mstats"><h3>Numbers ${["facebook", "instagram"].includes(k) && status.connected?.[k] ? "<small>collected automatically every hour</small>" : k === "youtube" && pl.link ? "<small>collected automatically if a YouTube key is set; type them in otherwise</small>" : "<small>type them in from the app</small>"}</h3>
      <div class="mgrid">${["views", "likes", "comments", "shares"].map(f => `<label>${f[0].toUpperCase() + f.slice(1)}<input type="number" min="0" inputmode="numeric" id="ms-${f}" value="${esc(pl.manualStats?.[f] ?? stats.posts?.[id]?.[k]?.[f] ?? "")}"></label>`).join("")}</div>
      <label>Post link<input type="url" id="msLink" value="${esc(pl.link || "")}" placeholder="https://…"></label>
      <button class="btn primary" data-savestats="${esc(id)}|${k}">Save numbers</button></div>` : `
    <label>Post time<input type="datetime-local" id="edAt" value="${esc(toLocalInput(pl.at || suggestTime(k)))}"></label>
    <label>Caption<textarea id="edCap" rows="8">${esc(pl.caption)}</textarea></label>`}
    <div class="row">
      ${st === "posted" ? "" : `<button class="btn ghost" data-unsched="${esc(id)}|${k}">Don't post here</button>`}
      ${st === "ready" || st === "failed" ? `<button class="btn ghost" data-postnow="${esc(id)}|${k}">Post now</button>` : ""}
      <button class="btn ghost" data-close>Close</button>
      ${st === "posted" ? "" : `<button class="btn primary" data-saveedit="${esc(id)}|${k}">Save</button>`}
    </div>`;
  $("editModal").classList.add("show");
}

/* ---------- post by hand ---------- */
function openPostNow(id, k) {
  const p = social.posts.find(x => x.id === id); if (!p) return;
  const pl = p.platforms[k], v = media(PL[k].frame === "vertical" ? (p.vvideo || p.video) : (p.video || p.vvideo));
  const canShareFiles = !!(navigator.canShare && window.File);
  $("postBody").innerHTML = `
    <h2 id="pnTitle">${plate(k)} Post to ${PL[k].name}</h2>
    <div class="pnmedia ${PL[k].frame}">${v ? `<video src="${v}" ${media(PL[k].frame === "vertical" && p.vvideo ? p.vposter : p.poster) ? `poster="${media(PL[k].frame === "vertical" && p.vvideo ? p.vposter : p.poster)}"` : ""} controls playsinline preload="metadata"></video>` : `<p class="empty">This story has no video yet.</p>`}</div>
    <label>Caption ${k === "youtube" ? "<small>first line is the title</small>" : ""}<textarea id="pnCap" rows="6">${esc(pl.caption)}</textarea></label>
    <ol class="steps">
      ${canShareFiles && v ? `<li><button class="btn primary" data-share="${esc(id)}|${k}">Share video to the ${PL[k].name} app</button><small>Opens your phone's share sheet with the video and caption.</small></li>` : ""}
      <li><button class="btn ghost" data-copycap>Copy caption</button> ${v ? `<a class="btn ghost" href="${v}" download>Save video</a>` : ""} ${PL[k].manual ? `<a class="btn ghost" href="${PL[k].manual}" target="_blank" rel="noopener">Open ${PL[k].name}</a>` : ""}</li>
      <li><label class="grow">Post link <small>optional: paste it so views and likes can be tracked</small><input id="pnLink" type="url" placeholder="https://…" value="${esc(pl.link || "")}"></label></li>
      <li><button class="btn ok" data-markdone="${esc(id)}|${k}">I've posted it</button></li>
    </ol>
    <div class="row"><button class="btn ghost" data-close>Close</button></div>`;
  $("postModal").classList.add("show");
}
async function shareVideo(id, k) {
  const p = social.posts.find(x => x.id === id), v = media(PL[k].frame === "vertical" ? (p.vvideo || p.video) : p.video);
  try {
    toast("Preparing video…");
    const blob = await (await fetch(v)).blob();
    const file = new File([blob], "techzineer-daily.mp4", { type: "video/mp4" });
    const text = $("pnCap").value;
    try { await navigator.clipboard.writeText(text); } catch (e) {}
    if (!navigator.canShare({ files: [file] })) throw new Error("Sharing videos isn't supported here");
    await navigator.share({ files: [file], text });
    toast("Caption also copied, paste it in the app");
  } catch (e) { if (e.name !== "AbortError") toast(e.message || "Couldn't share. Use Save video instead."); }
}

/* ---------- channels ---------- */
function renderChannels() {
  const s = settings();
  $("reqApproval").setAttribute("aria-checked", String(!!s.requireApproval));
  $("chanList").innerHTML = KEYS.map(k => {
    const ch = s.channels[k], auto = !!status.connected?.[k];
    return `<article class="chface panel f-${k}">
      <header>${plate(k)}<h3>${PL[k].name}</h3>
        <span class="mode"><i class="lamp ${!ch.on ? "" : auto ? "on" : "amber"}"></i>${!ch.on ? "Off" : auto ? "Connected: posts automatically" : "You post with one tap"}</span>
        <button class="toggle" role="switch" aria-checked="${!!ch.on}" data-chon="${k}" aria-label="${PL[k].name} on or off"><i></i></button></header>
      <p class="how">${esc(PL[k].how)}</p>
      <div class="cfg">
        <div><h4>Posting times <small>${esc(s.tz)}</small></h4>
          <div class="times">${(ch.times || []).map((t, i) => `<span class="time">${esc(t)}<button class="x" data-untime="${k}|${i}" aria-label="Remove ${esc(t)}">✕</button></span>`).join("")}
          <form class="addtime" data-addtime="${k}"><input type="time" required aria-label="Add a posting time"><button class="btn ghost">Add</button></form></div></div>
        <label>Hashtags added to new captions<input value="${esc(ch.tags || "")}" data-tags="${k}"></label>
      </div>
      ${PL[k].secrets ? `<details class="setup"><summary>${auto ? "Connected" : "How to connect"}</summary>
        <p>Add this key as a GitHub secret (repository → Settings → Secrets and variables → Actions). The README shows how to get it.</p>
        <ul>${PL[k].secrets.map(x => `<li><code>${x}</code></li>`).join("")}</ul></details>` : ""}
    </article>`;
  }).join("");
}

/* ---------- stories, rules, log ---------- */
function fillCats() { const cats = [...new Set(news.items.map(n => n.cat))].sort(); $("fCat").innerHTML = `<option value="">All topics</option>` + cats.map(c => `<option>${esc(c)}</option>`).join(""); }
function renderStories() {
  const q = $("q").value.trim().toLowerCase(), r = $("fRegion").value, c = $("fCat").value;
  const items = news.items.filter(n => (!r || (n.region || "global") === r) && (!c || n.cat === c) && (!q || [n.title, n.co, n.src, n.body].join(" ").toLowerCase().includes(q)));
  $("storyList").innerHTML = items.length ? items.map(n => `
    <article class="story panel">
      ${media(n.thumb) ? `<img src="${media(n.thumb)}" alt="" loading="lazy">` : `<span class="noimg"></span>`}
      <div class="info"><h3>${esc(n.title)}</h3><p class="meta"><span>${esc(n.cat)}</span><span>${esc(n.co || "")}</span><span>${esc(n.src || "")}</span><span>${esc((n.date || "").slice(0, 10))}</span></p></div>
      <div class="acts">
        <select data-region="${esc(n.id)}" aria-label="Edition">${Object.entries(REG).map(([k, v]) => `<option value="${k}" ${((n.region || "global") === k) ? "selected" : ""}>${v}</option>`).join("")}</select>
        ${httpsUrl(n.url) ? `<a class="btn ghost" href="${esc(httpsUrl(n.url))}" target="_blank" rel="noopener">Source</a>` : ""}
        <button class="btn ghost ${config.breaking?.id === n.id ? "pinned" : ""}" data-pin="${esc(n.id)}">${config.breaking?.id === n.id ? "Breaking ✓" : "Pin as breaking"}</button>
        <button class="btn danger" data-remove="${esc(n.id)}">Remove</button>
      </div>
    </article>`).join("") : `<p class="empty">No stories match.</p>`;
}
function renderRules() {
  document.querySelectorAll(".rule").forEach(box => {
    const kind = box.dataset.kind, list = block[kind] || [];
    box.querySelector("ul").innerHTML = list.length ? list.map((v, i) => `<li><span>${esc(v)}</span><button class="x" data-unrule="${kind}:${i}" aria-label="Remove rule ${esc(v)}">✕</button></li>`).join("") : `<li class="none">No rules yet</li>`;
  });
}
function renderLog() {
  const log = [...(block.log || [])].reverse();
  $("logBody").innerHTML = log.length ? log.map(l => `<tr><td>${esc((l.at || "").slice(0, 10))}</td><td>${esc(l.title)}<br><small>${esc(l.src || "")}</small></td><td>${esc(l.reason)}</td><td>${esc(l.note || "")}</td></tr>`).join("") : `<tr><td colspan="4" class="empty">Nothing removed yet.</td></tr>`;
}
const low = x => String(x || "").toLowerCase();
function isBlocked(n) {
  const text = low(n.title) + " " + low(n.body);
  return (block.companies || []).some(c => low(n.co) === low(c) || text.includes(low(c))) ||
    (block.sources || []).some(s => low(n.src).includes(low(s)) || low(n.url).includes(low(s))) ||
    (block.keywords || []).some(k => k && text.includes(low(k)));
}
function openRemove(storyId, then) {
  removing = news.items.find(n => n.id === storyId); afterRemove = then || null;
  if (!removing) { if (then) then(); return; }
  $("rmStory").textContent = removing.title; $("rmCo").textContent = removing.co || ""; $("rmSrc").textContent = removing.src || "";
  $("rmBlockCo").checked = $("rmBlockSrc").checked = false; $("rmNote").value = ""; $("rmReason").selectedIndex = 0;
  $("rmBlockCo").closest("label").hidden = !removing.co || removing.co === "Industry";
  $("removeModal").classList.add("show");
}

function closeMore() { $("morePanel").hidden = true; $("moreBtn").setAttribute("aria-expanded", "false"); }
addEventListener("resize", () => closeMore()); addEventListener("scroll", () => closeMore(), { passive: true });
function moreBadge() { $("moreDot").hidden = ![...$("morePanel").querySelectorAll(".n:not(.muted)")].some(n => n.textContent.trim()); }

/* ---------- events ---------- */
document.addEventListener("click", e => {
  const t = e.target, at = sel => t.closest(sel);
  let el;
  if (at("#moreBtn")) {
    const p = $("morePanel"), r = $("moreBtn").getBoundingClientRect(); p.hidden = !p.hidden; $("moreBtn").setAttribute("aria-expanded", String(!p.hidden));
    if (!p.hidden) { p.style.top = (r.bottom + 6) + "px"; p.style.maxHeight = Math.max(160, innerHeight - r.bottom - 14) + "px"; p.style.left = Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8)) + "px"; }
    return;
  }
  if (at("#openConnect")) return openConnect();
  if (!at("#moreWrap")) closeMore();
  if ((el = at(".nav [data-view]"))) return go(el.dataset.view);
  if ((el = at("[data-go]"))) return go(el.dataset.go);
  if (at("[data-close]")) { document.querySelectorAll(".modal.show").forEach(m => m.classList.remove("show")); return; }
  if (t.classList.contains("modal")) { t.classList.remove("show"); return; }

  if ((el = at("[data-chip]"))) {
    const [id, k] = el.dataset.chip.split("|"), d = inbox.posts.find(p => p.id === id), ui = drafts[id];
    if (ui.tab === k) d.platforms[k].on = !d.platforms[k].on; else { ui.tab = k; }
    return renderInbox();
  }
  if ((el = at("[data-approve]"))) return approve(el.dataset.approve);
  if ((el = at("[data-reject]"))) return reject(el.dataset.reject);
  if ((el = at("[data-rejectremove]"))) { const id = el.dataset.rejectremove, d = inbox.posts.find(p => p.id === id); return openRemove(d?.storyId, () => reject(id)); }
  if (t.id === "approveAll") { const ids = pending().map(p => p.id); ids.forEach(id => approve(id, true)); renderAll(); return toast(`${ids.length} approved and scheduled`); }

  if ((el = at("[data-slot]"))) { const [id, k] = el.dataset.slot.split("|"); return openEdit(id, k); }
  if ((el = at("[data-saveedit]"))) {
    const [id, k] = el.dataset.saveedit.split("|"), p = social.posts.find(x => x.id === id), pl = p.platforms[k];
    const v = $("edAt").value; if (v) pl.at = new Date(v).toISOString();
    pl.caption = $("edCap").value.slice(0, 2200);
    markDirty("social"); $("editModal").classList.remove("show"); renderAll(); return toast("Saved. Press Publish to send it to the robot.");
  }
  if ((el = at("[data-savestats]"))) {
    const [id, k] = el.dataset.savestats.split("|"), pl = social.posts.find(x => x.id === id).platforms[k];
    pl.manualStats = Object.fromEntries(["views", "likes", "comments", "shares"].map(f => [f, Math.max(0, Math.round(+$("ms-" + f).value || 0))]));
    const link = httpsUrl($("msLink").value.trim()); if (link) pl.link = link;
    (stats.posts[id] ||= {})[k] = { ...(stats.posts[id][k] || {}), ...pl.manualStats, manual: true, postedAt: postedAt(social.posts.find(x => x.id === id), k) };
    markDirty("social"); $("editModal").classList.remove("show"); renderAll(); return toast("Numbers saved");
  }
  if ((el = at("[data-unsched]"))) {
    const [id, k] = el.dataset.unsched.split("|"); social.posts.find(x => x.id === id).platforms[k].on = false;
    markDirty("social"); $("editModal").classList.remove("show"); renderAll(); return toast(`Removed from ${PL[k].name}`);
  }
  if ((el = at("[data-retry]"))) {
    const [id, k] = el.dataset.retry.split("|"), pl = social.posts.find(x => x.id === id).platforms[k];
    pl.attempt = (pl.attempt || 0) + 1; pl.at = new Date().toISOString(); markDirty("social"); renderAll(); return toast("Will retry at the next robot run after you publish");
  }
  if ((el = at("[data-postnow]"))) { document.querySelectorAll(".modal.show").forEach(m => m.classList.remove("show")); const [id, k] = el.dataset.postnow.split("|"); return openPostNow(id, k); }
  if ((el = at("[data-share]"))) { const [id, k] = el.dataset.share.split("|"); return shareVideo(id, k); }
  if (at("[data-copycap]")) { navigator.clipboard.writeText($("pnCap").value).then(() => toast("Caption copied"), () => { $("pnCap").select(); toast("Select the text and copy it"); }); return; }
  if ((el = at("[data-markdone]"))) {
    const [id, k] = el.dataset.markdone.split("|"), pl = social.posts.find(x => x.id === id).platforms[k];
    pl.done = true; pl.doneAt = new Date().toISOString(); pl.caption = $("pnCap").value.slice(0, 2200);
    const link = httpsUrl($("pnLink").value.trim()); if (link) pl.link = link;
    markDirty("social"); $("postModal").classList.remove("show"); renderAll(); return toast(`Marked as posted on ${PL[k].name}`);
  }

  if ((el = at("[data-chon]"))) { const k = el.dataset.chon; settings().channels[k].on = !settings().channels[k].on; markDirty("social"); renderChannels(); return; }
  if (t.closest("#reqApproval")) { settings().requireApproval = !settings().requireApproval; markDirty("social"); renderChannels(); return toast(settings().requireApproval ? "Every post waits for your approval" : "New posts will be scheduled without approval"); }
  if ((el = at("[data-untime]"))) { const [k, i] = el.dataset.untime.split("|"); settings().channels[k].times.splice(+i, 1); markDirty("social"); return renderChannels(); }

  if ((el = at("[data-pin]"))) { const id = el.dataset.pin; config.breaking = config.breaking?.id === id ? { id: "", until: "" } : { id, until: new Date(Date.now() + 24 * 3600e3).toISOString() }; markDirty("config"); renderStories(); return toast(config.breaking.id ? "Pinned as breaking news for 24 hours" : "Unpinned"); }
  if ((el = at("[data-remove]"))) return openRemove(el.dataset.remove);
  if ((el = at("[data-unrule]"))) { const [k, i] = el.dataset.unrule.split(":"); block[k].splice(+i, 1); markDirty("block"); return renderRules(); }

  if (t.id === "wkPrev") { weekOffset--; return renderWeek(); }
  if (t.id === "wkNext") { weekOffset++; return renderWeek(); }
  if (t.id === "wkToday") { weekOffset = 0; return renderWeek(); }
});
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.cap) { const [id, k] = t.dataset.cap.split("|"), d = inbox.posts.find(p => p.id === id); d.platforms[k].caption = t.value.slice(0, 2200);
    const lab = t.closest("label").querySelector("small"); if (lab) lab.textContent = `${t.value.length} characters`;
    const pv = t.closest(".editor").querySelector(".cap, .ov p"); if (pv) pv.textContent = t.value; }
  if (t.dataset.at) drafts[t.dataset.at].at = t.value;
  if (t.dataset.tags) { settings().channels[t.dataset.tags].tags = t.value.slice(0, 300); markDirty("social"); }
  if (["q", "fRegion", "fCat"].includes(t.id)) renderStories();
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.when) { drafts[t.dataset.when].when = t.value; renderInbox(); }
  if (t.dataset.region) { const n = news.items.find(x => x.id === t.dataset.region); if (n) { n.region = t.value; markDirty("news"); toast(`Moved to ${REG[t.value]} edition`); } }
});
document.addEventListener("submit", e => {
  const f = e.target;
  if (f.dataset.addtime) {
    e.preventDefault(); const k = f.dataset.addtime, v = f.querySelector("input").value; if (!v) return;
    const ch = settings().channels[k]; ch.times = [...new Set([...(ch.times || []), v])].sort(); markDirty("social"); renderChannels(); return;
  }
  if (f.closest(".rule")) {
    e.preventDefault(); const kind = f.closest(".rule").dataset.kind, inp = f.querySelector("input"), v = inp.value.trim().slice(0, 80); if (!v) return;
    block[kind] = [...new Set([...(block[kind] || []), v])]; inp.value = "";
    const before = news.items.length; news.items = news.items.filter(n => !isBlocked(n)); const gone = before - news.items.length;
    if (gone) { block.log.push({ at: new Date().toISOString(), id: "", title: `${gone} stor${gone === 1 ? "y" : "ies"} removed by rule "${v}"`, src: "", reason: "Block rule", note: kind }); markDirty("news"); }
    markDirty("block"); renderRules(); renderNavCounts(); return toast(gone ? `Rule added, ${gone} removed` : "Rule added");
  }
});
$("removeForm").addEventListener("submit", e => {
  e.preventDefault(); const n = removing; if (!n) return;
  news.items = news.items.filter(x => x.id !== n.id);
  block.stories = [...new Set([...(block.stories || []), n.id, n.url].filter(Boolean))];
  if ($("rmBlockCo").checked && n.co) block.companies = [...new Set([...(block.companies || []), n.co])];
  if ($("rmBlockSrc").checked && n.src) block.sources = [...new Set([...(block.sources || []), n.src])];
  block.log.push({ at: new Date().toISOString(), id: n.id, title: n.title, src: n.src, url: n.url, reason: $("rmReason").value, note: $("rmNote").value.trim().slice(0, 300) });
  $("removeModal").classList.remove("show"); removing = null;
  markDirty("news"); markDirty("block");
  const then = afterRemove; afterRemove = null;
  if (then) then(); else { renderAll(); toast("Removed from the app"); }
});
document.addEventListener("keydown", e => { if (e.key === "Escape") document.querySelectorAll(".modal.show").forEach(m => m.classList.remove("show")); });

/* calendar drag and drop (mouse); on phones tap a post to change its time */
document.addEventListener("dragstart", e => { const s = e.target.closest?.("[data-slot]"); if (s) { e.dataTransfer.setData("text/plain", s.dataset.slot); e.dataTransfer.effectAllowed = "move"; } });
document.addEventListener("dragover", e => { const d = e.target.closest?.(".day"); if (d) { e.preventDefault(); d.classList.add("drop"); } });
document.addEventListener("dragleave", e => { const d = e.target.closest?.(".day"); if (d) d.classList.remove("drop"); });
document.addEventListener("drop", e => {
  const d = e.target.closest?.(".day"); if (!d) return; e.preventDefault(); d.classList.remove("drop");
  const [id, k] = (e.dataTransfer.getData("text/plain") || "").split("|"); const p = social.posts.find(x => x.id === id); if (!p) return;
  const pl = p.platforms[k], old = new Date(pl.at), nd = new Date(d.dataset.day); nd.setHours(old.getHours(), old.getMinutes(), 0, 0);
  if (nd < Date.now()) return toast("That time has passed. Pick a later day.");
  pl.at = nd.toISOString(); markDirty("social"); renderWeek(); renderAlarms(); toast(`Moved to ${fmtWhen(pl.at)}`);
});

/* ---------- connect ---------- */
// "Website" button: opens the live website once connected; before that it opens the connection box
$("connectBtn").addEventListener("click", () => {
  if (conn) { window.open(conn.site || "https://techzineer.com", "_blank", "noopener"); return; }
  openConnect();
});
function openConnect() {
  closeMore();
  $("cnRepo").value = conn?.repo || ""; $("cnBranch").value = conn?.branch || "main"; $("cnSite").value = conn?.site || ""; $("cnToken").value = ""; $("cnToken").required = !conn;
  $("cnTitle").textContent = conn ? "✓ Website connected" : "Connect the website";
  $("cnHelp").innerHTML = conn ? "Your Control room is connected and saving works. <b>Nothing to do here</b>: tap Done. Only paste a new access key if the old one expires." : "Changes are saved to your app's GitHub repository. The key stays on this device only.";
  $("cnToken").placeholder = conn ? "Saved on this device (hidden for safety)" : "github_pat_…";
  $("cnSave").textContent = conn ? "Update key" : "Connect"; $("cnCancel").textContent = conn ? "Done" : "Cancel";
  $("cnSave").classList.toggle("primary", !conn); $("cnSave").classList.toggle("ghost", !!conn); $("cnCancel").classList.toggle("primary", !!conn); $("cnCancel").classList.toggle("ghost", !conn);
  $("connectModal").classList.add("show");
}
$("connectForm").addEventListener("submit", e => {
  e.preventDefault();
  const repo = $("cnRepo").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return toast("Repository should look like name/repo");
  const site = httpsUrl($("cnSite").value.trim()).replace(/\/$/, "");
  conn = { repo, branch: $("cnBranch").value.trim() || "main", token: $("cnToken").value.trim() || conn?.token, ...(site ? { site } : {}) };
  store.set("tz_admin_conn", conn); $("connectModal").classList.remove("show"); load();
});
$("disconnectBtn").addEventListener("click", () => { conn = null; store.del("tz_admin_conn"); $("connectModal").classList.remove("show"); load(); toast("Disconnected. The key was removed from this device."); });

/* ---------- save: one button, tap twice to confirm ---------- */
let confirmSave = false;
function updateGuard() {
  const btn = $("publishBtn"), n = dirty.size;
  btn.disabled = !n; btn.classList.toggle("ready", !!n && !confirmSave); btn.classList.toggle("confirm", confirmSave);
  $("saveLabel").textContent = confirmSave ? "Tap again to save" : n ? `Save ${n} change${n > 1 ? "s" : ""}` : "All saved";
}
function disarmSave() { confirmSave = false; clearTimeout(updateGuard._t); updateGuard(); }
$("publishBtn").addEventListener("click", async () => {
  if (!dirty.size) return;
  if (!conn) return toast("Connect the website first (tap Demo mode)");
  if (!confirmSave) { confirmSave = true; updateGuard(); clearTimeout(updateGuard._t); updateGuard._t = setTimeout(disarmSave, 5000); return; }
  const btn = $("publishBtn"); confirmSave = false; clearTimeout(updateGuard._t); btn.disabled = true; btn.classList.remove("confirm", "ready"); $("saveLabel").textContent = "Saving…";
  try {
    if (dirty.has("news") || dirty.has("block")) {
      const latest = await readFile("public/news.json");
      const removed = new Set(block.stories || []), regions = new Map(news.items.map(n => [n.id, n.region]));
      latest.json.items = latest.json.items.filter(n => !removed.has(n.id) && !removed.has(n.url) && !isBlocked(n))
        .map(n => regions.has(n.id) ? { ...n, region: regions.get(n.id) } : n);
      await writeFile("public/news.json", latest.json, latest.sha, "Admin: update stories"); news = latest.json;
      const b = await readFile("public/blocklist.json", {});
      await writeFile("public/blocklist.json", block, b.sha, "Admin: update block rules and takedown log");
    }
    if (dirty.has("config")) { const c = await readFile("public/config.json", {}); await writeFile("public/config.json", config, c.sha, "Admin: app and robot settings"); }
    if (dirty.has("events")) { const e = await readFile("public/events.json", { items: [] }); await writeFile("public/events.json", events, e.sha, "Admin: trade shows and events"); }
    if (dirty.has("feeds")) { const f = await readFile("scripts/feeds.json", { regions: {} }); await writeFile("scripts/feeds.json", feeds, f.sha, "Admin: editions and news sources"); }
    if (dirty.has("ads")) await saveAds();
    if (dirty.has("learn")) { const l = await readFile("data/learn.json", { items: [] }); await writeFile("data/learn.json", learnAdmin, l.sha, "Admin: lesson details"); }
    if (dirty.has("social")) {
      const s = await readFile("data/social.json", {});
      await writeFile("data/social.json", social, s.sha, "Admin: social approvals and schedule");
    }
    const soon = approved().some(p => KEYS.some(k => p.platforms[k]?.on && !p.platforms[k].done && p.platforms[k].at && Date.parse(p.platforms[k].at) < Date.now() + 60 * 60000 && status.connected?.[k]));
    const republish = dirty.has("news") || dirty.has("block") || dirty.has("config") || dirty.has("events") || dirty.has("learn") || dirty.has("ads");
    if (republish) await dispatch("update-news.yml", { publish_only: "true" });
    if (soon) await dispatch("social-post.yml");
    const msg = [republish ? "the app updates in about 2–3 minutes" : dirty.has("feeds") ? "news sources apply at the next news run" : "", soon ? "posts due now go out in a few minutes" : dirty.has("social") ? "the posting robot will follow your schedule" : ""].filter(Boolean).join(" and ");
    dirty.clear(); notice(`Saved: ${msg}.`, "ok"); renderAll();
  } catch (e) {
    notice(`Saving failed: ${esc(e.message)}${e.status === 409 ? " The robot saved at the same moment. Press Save again." : ""}`, "err");
  }
  updateGuard();
});
window.addEventListener("beforeunload", e => { if (dirty.size && conn) { e.preventDefault(); e.returnValue = ""; } });

/* light / dark theme */
function applyTheme(t) {
  const dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("themeBtn").setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0f1417" : "#2b3238";
}
applyTheme(store.get("tz_admin_theme", "auto"));
$("themeBtn").addEventListener("click", () => { const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; store.set("tz_admin_theme", t); applyTheme(t); renderView(); });

/* clock */
const tick = () => { $("clock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
tick(); setInterval(tick, 15000);
setInterval(() => { if (view === "overview") renderOverview(); renderAlarms(); }, 60000);

document.addEventListener("DOMContentLoaded", load);
