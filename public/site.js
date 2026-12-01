"use strict";
/* techzineer.com: topic and edition filters, inline video reels, copy link. No tracking beyond the
   cookie-free view counter (when it is set up in the Control room). */
(() => {
  const grid = document.querySelector(".latest:not(.more) .grid");
  if (grid) grid.querySelectorAll(".card").forEach((c, i) => c.dataset.i = i);
  const state = { cat: "", region: "", ltopic: "" };
  const TAGS = { "": "All", CA: "🇨🇦 CA", US: "🇺🇸 US", MX: "🇲🇽 MX", IN: "🇮🇳 IN", ASIA: "🌏 Asia" };
  const REGION_OF = { CA: "na", US: "na", MX: "na", IN: "in", ASIA: "asia", "": "" };
  state.country = "";
  try { const c = localStorage.getItem("tz_site_country"); if (c !== null && c in TAGS) state.country = c; } catch (e) {}
  state.region = REGION_OF[state.country];
  function apply() {
    const tag = document.getElementById("globeTag"); if (tag) tag.textContent = TAGS[state.country] || "All";
    document.querySelectorAll("[data-loc]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.loc === state.country)));
    if (grid && state.country) {                    // your country's stories first, then the rest (original order kept)
      const cards = [...grid.querySelectorAll(".card")];
      cards.sort((a, b) => (b.dataset.country === state.country) - (a.dataset.country === state.country) || a.dataset.i - b.dataset.i).forEach(c => grid.appendChild(c));
    } else if (grid) [...grid.querySelectorAll(".card")].sort((a, b) => a.dataset.i - b.dataset.i).forEach(c => grid.appendChild(c));
    document.querySelectorAll(".reel[data-region], .top li[data-region]").forEach(el => { el.hidden = !!state.region && el.dataset.region !== state.region && el.dataset.region !== "global"; });
    document.querySelectorAll(".lwrap").forEach(w => { w.hidden = !!state.ltopic && w.dataset.ltopic !== state.ltopic; });   // Learn page topics
    document.querySelectorAll("[data-f]").forEach(b => { const on = state[b.dataset.f] === b.dataset.v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    if (!grid) return;
    let shown = 0;
    grid.querySelectorAll(".card").forEach(c => {
      const ok = (!state.cat || c.dataset.cat === state.cat) && (!state.region || c.dataset.region === state.region || c.dataset.region === "global");
      c.hidden = !ok; if (ok) shown++;
    });
    const none = document.querySelector(".latest .none"); if (none) none.hidden = shown > 0;
    document.querySelectorAll("[data-f]").forEach(b => { const on = state[b.dataset.f] === b.dataset.v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  }
  document.addEventListener("keydown", e => { const m = document.getElementById("gmenu"); if (e.key === "Escape" && m && !m.hidden) { m.hidden = true; document.getElementById("globeBtn").focus(); } });
  document.addEventListener("click", e => {
    const menu = document.getElementById("gmenu"), gb = e.target.closest("#globeBtn");
    if (gb) { menu.hidden = !menu.hidden; gb.setAttribute("aria-expanded", String(!menu.hidden)); return; }
    const pick = e.target.closest("[data-loc]");
    if (pick) { state.country = pick.dataset.loc; state.region = REGION_OF[state.country] || ""; try { localStorage.setItem("tz_site_country", state.country); } catch (err) {} menu.hidden = true; apply(); return; }
    if (menu && !menu.hidden && !e.target.closest("#gmenu")) menu.hidden = true;
    const f = e.target.closest("[data-f]");
    if (f) { state[f.dataset.f] = f.dataset.v; apply(); return; }
    const r = e.target.closest(".rplay");
    if (r && /^videos\/[a-z0-9-]+\.mp4$/.test(r.dataset.src)) {
      document.querySelectorAll(".reel video").forEach(v => v.pause());
      const v = document.createElement("video");
      v.src = r.dataset.src; v.controls = true; v.playsInline = true; v.autoplay = true;
      if (/^videos\/[a-z0-9-]+\.jpg$/.test(r.dataset.poster)) v.poster = r.dataset.poster;
      r.replaceWith(v); v.play().catch(() => {});
      return;
    }
    const c = e.target.closest("[data-copy]");
    if (c) { navigator.clipboard.writeText(c.dataset.copy).then(() => { c.textContent = "Link copied"; setTimeout(() => c.textContent = "Copy link", 1800); }, () => {}); }
  });
  // header: today's date, the page you're on, the phone menu, topics
  try { document.getElementById("hdate").textContent = new Date().toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" }); } catch (e) {}
  { const p = location.pathname, key = /\/learn\//.test(p) ? "learn" : /\/events\//.test(p) ? "events" : /\/about\//.test(p) ? "about" : /^\/(index\.html)?$/.test(p) ? (location.hash === "#watch" ? "watch" : "latest") : "";
    document.querySelectorAll(".menu [data-nav], .mmenu [data-nav]").forEach(a => { if (a.dataset.nav === key) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }); }
  document.addEventListener("click", e => {
    const bb = e.target.closest("#burgerBtn"), mm = document.getElementById("mmenu");
    if (bb && mm) { mm.hidden = !mm.hidden; bb.setAttribute("aria-expanded", String(!mm.hidden)); return; }
    const tp = e.target.closest(".tstrip [data-topic]");
    if (tp && document.querySelector("[data-cat]")) {          // on the home page: filter in place instead of reloading
      e.preventDefault(); state.cat = tp.dataset.topic; apply();
      document.getElementById("latest")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  const onHome = !!document.querySelector("[data-cat]");   // topics filter the news, so only highlight one on the home page
  const markTopics = () => document.querySelectorAll(".tstrip [data-topic]").forEach(a => a.classList.toggle("on", onHome && a.dataset.topic === (state.cat || "")));
  try { const t = new URLSearchParams(location.search).get("topic"); if (t && /^[a-z0-9-]{1,40}$/.test(t)) state.cat = t; } catch (e) {}
  apply(); markTopics();
  document.addEventListener("click", () => setTimeout(markTopics, 0));

  // cookie-free view counting, only if set up in the Control room
  fetch((document.querySelector('link[rel="stylesheet"]').getAttribute("href") || "").replace("site.css", "config.json"), { cache: "no-cache" })
    .then(r => r.ok ? r.json() : {}).then(cfg => {
      const code = cfg.goatcounter;
      if (!code || !/^[a-z0-9-]{2,40}$/.test(code) || navigator.doNotTrack === "1") return;
      const q = new URLSearchParams({ p: location.pathname, t: document.title, rnd: Math.random().toString(36).slice(2) });
      const img = new Image(); img.referrerPolicy = "no-referrer"; img.src = `https://${code}.goatcounter.com/count?${q}`;
    }).catch(() => {});
})();
