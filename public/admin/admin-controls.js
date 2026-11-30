"use strict";
/* Robots & app: run the robots, videos per run, breaking news, the reader banner, editions and news
   sources, app analytics and the Control room's own address. Shares globals with admin.js. */

const REGION_NAMES = { na: "North America", in: "India", asia: "Asia" };

async function renderLinkedIn() {
  const st = $("liState"), btn = $("liBtn"); if (!st) return;
  try {
    const r = await fetch("/admin/__linkedin/status", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error("preview");
    const j = await r.json();
    if (j.connected) { st.innerHTML = `✅ Connected as <b>${esc(j.name || "LinkedIn")}</b>. Approved LinkedIn posts go out automatically. ${j.daysLeft <= 7 ? `<b>Renew within ${j.daysLeft} days.</b>` : `Renew in ${j.daysLeft} days.`}`; btn.textContent = j.daysLeft <= 7 ? "Renew LinkedIn now" : "Manage LinkedIn"; }
    else if (j.daysLeft !== null && j.daysLeft < 0) { st.innerHTML = "⚠️ The LinkedIn key expired. LinkedIn posts wait until you renew."; btn.textContent = "Renew LinkedIn"; }
    else { st.innerHTML = j.app ? "App details saved. One tap left: connect your account." : "Not connected. Approved LinkedIn posts wait for you to post them by hand."; btn.textContent = "Connect LinkedIn"; }
  } catch { st.textContent = "Available on techzineer.com/admin after you sign in."; }
}

function renderControls() {
  renderLinkedIn();
  const r = config.robot || (config.robot = { videosPerRun: 4, vertical: true });
  $("vpr").value = r.videosPerRun ?? 4; $("vprVal").textContent = r.videosPerRun ?? 4;
  $("vertToggle").setAttribute("aria-checked", String(r.vertical !== false));
  $("reviewToggle").setAttribute("aria-checked", String(r.review !== false));

  // breaking news
  const b = config.breaking || {}, live = b.id && (!b.until || Date.parse(b.until) > Date.now()), story = news.items.find(n => n.id === b.id);
  $("breaking").innerHTML = (live && story ? `<div class="pin"><span class="brk">Breaking</span><b>${esc(story.title)}</b><small>until ${esc(fmtWhen(b.until))}</small><button class="btn ghost small" data-unpin>Unpin</button></div>` : "") + `
    <div class="inline">
      <select id="brkStory" aria-label="Story to pin">${news.items.slice(0, 30).map(n => `<option value="${esc(n.id)}" ${n.id === b.id ? "selected" : ""}>${esc(n.title.slice(0, 80))}</option>`).join("")}</select>
      <select id="brkFor" aria-label="How long"><option value="6">6 hours</option><option value="12">12 hours</option><option value="24" selected>24 hours</option><option value="48">2 days</option></select>
      <button class="btn primary" data-pinsel>${live ? "Change" : "Pin"}</button>
    </div>`;

  // banner
  const bn = config.banner || (config.banner = { on: false, text: "", link: "", kind: "info" });
  $("bannerCfg").innerHTML = `
    <div class="line2"><div><b>Show a message</b><small>Readers can close it</small></div><button class="toggle" role="switch" aria-checked="${!!bn.on}" data-bannertoggle aria-label="Show message"><i></i></button></div>
    <label>Message<input id="bnText" maxlength="160" value="${esc(bn.text)}" placeholder="e.g. Automation Fair coverage all week"></label>
    <label>Link (optional)<input id="bnLink" type="url" value="${esc(bn.link)}" placeholder="https://…"></label>
    <div class="seg" role="group" aria-label="Style"><button data-bnkind="info" class="${bn.kind !== "alert" ? "on" : ""}">Info</button><button data-bnkind="alert" class="${bn.kind === "alert" ? "on" : ""}">Alert</button></div>
    <div class="bpreview ${bn.kind === "alert" ? "alert" : ""} ${bn.on ? "" : "off"}"><span>${esc(bn.text || "Your message appears here")}</span>${bn.link ? "<a>Open</a>" : ""}<i>✕</i></div>`;

  // editions + sources
  const regions = feeds.regions || {};
  $("editions").innerHTML = Object.entries(regions).map(([id, rg]) => `
    <article class="edition ${rg.enabled ? "live" : ""}">
      <header><i class="lamp ${rg.enabled ? "on" : ""}"></i><h3>${esc(rg.name || REGION_NAMES[id] || id)}</h3>
        <small>${(rg.publisher || []).length} sites · ${(rg.google || []).length} search topics</small>
        <button class="toggle" role="switch" aria-checked="${!!rg.enabled}" data-edtoggle="${esc(id)}" aria-label="${esc(rg.name || id)} edition"><i></i></button></header>
      <details><summary>News sources</summary>
        <h4>Publisher sites <small>RSS feed address</small></h4>
        <ul class="srcs">${(rg.publisher || []).map((f, i) => `<li><b>${esc(f.name)}</b><small>${esc(f.url)}</small><button class="x" data-unpub="${esc(id)}|${i}" aria-label="Remove ${esc(f.name)}">✕</button></li>`).join("") || `<li class="none">None yet</li>`}</ul>
        <form class="inline" data-addpub="${esc(id)}"><input placeholder="Name" required maxlength="40" aria-label="Site name"><input type="url" placeholder="https://site.com/feed/" required aria-label="Feed address"><button class="btn ghost">Add</button></form>
        <h4>Google News search topics</h4>
        <div class="tags">${(rg.google || []).map((q, i) => `<span>${esc(q)}<button class="x" data-unq="${esc(id)}|${i}" aria-label="Remove ${esc(q)}">✕</button></span>`).join("")}</div>
        <form class="inline" data-addq="${esc(id)}"><input placeholder="e.g. soft starter Canada" required maxlength="80" aria-label="Search topic"><button class="btn ghost">Add</button></form>
      </details>
    </article>`).join("") || `<p class="empty">News sources load once you connect.</p>`;

  $("gcCode").value = config.goatcounter || "";
  $("addrNote").innerHTML = conn?.site
    ? `This Control room has its own address and reads the app from <b>${esc(conn.site)}</b>.`
    : `It's at <b>techzineer.com/admin</b>. On your phone, open it in Safari and tap Share, then <b>Add to Home Screen</b> for a one-tap icon.`;
}

document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "vpr") { config.robot.videosPerRun = +t.value; $("vprVal").textContent = t.value; markDirty("config"); }
  if (t.id === "bnText" || t.id === "bnLink") {
    config.banner.text = $("bnText").value.slice(0, 160); config.banner.link = httpsUrl($("bnLink").value.trim()) ? $("bnLink").value.trim() : "";
    const pv = document.querySelector(".bpreview span"); if (pv) pv.textContent = config.banner.text || "Your message appears here";
    markDirty("config");
  }
});
document.addEventListener("click", async e => {
  const t = e.target, at = s => t.closest(s); let el;
  if (t.closest("#reviewToggle")) { config.robot.review = config.robot.review === false; markDirty("config"); renderNavCounts(); return renderControls(); }
  if (t.closest("#vertToggle")) { config.robot.vertical = config.robot.vertical === false; markDirty("config"); return renderControls(); }
  if (at("[data-bannertoggle]")) { config.banner.on = !config.banner.on; markDirty("config"); return renderControls(); }
  if ((el = at("[data-bnkind]"))) { config.banner.kind = el.dataset.bnkind; markDirty("config"); return renderControls(); }
  if (at("[data-pinsel]")) { config.breaking = { id: $("brkStory").value, until: new Date(Date.now() + +$("brkFor").value * 3600e3).toISOString() }; markDirty("config"); renderControls(); return toast("Pinned. Press Publish to show it in the app."); }
  if (at("[data-unpin]")) { config.breaking = { id: "", until: "" }; markDirty("config"); return renderControls(); }
  if ((el = at("[data-edtoggle]"))) { const rg = feeds.regions[el.dataset.edtoggle]; rg.enabled = !rg.enabled; markDirty("feeds"); renderControls(); return toast(`${rg.name} edition ${rg.enabled ? "on" : "off"} from the next news run`); }
  if ((el = at("[data-unpub]"))) { const [id, i] = el.dataset.unpub.split("|"); feeds.regions[id].publisher.splice(+i, 1); markDirty("feeds"); return renderControls(); }
  if ((el = at("[data-unq]"))) { const [id, i] = el.dataset.unq.split("|"); feeds.regions[id].google.splice(+i, 1); markDirty("feeds"); return renderControls(); }
  if ((el = at("[data-run]"))) {
    if (!conn) return toast("Connect your GitHub project first (tap Demo mode)");
    if (dirty.size) return toast("Publish your changes first, then run the robot");
    const kind = el.dataset.run; el.classList.add("running");
    try {
      if (kind === "news") await dispatch("update-news.yml", { publish_only: "false" });
      if (kind === "post") await dispatch("social-post.yml");
      if (kind === "publish") await dispatch("update-news.yml", { publish_only: "true" });
      toast({ news: "News robot started: new stories in 10–20 minutes", post: "Posting robot started", publish: "Republishing: live in 2–3 minutes" }[kind]);
    } catch (err) { toast(err.message); }
    setTimeout(() => el.classList.remove("running"), 4000);
  }
});
document.addEventListener("submit", e => {
  const f = e.target;
  if (f.dataset.addpub) {
    e.preventDefault(); const [name, url] = [...f.querySelectorAll("input")].map(i => i.value.trim());
    if (!httpsUrl(url)) return toast("The feed address must start with https://");
    (feeds.regions[f.dataset.addpub].publisher ||= []).push({ name: name.slice(0, 40), url: httpsUrl(url) }); markDirty("feeds"); return renderControls();
  }
  if (f.dataset.addq) {
    e.preventDefault(); const q = f.querySelector("input").value.trim().slice(0, 80); if (!q) return;
    const rg = feeds.regions[f.dataset.addq]; rg.google = [...new Set([...(rg.google || []), q])]; markDirty("feeds"); return renderControls();
  }
  if (f.id === "gcForm") {
    e.preventDefault(); const v = $("gcCode").value.trim().toLowerCase();
    if (v && !/^[a-z0-9-]{2,40}$/.test(v)) return toast("Use the code only, e.g. techzineer");
    config.goatcounter = v; markDirty("config"); toast(v ? "Saved. Add the GOATCOUNTER_TOKEN secret so numbers reach Analytics." : "App analytics off");
  }
});
