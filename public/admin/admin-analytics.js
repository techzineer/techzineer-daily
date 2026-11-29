"use strict";
/* Analytics: views, likes, comments and shares per platform, best topics, companies and posting times,
   latest comments and reader-app numbers. Data comes from data/social-stats.json, which the posting robot
   refreshes every hour (plus numbers you type in for TikTok / LinkedIn). Shares globals with admin.js. */

let range = 7, pfilter = new Set(KEYS);
const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1e4 ? Math.round(n / 1e3) + "K" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : String(Math.round(n));
const eng = m => (m.likes || 0) + (m.comments || 0) + (m.shares || 0);

function rows(fromDays, toDays = 0) {
  const lo = Date.now() - fromDays * 864e5, hi = Date.now() - toDays * 864e5, out = [];
  const byId = new Map(social.posts.map(p => [p.id, p]));
  for (const [pid, byP] of Object.entries(stats.posts || {})) {
    const p = byId.get(pid); if (!p) continue;
    for (const [k, m] of Object.entries(byP)) {
      if (!pfilter.has(k) || !PL[k]) continue;
      const t = Date.parse(m.postedAt || postedAt(p, k) || 0);
      if (t >= lo && t < hi) out.push({ p, k, m, t });
    }
  }
  return out;
}
function sum(list) { const s = { views: 0, likes: 0, comments: 0, shares: 0 }; for (const r of list) for (const f in s) s[f] += +r.m[f] || 0; return s; }
function delta(now, before) { if (!before) return now ? `<span class="up">new</span>` : ""; const d = Math.round((now - before) / before * 100); return d === 0 ? `<span>±0%</span>` : `<span class="${d > 0 ? "up" : "down"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}%</span>`; }

function barList(items, colorBy) {
  const max = Math.max(1, ...items.map(x => x.v));
  return items.length ? `<ul class="bars">${items.map(x => `<li><span class="bl">${x.label}</span><span class="track"><i class="${colorBy ? colorBy(x) : ""}" style="width:${Math.max(2, x.v / max * 100)}%"></i></span><b>${x.text ?? fmtN(x.v)}</b></li>`).join("")}</ul>` : `<p class="empty">Not enough data yet.</p>`;
}
function columns(vals, labels, cls = "") {
  const max = Math.max(1, ...vals), W = vals.length * 22;
  return `<svg viewBox="0 0 ${W} 130" class="cols ${cls}" role="img" aria-label="Chart">
    <line x1="0" y1="104" x2="${W}" y2="104" class="axis"/>
    ${vals.map((v, i) => { const h = Math.round(v / max * 86); return `<rect x="${i * 22 + 3}" y="${104 - h}" width="16" height="${h}" rx="2"><title>${labels[i]}: ${fmtN(v)}</title></rect>${v ? `<text x="${i * 22 + 11}" y="${98 - h}" class="v">${fmtN(v)}</text>` : ""}${labels[i] ? `<text x="${i * 22 + 11}" y="122" class="d">${labels[i]}</text>` : ""}`; }).join("")}</svg>`;
}

function renderAnalytics() {
  document.querySelectorAll("[data-range]").forEach(b => b.classList.toggle("on", +b.dataset.range === range));
  $("pfilter").innerHTML = KEYS.map(k => `<button class="chip c-${k} ${pfilter.has(k) ? "on" : ""}" data-pf="${k}" aria-pressed="${pfilter.has(k)}">${PL[k].code}</button>`).join("");
  const cur = rows(range), prev = rows(range * 2, range), S = sum(cur), P = sum(prev);
  const rate = S.views ? (S.likes + S.comments + S.shares) / S.views * 100 : 0, prate = P.views ? (P.likes + P.comments + P.shares) / P.views * 100 : 0;
  const app = stats.app;
  const tiles = [
    { label: "Views", v: fmtN(S.views), d: delta(S.views, P.views) },
    { label: "Likes", v: fmtN(S.likes), d: delta(S.likes, P.likes) },
    { label: "Comments", v: fmtN(S.comments), d: delta(S.comments, P.comments) },
    { label: "Shares", v: fmtN(S.shares), d: delta(S.shares, P.shares) },
    { label: "Engagement", v: rate.toFixed(1) + "%", d: prate ? delta(rate, prate) : "" },
    { label: "App visitors", v: app ? fmtN(app.visitors30d || 0) : "–", d: app ? "<span>30 days</span>" : `<button class="linky" data-go="controls">Set up</button>` }
  ];
  $("readouts").innerHTML = tiles.map(t => `<div class="readout"><small>${t.label}</small><b>${t.v}</b><em>${t.d}</em></div>`).join("");

  // by platform
  const byK = KEYS.filter(k => pfilter.has(k)).map(k => { const s = sum(cur.filter(r => r.k === k)); return { k, v: s.views, label: plate(k), text: `${fmtN(s.views)} <small>${fmtN(eng(s))} eng.</small>` }; });
  $("byPlatform").innerHTML = barList(byK, x => "b-" + x.k);

  // daily views by day posted
  const days = [...Array(Math.min(range, 30))].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (Math.min(range, 30) - 1) + i); return d; });
  const dv = days.map((d, i) => cur.filter(r => r.t >= d && (i === days.length - 1 || r.t < days[i + 1])).reduce((a, r) => a + (+r.m.views || 0), 0));
  const step = days.length > 14 ? 5 : days.length > 7 ? 2 : 1;
  $("viewTrend").innerHTML = columns(dv, days.map((d, i) => i % step === 0 ? d.toLocaleDateString([], days.length > 7 ? { month: "numeric", day: "numeric" } : { weekday: "short" }) : ""));
  $("trendNote").textContent = range > 30 ? "last 30 days, by day posted" : "by day posted";

  // top posts
  const agg = new Map();
  for (const r of cur) { const a = agg.get(r.p.id) || { p: r.p, ks: new Set(), views: 0, likes: 0, comments: 0, shares: 0 }; a.ks.add(r.k); for (const f of ["views", "likes", "comments", "shares"]) a[f] += +r.m[f] || 0; agg.set(r.p.id, a); }
  const top = [...agg.values()].sort((a, b) => b.views - a.views || eng(b) - eng(a)).slice(0, 10);
  $("topPosts").innerHTML = top.length ? top.map(a => `<tr><td class="t">${esc(a.p.title)}<small>${esc(a.p.cat || "")}${a.p.co && a.p.co !== "Industry" ? " · " + esc(a.p.co) : ""}</small></td><td>${[...a.ks].map(plate).join(" ")}</td>
    <td class="r">${fmtN(a.views)}</td><td class="r">${fmtN(a.likes)}</td><td class="r">${fmtN(a.comments)}</td><td class="r">${fmtN(a.shares)}</td><td class="r">${a.views ? (eng(a) / a.views * 100).toFixed(1) + "%" : "–"}</td></tr>`).join("")
    : `<tr><td colspan="7" class="empty">No posts in this period yet.</td></tr>`;

  // topics, companies
  const group = key => { const g = new Map(); for (const a of agg.values()) { const name = a.p[key]; if (!name || name === "Industry") continue; const x = g.get(name) || { n: 0, e: 0 }; x.n++; x.e += eng(a); g.set(name, x); }
    return [...g.entries()].map(([name, x]) => ({ label: esc(name), v: x.e / x.n, text: `${fmtN(x.e / x.n)} <small>${x.n} post${x.n > 1 ? "s" : ""}</small>` })).sort((a, b) => b.v - a.v).slice(0, 6); };
  $("byTopic").innerHTML = barList(group("cat"));
  $("byCompany").innerHTML = barList(group("co"));

  // best hour (in the channels' time zone)
  const hourOf = t => +new Intl.DateTimeFormat("en-US", { timeZone: settings().tz, hour: "numeric", hourCycle: "h23" }).format(new Date(t));
  const hv = [...Array(24)].map(() => ({ s: 0, n: 0 }));
  for (const r of cur) { const h = hourOf(r.t); hv[h].s += +r.m.views || 0; hv[h].n++; }
  const hrs = [...Array(18)].map((_, i) => i + 6);
  $("byHour").innerHTML = columns(hrs.map(h => hv[h].n ? hv[h].s / hv[h].n : 0), hrs.map(h => h % 3 === 0 ? (h % 12 || 12) + (h < 12 ? "a" : "p") : ""), "hours");

  // comments
  const cm = (stats.comments || []).filter(c => pfilter.has(c.platform)).slice(0, 12);
  $("comments").innerHTML = cm.length ? cm.map(c => `<div class="cmt">${plate(c.platform)}<div><p><b>${esc(c.author || "Someone")}</b> <small>${esc(ago(c.at))}</small></p><p>${esc(c.text)}</p><small>on ${esc(c.title || "")}</small></div>${httpsUrl(c.url) ? `<a class="btn ghost small" href="${esc(httpsUrl(c.url))}" target="_blank" rel="noopener">Reply</a>` : ""}</div>`).join("")
    : `<p class="empty">No comments yet. Facebook, Instagram and YouTube comments appear here automatically.</p>`;

  // reader app
  if (app) {
    $("appNote").textContent = `last 30 days · updated ${ago(app.updated)}`;
    $("appStats").innerHTML = `<h4 class="mini">Most-read stories</h4>${barList((app.stories || []).slice(0, 6).map(x => ({ label: esc((news.items.find(n => n.id === x.id)?.title || x.title || x.id).slice(0, 60)), v: x.views })))}
      <h4 class="mini">Video plays</h4>${barList((app.videos || []).slice(0, 4).map(x => ({ label: esc((news.items.find(n => n.id === x.id)?.title || x.title || x.id).slice(0, 60)), v: x.plays })))}
      <h4 class="mini">Countries</h4><div class="tags">${(app.countries || []).slice(0, 8).map(c => `<span>${esc(c.name)} <b>${fmtN(c.count)}</b></span>`).join("")}</div>`;
  } else {
    $("appNote").textContent = "";
    $("appStats").innerHTML = `<p class="empty">Count story views and video plays in your app, free and without cookies.<br><button class="btn ghost small" data-go="controls">Set up app analytics</button></p>`;
  }
}

document.addEventListener("click", e => {
  const r = e.target.closest("[data-range]"); if (r) { range = +r.dataset.range; return renderAnalytics(); }
  const f = e.target.closest("[data-pf]"); if (f) { const k = f.dataset.pf; if (pfilter.has(k) && pfilter.size > 1) pfilter.delete(k); else pfilter.add(k); return renderAnalytics(); }
  if (e.target.id === "useBest") {
    const hourOf = t => +new Intl.DateTimeFormat("en-US", { timeZone: settings().tz, hour: "numeric", hourCycle: "h23" }).format(new Date(t));
    const changed = [];
    for (const k of KEYS) {
      const list = rows(90).filter(r => r.k === k); if (list.length < 4) continue;
      const hv = new Map(); for (const r of list) { const h = hourOf(r.t), x = hv.get(h) || { s: 0, n: 0 }; x.s += +r.m.views || 0; x.n++; hv.set(h, x); }
      const best = [...hv.entries()].sort((a, b) => b[1].s / b[1].n - a[1].s / a[1].n).slice(0, 2).map(([h]) => String(h).padStart(2, "0") + ":00").sort();
      settings().channels[k].times = best; changed.push(PL[k].name);
    }
    if (!changed.length) return toast("Not enough posts yet. Try again after a few weeks of posting.");
    markDirty("social"); toast(`Best times set for ${changed.join(", ")}. Press Publish to keep them.`);
  }
});
