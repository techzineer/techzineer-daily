"use strict";
/* Learn: upload your explainer videos. The robot makes a website copy, a thumbnail and a vertical
   copy for YouTube Shorts, publishes the lesson to techzineer.com/learn and the app's Learn tab,
   and puts a Shorts / LinkedIn draft in Approvals.
   Saves: data/learn.json (yours). Reads: data/learn-media.json (robot's results). */
let learnAdmin = { items: [] }, learnMedia = { items: {} };

const LEARN_TOPICS = ["Basics", "PLCs & Controls", "Drives & Motors", "Sensors", "Robotics", "Electrical & Power", "AI & Software", "Cybersecurity"];
const LEARN_MAX = 75 * 1024 * 1024;
const LEARN_TYPES = { "video/mp4": "mp4", "video/quicktime": "mov", "video/x-m4v": "m4v", "video/webm": "webm" };
const learnSlug = t => String(t || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "lesson";
const fmtLen = s => s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "";
const fmtMB = b => (b / 1048576).toFixed(b < 10485760 ? 1 : 0) + " MB";
const lessonMedia = rel => (typeof rel === "string" && /^learn\/[a-z0-9-]+\.(jpg|mp4)$/.test(rel)) ? `${APP()}/${rel}` : "";

function learnState(it) {
  const m = learnMedia.items?.[it.id];
  if (m && m.upload === it.upload?.branch) return m.status === "live" ? (it.hidden ? "hidden" : "live") : "failed";
  return "processing";
}
const learnFailedCount = () => (learnAdmin.items || []).filter(it => learnState(it) === "failed").length;

function lessonCard(it) {
  const m = learnMedia.items?.[it.id] || {}, st = learnState(it), poster = st !== "processing" && st !== "failed" ? lessonMedia(m.poster) : "";
  const lamp = { live: "on", hidden: "", processing: "amber", failed: "red" }[st];
  const label = { live: "Live on the website and app", hidden: "Hidden from readers", processing: "Processing: usually ready 3–6 minutes after upload", failed: "Processing failed" }[st];
  return `<article class="panel lesson" data-lesson="${esc(it.id)}">
    <div class="lthumb">${poster ? `<img src="${esc(poster)}" alt="" loading="lazy">` : `<div class="noimg">${st === "failed" ? "!" : "…"}</div>`}${m.dur && st !== "processing" ? `<span>${esc(fmtLen(m.dur))}</span>` : ""}</div>
    <div class="lbody">
      <p class="stline"><i class="lamp ${lamp}"></i>${esc(label)}${m.vvideo && st === "live" ? ` · <small>Shorts copy ready</small>` : st === "live" && m.dur > 180 ? ` · <small>Longer than 3 min, so no Shorts copy</small>` : ""}</p>
      ${st === "failed" ? `<p class="notice err">${esc(m.error || "The robot couldn't process this video.")}</p>` : ""}
      <label>Title<input data-lfield="title" maxlength="120" value="${esc(it.title)}"></label>
      <label>Short description<textarea data-lfield="about" maxlength="400" rows="2">${esc(it.about || "")}</textarea></label>
      <div class="lrow"><label>Topic<select data-lfield="topic">${LEARN_TOPICS.map(t => `<option ${t === it.topic ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <small>Uploaded ${esc(ago(it.addedAt))}${it.upload?.size ? ` · ${esc(fmtMB(it.upload.size))}` : ""}</small></div>
      <div class="row">
        ${st === "failed" ? `<button class="btn ghost small" data-lretry>Try again</button>` : ""}
        ${st === "live" || st === "hidden" ? `<button class="btn ghost small" data-lhide>${it.hidden ? "Show to readers" : "Hide"}</button>` : ""}
        ${st === "live" && conn?.site ? `<a class="btn ghost small" href="${esc(APP())}/learn/${esc(it.id)}/" target="_blank" rel="noopener">View page</a>` : ""}
        <button class="btn ghost small" data-lremove>Remove</button>
      </div>
    </div>
  </article>`;
}
function renderLearn() {
  const items = (learnAdmin.items || []).slice().sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)));
  $("learnList").innerHTML = items.length ? items.map(lessonCard).join("") : `<p class="empty panel">No lessons yet. Upload your first video above.</p>`;
  $("lTopic").innerHTML = LEARN_TOPICS.map(t => `<option>${esc(t)}</option>`).join("");
  $("nLearn").textContent = items.filter(it => learnState(it) === "processing").length || "";
}

/* upload: original goes to its own temporary branch (keeps the main project small), the lesson
   is added to data/learn.json, then the robot is started. */
const fileToB64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = () => no(new Error("Couldn't read the file")); r.readAsDataURL(f); });
async function uploadLesson(file, meta) {
  const ext = LEARN_TYPES[file.type] || (/\.(mp4|mov|m4v|webm)$/i.exec(file.name) || [])[1]?.toLowerCase();
  const id = `${learnSlug(meta.title)}-${Date.now().toString(36).slice(-5)}`;
  const branch = `upload-${id}`, path = `incoming/${id}.${ext}`;
  const status = meta.onStatus || (t => { $("lStatus").textContent = t; });
  status("Reading the video…");
  const content = await fileToB64(file);
  status(`Uploading ${fmtMB(file.size)}… keep this page open (this can take a minute or two).`);
  const blob = await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content, encoding: "base64" }) });
  const tree = await gh("/git/trees", { method: "POST", body: JSON.stringify({ tree: [{ path, mode: "100644", type: "blob", sha: blob.sha }] }) });
  const commit = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message: `Lesson upload: ${meta.title}`.slice(0, 120), tree: tree.sha, parents: [] }) });
  await gh("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  status("Saving the lesson details…");
  const cur = await readFile("data/learn.json", { items: [] });
  cur.json.items = cur.json.items || [];
  const item = { id, title: meta.title, about: meta.about, topic: meta.topic, share: meta.share, addedAt: new Date().toISOString(), upload: { branch, path, size: file.size } };
  cur.json.items.push(item);
  await writeFile("data/learn.json", cur.json, cur.sha, `Admin: new lesson "${meta.title}"`.slice(0, 120));
  learnAdmin = cur.json;
  status("Starting the robot…");
  await dispatch("update-news.yml", { publish_only: "true" });
  status("");
}

document.addEventListener("submit", async e => {
  if (e.target.id !== "learnForm") return;
  e.preventDefault();
  const form = e.target, file = form.querySelector("input[type=file]").files[0];
  const meta = { title: form.title.value.trim().slice(0, 120), about: form.about.value.trim().slice(0, 400), topic: LEARN_TOPICS.includes(form.topic.value) ? form.topic.value : "Basics", share: form.share.checked };
  if (!file) return toast("Choose a video file first");
  const ext = LEARN_TYPES[file.type] || (/\.(mp4|mov|m4v|webm)$/i.exec(file.name) || [])[1];
  if (!ext) return toast("Use an MP4, MOV, M4V or WebM video");
  if (file.size > LEARN_MAX) return toast(`This file is ${fmtMB(file.size)}. Export it at 720p or shorter (max 75 MB).`);
  if (!meta.title) return toast("Give the lesson a title");
  if (!conn) {   // demo: show how it would look, nothing is uploaded
    const id = `${learnSlug(meta.title)}-demo${Date.now().toString(36).slice(-3)}`;
    learnAdmin.items.push({ id, ...meta, addedAt: new Date().toISOString(), upload: { branch: `upload-${id}`, path: `incoming/${id}.mp4`, size: file.size } });
    form.reset(); renderLearn(); renderAlarms(); return toast("Demo mode: shown here only. Connect GitHub to upload for real.");
  }
  if (dirty.has("learn")) return toast("Publish your other lesson changes first");
  const btn = form.querySelector("button.primary"); btn.disabled = true;
  try {
    await uploadLesson(file, meta);
    form.reset(); renderLearn(); toast("Uploaded. The lesson goes live in a few minutes, and a Shorts draft will wait in Approvals.");
  } catch (err) {
    $("lStatus").textContent = "";
    notice(`Upload failed: ${esc(err.message)}. Check your connection and try again.`, "err");
  }
  btn.disabled = false;
});
document.addEventListener("input", e => {
  const f = e.target.dataset?.lfield; if (!f) return;
  const it = learnAdmin.items.find(x => x.id === e.target.closest("[data-lesson]")?.dataset.lesson); if (!it) return;
  it[f] = f === "topic" ? (LEARN_TOPICS.includes(e.target.value) ? e.target.value : "Basics") : e.target.value.slice(0, f === "title" ? 120 : 400);
  markDirty("learn");
});
document.addEventListener("click", e => {
  const card = e.target.closest("[data-lesson]"); if (!card) return;
  const it = learnAdmin.items.find(x => x.id === card.dataset.lesson); if (!it) return;
  if (e.target.closest("[data-lhide]")) { it.hidden = !it.hidden; markDirty("learn"); renderLearn(); return toast(it.hidden ? "Hidden. Publish to apply." : "Shown. Publish to apply."); }
  if (e.target.closest("[data-lretry]")) { it.retry = true; markDirty("learn"); renderLearn(); return toast("Publish, and the robot will try this video again."); }
  if (e.target.closest("[data-lremove]")) {
    learnAdmin.items = learnAdmin.items.filter(x => x !== it); markDirty("learn"); renderLearn();
    return toast("Removed. Publish to take it off the website and app.");
  }
});
