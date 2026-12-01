"use strict";
/* Ads: a main on/off switch, ads for three placements (full card between stories, banner below the card, a "Sponsored by"
   line inside a story card), each with its own on/off, start and end date and time, regions, and either a ready-made design
   image or an automatically designed card. Saves public/ads.json and images in public/ads/. Nothing shows in the app until
   the main switch is on. */
let adsCfg = { enabled: false, cardEvery: 7, lineEvery: 4, ads: [] }, adsSha = null;
const adsPendingImgs = {};            // "ads/<file>" -> data URL, uploaded when you press Save
let adEdit = null;                    // the ad being edited (a copy), or null for the list
const AD_PLACES = {
  card: { name: "Full card", where: "A whole card between stories", design: "1080 × 1500 px (tall)", pic: "1200 × 750 px" },
  banner: { name: "Below the card", where: "A strip above the bottom menu, on every screen", design: "1200 × 200 px (wide strip)", pic: "" },
  line: { name: "Sponsored line", where: "One line inside some story cards", design: "", pic: "" }
};
const AD_REGIONS = { na: "North America", in: "India", asia: "Asia" };

async function loadAds() {
  try {
    if (conn) { const f = await readFile("public/ads.json", { enabled: false, ads: [] }); adsCfg = f.json; adsSha = f.sha; }
    else adsCfg = await getJSON(`${APP()}/ads.json`, { enabled: false, ads: [] });
  } catch (e) { adsCfg = { enabled: false, ads: [] }; }
  adsCfg = { enabled: false, cardEvery: 7, lineEvery: 4, ...adsCfg }; adsCfg.ads = adsCfg.ads || [];
}
const adImgSrc = p => adsPendingImgs[p] || (p ? `${APP()}/${p}` : "");
const adId = () => "ad-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const adToLocal = iso => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d)) return ""; const z = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const adFromLocal = v => v ? new Date(v).toISOString() : "";
const adWhen = iso => iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
function adState(a) {
  const now = Date.now();
  if (a.draft) return ["Draft", "amber"];
  if (!a.on) return ["Off", ""];
  if (a.end && now >= Date.parse(a.end)) return ["Ended", ""];
  if (a.start && now < Date.parse(a.start)) return ["Scheduled", "amber"];
  if (!adsCfg.enabled) return ["Ready (ads switched off)", "amber"];
  return ["Showing", "on"];
}
function adReady(a) {
  if (!httpsUrl(a.link || "")) return "Add the advertiser's link (https://…)";
  if (a.design === "image" && a.placement !== "line" && !a.image) return "Upload the design image";
  if (a.design !== "image" && !a.advertiser) return "Add the advertiser's name";
  if (a.placement === "card" && a.design !== "image" && !a.headline) return "Add a headline";
  if (a.end && a.start && Date.parse(a.end) <= Date.parse(a.start)) return "The end must be after the start";
  return "";
}

/* ---------- preview (same look as the app) ---------- */
function adLogoHtml(a) { return a.logo ? `<img class="adlogo" src="${esc(adImgSrc(a.logo))}" alt="">` : `<i class="adlogo">${esc((a.advertiser || "A").trim().charAt(0).toUpperCase())}</i>`; }
function adPreview(a) {
  const c = /^#[0-9a-f]{6}$/i.test(a.color || "") ? a.color : "#0d3b66";
  const story = (extra = "") => `<div class="pv-story"><div class="pv-vid"></div><div class="pv-l w60"></div><div class="pv-l"></div><div class="pv-l"></div><div class="pv-l w80"></div>${extra}<div class="pv-foot"><span>News source</span><b>Full story</b></div></div>`;
  let inner;
  if (a.placement === "card") {
    inner = a.design === "image"
      ? `<div class="pv-card pv-imgonly">${a.image ? `<img src="${esc(adImgSrc(a.image))}" alt="">` : `<p>Upload your design (${AD_PLACES.card.design})</p>`}<span class="adtag">Sponsored</span></div>`
      : `<div class="pv-card"><div class="adpic">${a.image ? `<img src="${esc(adImgSrc(a.image))}" alt="">` : `<div class="adbig">${adLogoHtml(a)}</div>`}<span class="adtag">Sponsored</span></div>
         <div class="adb"><div class="adv">${adLogoHtml(a)}${esc(a.advertiser || "Advertiser name")}</div><h4>${esc(a.headline || "Your headline goes here")}</h4><p>${esc(a.text || "A short message about the product or offer.")}</p></div>
         <div class="adfoot"><small>Ad · Swipe up</small><span class="cta">${esc(a.button || "Learn more")}</span></div></div>`;
  } else if (a.placement === "banner") {
    inner = story() + (a.design === "image"
      ? `<div class="pv-banner pv-bimg">${a.image ? `<img src="${esc(adImgSrc(a.image))}" alt="">` : `<p>Upload ${AD_PLACES.banner.design}</p>`}<em>Ad</em></div>`
      : `<div class="pv-banner"><em>Ad</em>${adLogoHtml(a)}<div><b>${esc(a.advertiser || "Advertiser name")}</b><span>${esc(a.headline || "Short message")}</span></div><span class="bcta">${esc(a.button || "Learn more")}</span></div>`);
  } else {
    inner = story(`<div class="spons">${adLogoHtml(a)}<span>Sponsored by <b>${esc(a.advertiser || "Advertiser name")}</b></span><span class="svisit">${esc(a.button || "Visit")}</span></div>`);
  }
  return `<div class="adphone" style="--adc:${c}">${inner}</div>`;
}

/* ---------- list ---------- */
let adsLoadedAt = 0;
function renderAds() {
  const v = $("view-ads"); if (!v) return;
  if (adEdit) return renderAdEditor();
  if (conn && !dirty.has("ads") && Date.now() - adsLoadedAt > 20000) {   // pick up drafts the robot wrote since the page opened
    adsLoadedAt = Date.now(); loadAds().then(() => { if (view === "ads" && !adEdit) renderAds(); });
  }
  const on = !!adsCfg.enabled, groups = Object.keys(AD_PLACES);
  v.innerHTML = `<p class="help">Ads for the app. <b>Nothing shows anywhere until the main switch is on</b>, and each ad also has its own switch, start and end time.</p>
    <div class="panel pad adsmain">
      <div class="line2"><div><b>Show ads in the app</b><small>${on ? "On: ads that are switched on and in their dates are showing." : "Off: no ads anywhere, even ones that are switched on."}</small></div>
        <button class="toggle" role="switch" aria-checked="${on}" data-adsmaster aria-label="Show ads in the app"><i></i></button></div>
      <div class="adsfreq">
        <label>Full card ad after every<select data-adsset="cardEvery">${[4, 5, 6, 7, 8, 10, 12].map(n => `<option ${+adsCfg.cardEvery === n ? "selected" : ""}>${n}</option>`).join("")}</select>stories</label>
        <label>Sponsored line on every<select data-adsset="lineEvery">${[2, 3, 4, 5, 6, 8].map(n => `<option ${+adsCfg.lineEvery === n ? "selected" : ""}>${n}</option>`).join("")}</select>th story</label>
      </div>
    </div>
    <div class="adsnew"><button class="btn primary" data-adnew>+ New ad</button></div>
    ${groups.map(g => { const list = adsCfg.ads.filter(a => a.placement === g);
      return `<h2 class="sec">${AD_PLACES[g].name} <small>${AD_PLACES[g].where}</small></h2>${list.length ? list.map(adRow).join("") : `<p class="empty panel">No ${AD_PLACES[g].name.toLowerCase()} ads yet.</p>`}`; }).join("")}`;
}
function adRow(a) {
  const [st, lamp] = adState(a), warn = adReady(a);
  return `<article class="panel adrow">
    <div class="adthumb">${adPreview(a)}</div>
    <div class="adinfo"><h3>${esc(a.name || a.advertiser || "Untitled ad")}</h3>
      <p class="meta"><span><i class="lamp ${lamp}"></i>${esc(st)}</span><span>${a.start ? "From " + esc(adWhen(a.start)) : "From now"}</span><span>${a.end ? "Until " + esc(adWhen(a.end)) : "No end date"}</span>
      <span>${a.regions?.length ? esc(a.regions.map(r => AD_REGIONS[r]).join(", ")) : "All regions"}</span><span>${a.design === "image" ? "Your design" : "Designed for you"}</span></p>
      ${warn ? `<p class="adwarn">${esc(warn)}</p>` : ""}</div>
    <div class="adacts"><button class="toggle" role="switch" aria-checked="${!!a.on}" data-adon="${esc(a.id)}" aria-label="Ad on"><i></i></button>
      <button class="btn ghost" data-adedit="${esc(a.id)}">Edit</button><button class="btn ghost" data-adcopy="${esc(a.id)}">Copy</button><button class="btn ghost" data-addel="${esc(a.id)}">Delete</button></div>
  </article>`;
}

/* ---------- editor ---------- */
function renderAdEditor() {
  const a = adEdit, P = AD_PLACES[a.placement];
  $("view-ads").innerHTML = `<button class="btn ghost adback" data-adback>← All ads</button>
  <div class="adedit">
    <form class="panel pad adform" id="adForm" autocomplete="off">
      <label>Name for you <small>only you see this</small><input name="name" maxlength="60" value="${esc(a.name || "")}" placeholder="e.g. Northline spring promo"></label>
      <fieldset class="adplace"><legend>Where it shows</legend>
        ${Object.entries(AD_PLACES).map(([k, p]) => `<label class="${a.placement === k ? "on" : ""}"><input type="radio" name="placement" value="${k}" ${a.placement === k ? "checked" : ""}><b>${p.name}</b><small>${p.where}</small></label>`).join("")}
      </fieldset>
      ${a.placement !== "line" ? `<fieldset class="adplace two"><legend>Design</legend>
        <label class="${a.design !== "image" ? "on" : ""}"><input type="radio" name="design" value="auto" ${a.design !== "image" ? "checked" : ""}><b>Design it for me</b><small>Fill in the details below</small></label>
        <label class="${a.design === "image" ? "on" : ""}"><input type="radio" name="design" value="image" ${a.design === "image" ? "checked" : ""}><b>Upload my design</b><small>${esc(P.design)}</small></label>
      </fieldset>` : ""}
      ${a.design === "image" && a.placement !== "line"
        ? `<label>Design image <small>${esc(P.design)}, JPG or PNG</small><input type="file" accept="image/jpeg,image/png,image/webp" data-adimg="image"></label>
           <label>Advertiser name <small>for screen readers and your list</small><input name="advertiser" maxlength="40" value="${esc(a.advertiser || "")}"></label>`
        : `<label>Advertiser name<input name="advertiser" maxlength="40" value="${esc(a.advertiser || "")}" placeholder="Company name"></label>
           ${a.placement !== "line" ? `<label>${a.placement === "card" ? "Headline" : "Short message"} <small>${a.placement === "card" ? "up to 70 characters" : "up to 45 characters"}</small><input name="headline" maxlength="${a.placement === "card" ? 70 : 45}" value="${esc(a.headline || "")}"></label>` : ""}
           ${a.placement === "card" ? `<label>Message <small>up to 160 characters</small><textarea name="text" maxlength="160" rows="3">${esc(a.text || "")}</textarea></label>` : ""}
           <div class="adgrid">
             <label>Brand colour<input type="color" name="color" value="${esc(/^#[0-9a-f]{6}$/i.test(a.color || "") ? a.color : "#0d3b66")}"></label>
             <label>Logo <small>square, optional</small><input type="file" accept="image/png,image/jpeg,image/webp" data-adimg="logo"></label>
             ${a.placement === "card" ? `<label>Picture <small>${esc(P.pic)}, optional</small><input type="file" accept="image/jpeg,image/png,image/webp" data-adimg="image"></label>` : ""}
           </div>
           ${a.logo || (a.image && a.placement === "card") ? `<p class="adclear">${a.logo ? `<button type="button" class="btn ghost" data-adclear="logo">Remove logo</button>` : ""}${a.image && a.placement === "card" ? `<button type="button" class="btn ghost" data-adclear="image">Remove picture</button>` : ""}</p>` : ""}
           <details class="adwrite"><summary>✨ Write it for me</summary>
             <p class="help">The robot reads the advertiser's website and drafts the name, ${a.placement === "line" ? "and button" : "headline, message and button"} for you. It takes about 2 minutes, then the draft appears here for you to check.</p>
             <label>Advertiser's website<input type="url" name="wurl" placeholder="https://…" value="${esc(a.link || "")}"></label>
             <label>What to promote <small>optional</small><input name="wnotes" maxlength="200" placeholder="e.g. their new compact VFDs, spring discount"></label>
             <button type="button" class="btn" data-adwrite>Write the ad</button>
           </details>`}
      <div class="adgrid">
        <label>Button text<input name="button" maxlength="18" value="${esc(a.button || "")}" placeholder="${a.placement === "line" ? "Visit" : "Learn more"}"></label>
        <label>Advertiser's link <small>where the ad goes</small><input type="url" name="link" value="${esc(a.link || "")}" placeholder="https://…"></label>
      </div>
      <div class="adgrid">
        <label>Starts <small>empty = right away</small><input type="datetime-local" name="start" value="${esc(adToLocal(a.start))}"></label>
        <label>Ends <small>empty = no end</small><input type="datetime-local" name="end" value="${esc(adToLocal(a.end))}"></label>
      </div>
      <fieldset class="adregions"><legend>Show to readers in</legend>
        ${Object.entries(AD_REGIONS).map(([k, n]) => `<label><input type="checkbox" name="regions" value="${k}" ${!a.regions?.length || a.regions.includes(k) ? "checked" : ""}>${n}</label>`).join("")}
      </fieldset>
      <div class="line2"><div><b>This ad is on</b><small>It still waits for its start time and the main Ads switch</small></div>
        <button type="button" class="toggle" role="switch" aria-checked="${!!a.on}" data-adeditor-on aria-label="This ad is on"><i></i></button></div>
      <p class="adwarn" id="adWarn"></p>
      <div class="row"><button type="button" class="btn ghost" data-adback>Cancel</button><button type="submit" class="btn primary">Keep this ad</button></div>
    </form>
    <div class="adprevwrap"><p class="help">Preview on a phone</p><div id="adPrev">${adPreview(a)}</div></div>
  </div>`;
  adEditorRefresh();
}
function adEditorRefresh() {
  if (!adEdit) return;
  const pv = $("adPrev"); if (pv) pv.innerHTML = adPreview(adEdit);
  const w = $("adWarn"); if (w) w.textContent = adReady(adEdit) ? "Before it can show: " + adReady(adEdit) : "";
}
function adReadForm() {
  const f = $("adForm"); if (!f || !adEdit) return;
  const g = n => f.elements[n]; const val = n => g(n) ? g(n).value.trim() : undefined;
  for (const k of ["name", "advertiser", "headline", "text", "button", "link", "color"]) { const v = val(k); if (v !== undefined) adEdit[k] = v; }
  adEdit.start = adFromLocal(g("start").value); adEdit.end = adFromLocal(g("end").value);
  const regs = [...f.querySelectorAll('input[name="regions"]:checked')].map(x => x.value);
  adEdit.regions = regs.length === Object.keys(AD_REGIONS).length ? [] : regs;
}
async function adFileToDataUrl(file, kind, placement) {
  const max = kind === "logo" ? [256, 256] : kind === "image" && adEdit.design === "image" ? (placement === "banner" ? [1200, 200] : [1080, 1500]) : [1200, 750];
  const img = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = r.result; }; r.onerror = rej; r.readAsDataURL(file); });
  const sc = Math.min(1, max[0] / img.width, max[1] / img.height), w = Math.round(img.width * sc), h = Math.round(img.height * sc);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const x = cv.getContext("2d");
  if (kind !== "logo") { x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); }
  x.drawImage(img, 0, 0, w, h);
  return kind === "logo" ? cv.toDataURL("image/png") : cv.toDataURL("image/jpeg", 0.86);
}

/* ---------- save (called by the Control room's Save button) ---------- */
async function saveAds() {
  for (const [path, dataUrl] of Object.entries(adsPendingImgs)) {
    const content = dataUrl.split(",")[1];
    let sha; try { sha = (await gh(`/contents/public/${path}?ref=${encodeURIComponent(conn.branch)}`)).sha; } catch (e) { if (e.status !== 404) throw e; }
    await gh(`/contents/public/${path}`, { method: "PUT", body: JSON.stringify({ message: `Admin: ad image ${path}`, content, branch: conn.branch, ...(sha ? { sha } : {}) }) });
    delete adsPendingImgs[path];
  }
  const cur = await readFile("public/ads.json", { enabled: false, ads: [] });
  for (const a of adsCfg.ads) {                     // a robot draft arrived for an ad you kept before it was written: fill in the empty fields
    const r = (cur.json.ads || []).find(x => x.id === a.id && x.writtenAt && (!a.writtenAt || x.writtenAt > a.writtenAt));
    if (r) { for (const k of ["advertiser", "headline", "text", "button", "color"]) if (!a[k] && r[k]) a[k] = r[k]; a.writtenAt = r.writtenAt; }
  }
  const mine = new Set(adsCfg.ads.map(a => a.id)), robotNew = (cur.json.ads || []).filter(a => !mine.has(a.id) && a.draft && !adsDeleted.has(a.id));
  const out = { ...adsCfg, ads: [...adsCfg.ads, ...robotNew], updatedAt: new Date().toISOString() };
  await writeFile("public/ads.json", out, cur.sha, "Admin: ads");
  adsCfg = out; adsDeleted.clear();
}
const adsDeleted = new Set();

/* ---------- events ---------- */
document.addEventListener("click", async e => {
  const t = e.target, at = s => t.closest(s); let el;
  if (!at("#view-ads")) return;
  if (at("[data-adsmaster]")) {
    if (!adsCfg.enabled && !adsCfg.ads.some(a => a.on && !adReady(a))) toast("Turned on. No ad is ready yet, so nothing will show until one is.");
    adsCfg.enabled = !adsCfg.enabled; markDirty("ads"); return renderAds();
  }
  if (at("[data-adnew]")) { adEdit = { id: adId(), placement: "card", design: "auto", on: false, color: "#0d3b66", regions: [] }; return renderAds(); }
  if ((el = at("[data-adedit]"))) { const a = adsCfg.ads.find(x => x.id === el.dataset.adedit); if (a) { adEdit = structuredClone(a); delete adEdit.draft; renderAds(); window.scrollTo({ top: 0 }); } return; }
  if ((el = at("[data-adcopy]"))) { const a = adsCfg.ads.find(x => x.id === el.dataset.adcopy); if (a) { adsCfg.ads.push({ ...structuredClone(a), id: adId(), name: (a.name || a.advertiser || "Ad") + " (copy)", on: false }); markDirty("ads"); renderAds(); toast("Copied. The copy starts switched off."); } return; }
  if ((el = at("[data-addel]"))) {
    const a = adsCfg.ads.find(x => x.id === el.dataset.addel); if (!a) return;
    if (el.dataset.sure !== "1") { el.dataset.sure = "1"; el.textContent = "Tap again to delete"; setTimeout(() => { if (el.isConnected) { el.dataset.sure = ""; el.textContent = "Delete"; } }, 4000); return; }
    adsCfg.ads = adsCfg.ads.filter(x => x.id !== a.id); adsDeleted.add(a.id); markDirty("ads"); renderAds(); toast("Ad deleted"); return;
  }
  if ((el = at("[data-adon]"))) { const a = adsCfg.ads.find(x => x.id === el.dataset.adon); if (!a) return; if (!a.on && adReady(a)) return toast(adReady(a)); a.on = !a.on; delete a.draft; markDirty("ads"); return renderAds(); }
  if (at("[data-adback]")) { adEdit = null; return renderAds(); }
  if (at("[data-adeditor-on]")) { adReadForm(); adEdit.on = !adEdit.on; t.closest("[data-adeditor-on]").setAttribute("aria-checked", String(adEdit.on)); return; }
  if ((el = at("[data-adclear]"))) { adReadForm(); adEdit[el.dataset.adclear] = ""; return renderAdEditor(); }
  if (at("[data-adwrite]")) {
    adReadForm(); const f = $("adForm"), url = httpsUrl(f.elements.wurl.value.trim()), notes = f.elements.wnotes.value.trim();
    if (!url) return toast("Enter the advertiser's website (https://…)");
    if (!conn) return toast("Connect the website first (More → Website connection)");
    try {
      await dispatch("ad-writer.yml", { id: adEdit.id, url, notes: notes.slice(0, 200), placement: adEdit.placement });
      if (!adEdit.link) adEdit.link = url;
      toast("The robot is writing your ad. Open Ads again in about 2 minutes to see the draft.");
    } catch (err) { notice(`Couldn't start the robot: ${esc(err.message)}`, "err"); }
    return;
  }
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.matches("[data-adsset]")) { adsCfg[t.dataset.adsset] = +t.value; markDirty("ads"); return; }
  if (!t.closest("#adForm") || !adEdit) return;
  if (t.name === "placement" || t.name === "design") {
    adReadForm(); adEdit[t.name] = t.value;
    if (t.name === "placement" && t.value === "line") adEdit.design = "auto";
    if (t.name === "design") adEdit.image = "";
    return renderAdEditor();
  }
  if (t.matches("[data-adimg]") && t.files[0]) {
    adReadForm();
    try {
      const kind = t.dataset.adimg, data = await adFileToDataUrl(t.files[0], kind, adEdit.placement);
      const path = `ads/${adEdit.id}-${kind}-${Date.now().toString(36)}.${kind === "logo" ? "png" : "jpg"}`;
      adsPendingImgs[path] = data; adEdit[kind] = path; adEditorRefresh();
    } catch (err) { toast("Couldn't read that image. Try a JPG or PNG."); }
    return;
  }
  adReadForm(); adEditorRefresh();
});
document.addEventListener("input", e => { if (e.target.closest("#adForm") && adEdit && !e.target.matches("[type=file]")) { adReadForm(); adEditorRefresh(); } });
document.addEventListener("submit", e => {
  if (e.target.id !== "adForm") return; e.preventDefault();
  adReadForm();
  const a = adEdit; if (a.on && adReady(a)) { a.on = false; toast(`Kept, but switched off: ${adReady(a)}. Press Save at the top right.`); }
  const i = adsCfg.ads.findIndex(x => x.id === a.id);
  if (i >= 0) adsCfg.ads[i] = a; else adsCfg.ads.push(a);
  const off = a.on === false && adReady(a);
  adEdit = null; markDirty("ads"); renderAds(); window.scrollTo({ top: 0 });
  if (!off) toast("Ad kept. Press Save at the top right to publish it.");
});
