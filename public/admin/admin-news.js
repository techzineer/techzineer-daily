"use strict";
/* News to approve: when "Review stories before they go live" is on (Robots & app), the robot puts new
   stories in data/news-pending.json instead of the website. Here you approve or skip each one (and can
   fix the headline or summary); "Publish" saves your decisions and starts the robot, which puts the
   approved stories live with their videos. Shares globals with admin.js. */
let newsPending = { items: [], decided: [] };
const newsChoice = {};          // id -> "approved" | "rejected" (your taps, not saved yet)
const newsEdits = {};           // id -> { title, body }
let newsSaving = false;

const waitingNews = () => (newsPending.items || []).filter(st => st.status === "waiting" || !st.status);
const newsUndecided = () => waitingNews().filter(st => !newsChoice[st.id]).length;
const reviewOn = () => config.robot?.review !== false;

async function loadNewsPending() {
  if (conn) { const r = await readFile("data/news-pending.json", { items: [], decided: [] }); newsPending = r.json; }
  else newsPending = await getJSON("demo/news-pending.json", { items: [], decided: [] });
  newsPending = { items: [], decided: [], ...newsPending };
}

function newsCard(st) {
  const ch = newsChoice[st.id] || "", ed = newsEdits[st.id] || {}, img = httpsUrl(st.image || "");
  const title = ed.title ?? st.title, body = ed.body ?? st.body;
  return `<article class="panel ncard ${ch} ${img ? "" : "noi"}" data-nid="${esc(st.id)}">
    ${img ? `<img class="nimg" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}
    <div class="nbody">
      <p class="meta"><span>${esc(st.cat || "")}</span><span>${esc(st.co || "")}</span><span>${esc(st.src || "")}</span><span>${esc((st.date || "").slice(0, 10))}</span>${st.score ? `<span title="How useful the robot thinks this is, out of 10">Score ${esc(String(st.score))}/10</span>` : ""}</p>
      <h3 contenteditable="plaintext-only" spellcheck="true" data-edit="title" aria-label="Headline (tap to edit)">${esc(title)}</h3>
      <p class="nsum" contenteditable="plaintext-only" spellcheck="true" data-edit="body" aria-label="Summary (tap to edit)">${esc(body)}</p>
      ${st.why ? `<p class="nwhy">${esc(st.why)}</p>` : ""}
      <div class="nacts">
        <button class="btn ${ch === "approved" ? "ok on" : "ok"}" data-nact="approved" aria-pressed="${ch === "approved"}">${ch === "approved" ? "✓ Approved" : "✓ Approve"}</button>
        <button class="btn ${ch === "rejected" ? "skip on" : "skip"}" data-nact="rejected" aria-pressed="${ch === "rejected"}">${ch === "rejected" ? "✕ Skipped" : "✕ Skip"}</button>
        ${httpsUrl(st.url) ? `<a class="btn ghost" href="${esc(httpsUrl(st.url))}" target="_blank" rel="noopener noreferrer">Read original</a>` : ""}
      </div>
    </div>
  </article>`;
}

function renderNews() {
  const list = waitingNews(), nA = list.filter(s => newsChoice[s.id] === "approved").length, nR = list.filter(s => newsChoice[s.id] === "rejected").length;
  const bar = $("newsBar"), box = $("newsList");
  if (!reviewOn()) {
    bar.innerHTML = `<p class="help">Review is <b>off</b>: new stories go live by themselves. Turn on <b>Review stories before they go live</b> under Robots &amp; app to approve each one here first.</p>`;
  } else if (!list.length) {
    bar.innerHTML = `<p class="help">Nothing waiting. The robot checks for news every 6 hours; you'll get an email in the morning when stories are ready.</p>`;
  } else {
    bar.innerHTML = `<div class="nsummary"><b>${list.length}</b> new stor${list.length === 1 ? "y" : "ies"} waiting. Nothing goes on the website until you publish.
        <small>Tap a headline or summary to fix it. Stories you don't decide on keep waiting (up to 3 days).</small></div>
      <div class="nbtns">
        <button class="btn ghost" data-nall="approved">Approve all</button>
        <button class="btn primary big" id="newsPublish" ${nA + nR && !newsSaving ? "" : "disabled"}>${newsSaving ? "Saving…" : `Publish ${nA} approved${nR ? ` · skip ${nR}` : ""}`}</button>
      </div>`;
  }
  box.innerHTML = reviewOn() ? list.map(newsCard).join("") : "";
  const recent = (newsPending.decided || []).slice(0, 8);
  $("newsDone").innerHTML = recent.length ? `<h2 class="sec">Recently decided</h2><ul class="ndone">${recent.map(d => `<li><span class="tag ${esc(d.how)}">${esc({ approved: "Published", rejected: "Skipped", expired: "Expired" }[d.how] || d.how)}</span>${esc(d.title || "")}<small>${esc(ago(d.at))}</small></li>`).join("")}</ul>` : "";
}

document.addEventListener("click", e => {
  const t = e.target;
  const act = t.closest("[data-nact]");
  if (act) { const id = act.closest("[data-nid]").dataset.nid, v = act.dataset.nact; newsChoice[id] = newsChoice[id] === v ? undefined : v; if (!newsChoice[id]) delete newsChoice[id]; renderNews(); renderAlarms(); renderNavCounts(); return; }
  const all = t.closest("[data-nall]");
  if (all) { waitingNews().forEach(st => { if (!newsChoice[st.id]) newsChoice[st.id] = all.dataset.nall; }); renderNews(); return; }
  if (t.closest("#newsPublish")) publishNews();
});
document.addEventListener("input", e => {
  const ed = e.target.closest?.("[data-edit]"); if (!ed) return;
  const id = ed.closest("[data-nid]").dataset.nid, f = ed.dataset.edit;
  const max = f === "title" ? 160 : 700, txt = ed.textContent.replace(/\s+/g, " ").trim().slice(0, max);
  (newsEdits[id] ||= {})[f] = txt;
});

async function publishNews() {
  const ids = Object.keys(newsChoice); if (!ids.length || newsSaving) return;
  if (!conn) {   // demo: show what would happen
    newsPending.items = newsPending.items.filter(st => !newsChoice[st.id]);
    ids.forEach(id => newsPending.decided.unshift({ id, title: id, how: newsChoice[id], at: new Date().toISOString() }));
    ids.forEach(id => delete newsChoice[id]);
    renderNews(); renderNavCounts(); renderAlarms();
    return toast("Demo mode: in your real Control room, approved stories go live in about 5–10 minutes");
  }
  newsSaving = true; renderNews();
  try {
    const latest = await readFile("data/news-pending.json", { items: [], decided: [] });
    const now = new Date().toISOString(); let nA = 0;
    for (const st of latest.json.items || []) {
      const ch = newsChoice[st.id]; if (!ch) continue;
      const ed = newsEdits[st.id] || {};
      if (ed.title && ed.title.length > 10) st.title = ed.title;
      if (ed.body && ed.body.length > 40) st.body = ed.body;
      st.status = ch; st.decidedAt = now; if (ch === "approved") nA++;
    }
    await writeFile("data/news-pending.json", latest.json, latest.sha, "Admin: news approvals");
    if (nA) await dispatch("update-news.yml");
    newsPending = latest.json; ids.forEach(id => { delete newsChoice[id]; delete newsEdits[id]; });
    notice(nA ? `Saved. <b>${nA} approved stor${nA === 1 ? "y goes" : "ies go"} live in about 5–10 minutes</b> (videos follow). Skipped stories won't come back.` : "Saved. Skipped stories won't come back.", "ok");
  } catch (err) {
    notice(`Couldn't save your decisions: ${esc(err.message)}${err.status === 409 ? " The robot saved at the same moment. Press Publish again." : ""}`, "err");
  }
  newsSaving = false; renderNews(); renderNavCounts(); renderAlarms();
}
