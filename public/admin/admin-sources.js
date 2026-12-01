"use strict";
/* News sources: add a website, the robot checks it and brings sample headlines, you approve it,
   and it joins the daily list. Also shows every source's health so problems are easy to spot.
   Sources are saved in scripts/feeds.json; the robot's findings come from data/source-trials.json
   and data/sources-status.json (read-only here). */
let trials = { trials: {} }, health = { sources: {} };

const SRC_REGION = { na: "North America", in: "India", asia: "Asia", global: "Global" };
const srcHost = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const srcId = u => srcHost(u).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) + "-" + Date.now().toString(36).slice(-4);
const regionName = id => feeds.regions?.[id]?.name || SRC_REGION[id] || id;

function srcLog(action, site, name) {
  feeds.sourceLog = feeds.sourceLog || [];
  feeds.sourceLog.unshift({ at: new Date().toISOString(), action, site: String(site || "").slice(0, 200), name: String(name || "").slice(0, 60) });
  feeds.sourceLog = feeds.sourceLog.slice(0, 100);
}
function allTrials() {
  const out = [];
  for (const [rid, rg] of Object.entries(feeds.regions || {})) for (const t of rg.trial || []) out.push({ ...t, rid, res: trials.trials?.[t.id] });
  return out;
}
const trialsReady = () => allTrials().filter(t => t.res?.status === "ready").length;
const sourcesFailing = () => Object.values(health.sources || {}).filter(s => !s.ok && (s.fails || 0) >= 3).length;
function knownHosts() {
  const hs = new Set();
  for (const rg of Object.values(feeds.regions || {})) {
    for (const p of rg.publisher || []) { hs.add(srcHost(p.site || p.url)); hs.add(srcHost(p.url)); }
    for (const q of rg.google || []) { const m = /^site:([^\s]+)/i.exec(q); if (m) hs.add(m[1].replace(/^www\./, "").toLowerCase()); }
    for (const t of rg.trial || []) hs.add(srcHost(t.site));
  }
  hs.delete(""); return hs;
}

function trialCard(t) {
  const r = t.res, host = srcHost(t.site);
  let body, acts = `<button class="btn ghost" data-srcreject="${esc(t.id)}">${r?.status === "ready" ? "Reject" : "Remove"}</button>`;
  if (!r) body = `<p class="help">Waiting for the next robot run (every 6 hours). Press <b>Fetch news now</b> in Robots &amp; app to check it sooner.</p>`;
  else if (r.status === "ready") {
    body = `<p class="srcvia">${r.method === "rss" ? `Found the site's news feed <small>${esc(r.feedUrl)}</small>` : `No feed on this site, so the robot will follow it through Google News <small>${esc(r.query)}</small>`}</p>
      <h4>Sample headlines the robot found</h4>
      <ul class="srcsamples">${(r.samples || []).map(s => `<li>${httpsUrl(s.link) ? `<a href="${esc(httpsUrl(s.link))}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title)}${s.date ? ` <small>${esc(s.date)}</small>` : ""}</li>`).join("")}</ul>
      <p class="help">Approve if these are the kind of stories you want. Stories still go through the robot's relevance check and your block rules.</p>`;
    acts += `<button class="btn primary" data-srcapprove="${esc(t.id)}">Approve source</button>`;
  } else body = `<p class="notice err">${esc(r.error || "The robot couldn't read this site.")}</p><p class="help">The robot will try again next run. Remove it if it keeps failing.</p>`;
  return `<article class="panel srccard">
    <header><i class="lamp ${r?.status === "ready" ? "amber" : r && r.status !== "ready" ? "red" : ""}"></i><div><h3>${esc(t.name || host)}</h3>
      <small><a href="${esc(httpsUrl(t.site) || "#")}" target="_blank" rel="noopener">${esc(host)}</a> · ${esc(regionName(t.rid))} edition · added ${esc(ago(t.addedAt))}${r?.checkedAt ? ` · checked ${esc(ago(r.checkedAt))}` : ""}</small></div></header>
    ${body}<footer class="row">${acts}</footer></article>`;
}

function healthRows() {
  const rows = [];
  for (const [rid, rg] of Object.entries(feeds.regions || {})) {
    if (rg.enabled === false) continue;
    for (const [i, p] of (rg.publisher || []).entries()) rows.push({ rid, kind: "site", i, name: p.name, sub: srcHost(p.site || p.url), h: health.sources?.[p.url] });
    for (const [i, q] of (rg.google || []).entries()) rows.push({ rid, kind: "search", i, name: q, sub: "Google News search", h: health.sources?.["q:" + q] });
  }
  return rows;
}
function renderSources() {
  const list = allTrials();
  $("srcPending").innerHTML = list.length ? list.map(trialCard).join("") : `<p class="empty panel">No new sources waiting. Add one below.</p>`;
  const sel = $("srcRegion"), regs = Object.entries(feeds.regions || {}).filter(([, r]) => r.enabled !== false);
  sel.innerHTML = (regs.length ? regs : [["na", {}]]).map(([id]) => `<option value="${esc(id)}">${esc(regionName(id))}</option>`).join("");
  const rows = healthRows();
  $("srcHealth").innerHTML = rows.length ? `<table class="toptable srctable"><thead><tr><th>Source</th><th>Edition</th><th>Status</th><th class="r">Stories last run</th><th>Last checked</th><th></th></tr></thead><tbody>${rows.map(r => {
    const h = r.h, lamp = !h ? "" : h.ok ? (h.items ? "on" : "amber") : (h.fails >= 3 ? "red" : "amber");
    const st = !h ? "Not checked yet" : h.ok ? (h.items ? "Working" : "Working, nothing new") : `Failed ${h.fails}× in a row`;
    return `<tr><td class="t"><b>${esc(r.name)}</b><small>${esc(r.sub)}</small>${h && !h.ok && h.error ? `<small class="srcerr">${esc(h.error)}</small>` : ""}</td>
      <td>${esc(regionName(r.rid))}</td><td><span class="stline"><i class="lamp ${lamp}"></i>${esc(st)}</span></td><td class="r">${h ? esc(String(h.items)) : "–"}</td>
      <td>${h ? esc(ago(h.lastChecked)) : "–"}</td><td><button class="btn ghost small" data-srcremove="${esc(r.rid)}|${r.kind}|${r.i}">Remove</button></td></tr>`;
  }).join("")}</tbody></table>` : `<p class="empty">No sources yet.</p>`;
  const lg = feeds.sourceLog || [];
  $("srcLog").innerHTML = lg.length ? `<table><thead><tr><th>When</th><th>What</th><th>Source</th></tr></thead><tbody>${lg.slice(0, 30).map(x => `<tr><td>${esc(new Date(x.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</td><td>${esc(x.action)}</td><td>${esc(x.name || "")} <small>${esc(x.site)}</small></td></tr>`).join("")}</tbody></table>` : `<p class="empty">Changes to your sources will be listed here.</p>`;
  $("nSources").textContent = trialsReady() || "";
}

document.addEventListener("submit", e => {
  if (e.target.id !== "srcForm") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target).entries());
  let raw = String(f.site || "").trim(); if (raw && !/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  const site = httpsUrl(raw); if (!site) return toast("Enter a website address, e.g. https://www.ebmag.com");
  const host = srcHost(site);
  if (/(^|\.)linkedin\.com$/.test(host)) return toast("LinkedIn doesn't allow robots to read profiles. Add the company's own newsroom website instead.");
  if (knownHosts().has(host)) return toast(`${host} is already in your sources`);
  const rid = feeds.regions?.[f.region] ? f.region : Object.keys(feeds.regions || {})[0];
  if (!rid) return toast("Connect the website first (tap Demo mode)");
  const rg = feeds.regions[rid]; rg.trial = rg.trial || [];
  const name = String(f.name || "").trim().slice(0, 40);
  rg.trial.push({ id: srcId(site), site, name, addedAt: new Date().toISOString() });
  srcLog("Added for checking", site, name); markDirty("feeds"); e.target.reset(); renderSources(); renderAlarms();
  toast("Added. Publish, then the robot checks it on its next run.");
});
document.addEventListener("click", e => {
  let el;
  if ((el = e.target.closest("[data-srcapprove]"))) {
    const t = allTrials().find(x => x.id === el.dataset.srcapprove); if (!t || t.res?.status !== "ready") return;
    const rg = feeds.regions[t.rid], host = srcHost(t.site), name = t.name || t.res.feedTitle || host;
    if (t.res.method === "rss" && httpsUrl(t.res.feedUrl)) { rg.publisher = rg.publisher || []; rg.publisher.push({ name: name.slice(0, 40), url: t.res.feedUrl, site: t.site, addedAt: t.addedAt, approvedAt: new Date().toISOString() }); }
    else { rg.google = rg.google || []; if (!rg.google.includes(`site:${host}`)) rg.google.push(`site:${host}`); }
    rg.trial = rg.trial.filter(x => x.id !== t.id);
    srcLog("Approved", t.site, name); markDirty("feeds"); renderSources(); renderAlarms();
    return toast("Approved. Publish to save it. The robot uses it from the next run.");
  }
  if ((el = e.target.closest("[data-srcreject]"))) {
    const t = allTrials().find(x => x.id === el.dataset.srcreject); if (!t) return;
    feeds.regions[t.rid].trial = feeds.regions[t.rid].trial.filter(x => x.id !== t.id);
    srcLog(t.res?.status === "ready" ? "Rejected" : "Removed before checking", t.site, t.name); markDirty("feeds"); renderSources(); renderAlarms(); return;
  }
  if ((el = e.target.closest("[data-srcremove]"))) {
    const [rid, kind, i] = el.dataset.srcremove.split("|"), rg = feeds.regions?.[rid]; if (!rg) return;
    const list = kind === "site" ? rg.publisher : rg.google, item = list?.[+i]; if (item === undefined) return;
    list.splice(+i, 1);
    srcLog("Removed", kind === "site" ? (item.site || item.url) : item, kind === "site" ? item.name : "Google search");
    markDirty("feeds"); renderSources(); return toast("Removed. Publish to save.");
  }
});
