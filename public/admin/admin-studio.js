"use strict";
/* Video studio: type a topic -> the robot writes a scene-by-scene script -> you review/edit -> "Make video"
   -> preview -> "Publish to Learn" (goes through the normal Learn upload: website, app, YouTube draft).
   data/studio.json is yours, data/studio-state.json is the robot's; previews live on the "studio" branch. */
let studio = { items: [] }, studioState = { items: {} };
const studioEdits = {};                 // id -> edited script (not saved yet)
const studioBlobs = {};                 // id -> object URL of the preview video
let studioBusy = "";
const STUDIO_LABELS = { title: "Title card", bullets: "Bullet points", compare: "Side-by-side comparison", sensor: "Sensor wiring (PNP/NPN)", vfd: "VFD power stages", plc_scan: "PLC scan cycle",
  analog: "4–20 mA loop", motor_start: "Starting current graph", ups: "UPS power flow", ladder: "Ladder logic", number: "Big number", waveform: "Waveform" };

async function loadStudio() {
  if (conn) {
    const [a, s] = await Promise.all([readFile("data/studio.json", { items: [] }), readFile("data/studio-state.json", { items: {} })]);
    studio = a.json; studioState = s.json;
  } else {
    [studio, studioState] = await Promise.all([getJSON("demo/studio.json", { items: [] }), getJSON("demo/studio-state.json", { items: {} })]);
  }
  studio = { items: [], ...studio }; studioState = { items: {}, ...studioState };
}
const stItem = id => (studio.items || []).find(i => i.id === id);
const stState = id => (studioState.items || {})[id] || {};
function stStatus(it) {
  const s = stState(it.id);
  if (it.publishedAs) return ["done", "Published to Learn"];
  if (s.status === "script_failed" || s.status === "render_failed") return ["err", s.error || "Something went wrong"];
  if (it.renderReq && it.renderReq !== s.renderedFor) return ["busy", "Making the video… (about 10–15 min)"];
  if (s.status === "ready") return ["ok", "Video ready to watch"];
  if (!s.script || (it.rewrite && it.rewrite !== s.rewroteFor)) return ["busy", "Writing the script… (1–2 min)"];
  return ["todo", "Script ready: review it, then make the video"];
}
const stScript = id => studioEdits[id] || stItem(id)?.script || stState(id).script;

function renderStudio() {
  const list = [...(studio.items || [])].reverse();
  $("studioList").innerHTML = list.length ? list.map(it => {
    const [kind, label] = stStatus(it), s = stState(it.id), sc = stScript(it.id), open = $("studioList").dataset.open === it.id;
    return `<article class="panel stcard ${kind}" data-sid="${esc(it.id)}">
      <header class="sthead" data-stoggle>
        ${s.poster ? `<span class="stthumb">▶</span>` : `<span class="stthumb dim">${kind === "busy" ? "…" : "✎"}</span>`}
        <div><b>${esc(sc?.title || it.topic)}</b><small>${esc(it.seconds || 45)} s · ${esc(label)}</small></div>
        <span class="stchev">${open ? "▴" : "▾"}</span>
      </header>
      ${open ? stBody(it, kind, s, sc) : ""}
    </article>`; }).join("") : `<p class="help">No videos yet. Type a topic above, for example <b>PNP vs NPN sensors</b>.</p>`;
}
function stBody(it, kind, s, sc) {
  const ready = s.status === "ready" && !(it.renderReq && it.renderReq !== s.renderedFor);
  let h = `<div class="stbody">`;
  if (ready) h += `<div class="stvideo">${studioBlobs[it.id] ? `<video src="${studioBlobs[it.id]}" controls playsinline preload="metadata"></video>` : `<button class="btn" data-stload>▶ Load preview (${Math.round((s.size || 0) / 1e6)} MB)</button>`}</div>
    <div class="stacts">${it.publishedAs ? `<span class="help">Published as a Learn lesson.</span>` : `<button class="btn primary" data-stpub ${studioBusy ? "disabled" : ""}>Publish to Learn</button>`}
      <button class="btn ghost" data-stremake>Edit script and remake</button><button class="btn ghost danger" data-stdel>Delete</button></div>`;
  if (sc && (!ready || $("studioList").dataset.stedit === it.id)) {
    h += `<p class="help">Check every line. You know the trade: fix anything that's wrong, then make the video. ${sc.scenes.length} scenes.</p>
      <label class="stl">Video title<input data-stf="title" value="${esc(sc.title)}" maxlength="90"></label>
      <label class="stl">One-line description<input data-stf="about" value="${esc(sc.about || "")}" maxlength="300"></label>
      <ol class="stscenes">${sc.scenes.map((x, i) => `<li><div class="stvis">${esc(STUDIO_LABELS[x.visual?.type] || x.visual?.type || "Scene")}</div>
        <input data-sti="${i}" data-stk="title" value="${esc(x.title || "")}" maxlength="60" placeholder="On-screen heading">
        <textarea data-sti="${i}" data-stk="say" rows="3" maxlength="260">${esc(x.say)}</textarea>
        ${x.visual?.type === "bullets" ? `<input data-sti="${i}" data-stk="items" value="${esc((x.visual.items || []).join(" | "))}" placeholder="Bullet points, separated by |">` : ""}</li>`).join("")}</ol>
      <div class="stacts"><button class="btn primary" data-strender ${studioBusy ? "disabled" : ""}>🎬 Make video</button><button class="btn ghost" data-strewrite>Rewrite script</button>${ready ? "" : `<button class="btn ghost danger" data-stdel>Delete</button>`}</div>`;
  } else if (!ready) h += `<p class="help">${kind === "err" ? `${esc(s.error || "")} <button class="btn ghost" data-strewrite>Try again</button>` : "The robot is working on it. This page updates when you refresh."}</p>`;
  return h + `</div>`;
}

async function saveStudio(msg, after) {
  if (!conn) { renderStudio(); return toast("Demo mode: connect the Control room to make real videos"); }
  studioBusy = msg; renderStudio();
  try {
    const cur = await readFile("data/studio.json", { items: [] });
    after(cur.json); await writeFile("data/studio.json", cur.json, cur.sha, `Studio: ${msg}`.slice(0, 120));
    studio = cur.json; await dispatch("studio.yml");
    notice(`Saved. ${msg === "new topic" ? "The robot is writing the script (1–2 minutes)." : msg === "make video" ? "The robot is making the video (about 10–15 minutes). Refresh later." : "Done."}`, "ok");
  } catch (e) { notice(`Couldn't save: ${esc(e.message)}`, "err"); }
  studioBusy = ""; renderStudio();
}

document.addEventListener("submit", e => {
  if (e.target.id !== "studioForm") return; e.preventDefault();
  const topic = e.target.topic.value.trim().slice(0, 300), seconds = +e.target.seconds.value || 45; if (topic.length < 4) return;
  const id = `${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "lesson"}-${Date.now().toString(36).slice(-5)}`;
  e.target.reset(); $("studioList").dataset.open = id;
  if (!conn) { studio.items.push({ id, topic, seconds, addedAt: new Date().toISOString() }); return saveStudio("new topic"); }
  saveStudio("new topic", j => { (j.items ||= []).push({ id, topic, seconds, addedAt: new Date().toISOString() }); });
});
document.addEventListener("input", e => {
  const card = e.target.closest?.("[data-sid]"); if (!card || !$("view-studio").contains(card)) return;
  const id = card.dataset.sid, sc = studioEdits[id] ||= structuredClone(stScript(id));
  if (e.target.dataset.stf) sc[e.target.dataset.stf] = e.target.value;
  if (e.target.dataset.sti !== undefined) { const x = sc.scenes[+e.target.dataset.sti];
    if (e.target.dataset.stk === "items") x.visual.items = e.target.value.split("|").map(s => s.trim()).filter(Boolean).slice(0, 5); else x[e.target.dataset.stk] = e.target.value; }
});
document.addEventListener("click", async e => {
  const t = e.target, card = t.closest("[data-sid]"); if (!card || !$("view-studio").contains(card)) return;
  const id = card.dataset.sid, list = $("studioList");
  if (t.closest("[data-stoggle]")) { list.dataset.open = list.dataset.open === id ? "" : id; list.dataset.stedit = ""; return renderStudio(); }
  if (t.closest("[data-stremake]")) { list.dataset.stedit = id; return renderStudio(); }
  if (t.closest("[data-strender]")) { const sc = stScript(id); list.dataset.stedit = "";
    return saveStudio("make video", j => { const it = j.items.find(i => i.id === id); if (it) { it.script = sc; it.renderReq = new Date().toISOString(); } }); }
  if (t.closest("[data-strewrite]")) { delete studioEdits[id];
    return saveStudio("rewrite script", j => { const it = j.items.find(i => i.id === id); if (it) { it.rewrite = new Date().toISOString(); delete it.script; } }); }
  if (t.closest("[data-stdel]")) { if (!confirm("Delete this video and its script?")) return; delete studioEdits[id];
    if (!conn) { studio.items = studio.items.filter(i => i.id !== id); return renderStudio(); }
    return saveStudio("delete", j => { j.items = (j.items || []).filter(i => i.id !== id); }); }
  if (t.closest("[data-stload]")) {
    if (!conn) return toast("Demo mode: previews appear here in your real Control room");
    t.disabled = true; t.textContent = "Loading…";
    try { studioBlobs[id] = URL.createObjectURL(await studioFile(stState(id).video)); }
    catch (err) { notice(`Couldn't load the preview: ${esc(err.message)}`, "err"); }
    return renderStudio();
  }
  if (t.closest("[data-stpub]")) {
    const s = stState(id), sc = stScript(id); studioBusy = "publish"; renderStudio();
    try {
      const blob = await studioFile(s.video);
      const file = new File([blob], `${id}.mp4`, { type: "video/mp4" });
      await uploadLesson(file, { title: sc.title.slice(0, 120), about: (sc.about || "").slice(0, 400), topic: LEARN_TOPICS.includes(sc.topic) ? sc.topic : "Basics", share: true, onStatus: m => notice(esc(m || "Published."), "ok") });
      await saveStudio("published", j => { const it = j.items.find(i => i.id === id); if (it) it.publishedAs = new Date().toISOString(); });
      notice("Published. It appears in Learn on the website and app in a few minutes, and a YouTube Shorts post waits in Social posts.", "ok");
    } catch (err) { notice(`Couldn't publish: ${esc(err.message)}`, "err"); }
    studioBusy = ""; renderStudio();
  }
});
async function studioFile(p) {
  if (!/^studio\/[a-z0-9-]+\.mp4$/.test(p || "")) throw new Error("no video file");
  const r = await fetch(`https://api.github.com/repos/${conn.repo}/contents/${p}?ref=studio`, { headers: { Authorization: `Bearer ${conn.token}`, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } });
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  return r.blob();
}
