"use strict";
/* Events: approve robot-found trade shows, add your own, remove old ones. Saves public/events.json. */
const EV_CC = { CA: "🇨🇦", US: "🇺🇸", MX: "🇲🇽", IN: "🇮🇳", DE: "🇩🇪", GB: "🇬🇧", IT: "🇮🇹", CN: "🇨🇳", JP: "🇯🇵", FR: "🇫🇷" };
const evDay = d => d ? new Date(d + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
function evCard(x, pendingView) {
  const url = httpsUrl(x.url), found = httpsUrl(x.foundIn);
  return `<article class="evrow panel">
    <div class="evdate"><b>${esc(evDay(x.start))}</b>${x.end && x.end !== x.start ? `<small>to ${esc(evDay(x.end))}</small>` : ""}</div>
    <div class="evinfo"><h3>${esc(x.name)}</h3>
      <p class="meta"><span>${EV_CC[x.country] || ""} ${esc([x.city, x.region].filter(Boolean).join(", "))}</span><span>${esc(x.venue || "")}</span><span>${x.source === "auto" ? "Found by the robot" : "Added by you"}</span></p>
      ${x.about ? `<p class="evabout">${esc(x.about)}</p>` : ""}${x.note ? `<p class="evnote">${esc(x.note)}</p>` : ""}
      <p class="evlinks">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Website</a>` : ""}${found && found !== url ? `<a href="${esc(found)}" target="_blank" rel="noopener">News article</a>` : ""}</p>
      ${pendingView ? `<label class="evurl">Organizer's website <small>fix it if the robot only found a news link</small><input type="url" value="${esc(x.url || "")}" data-evurl="${esc(x.id)}"></label>` : ""}
    </div>
    <div class="evacts">${pendingView ? `<button class="btn ghost" data-evreject="${esc(x.id)}">Reject</button><button class="btn primary" data-evapprove="${esc(x.id)}">Approve</button>` : `<button class="btn ghost" data-evremove="${esc(x.id)}">Remove</button>`}</div>
  </article>`;
}
function renderEvents() {
  const today = new Date().toISOString().slice(0, 10);
  const items = (events.items || []).slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const pend = items.filter(x => x.status === "pending"), live = items.filter(x => x.status === "live" && (x.end || x.start) >= today);
  $("evPending").innerHTML = pend.length ? pend.map(x => evCard(x, true)).join("") : `<p class="empty panel">Nothing waiting. The robot looks for new events every news run.</p>`;
  $("evLive").innerHTML = live.length ? live.map(x => evCard(x, false)).join("") : `<p class="empty panel">No upcoming events yet.</p>`;
}
document.addEventListener("click", e => {
  let el;
  const find = id => events.items.find(x => x.id === id);
  if ((el = e.target.closest("[data-evapprove]"))) {
    const x = find(el.dataset.evapprove); if (!x) return;
    if (!httpsUrl(x.url) || (x.foundIn && x.url === x.foundIn)) return toast("Replace the news link with the organizer's own website first");
    x.status = "live"; delete x.note; markDirty("events"); renderEvents(); renderNavCounts(); return toast("Approved. Publish to show it in the app.");
  }
  if ((el = e.target.closest("[data-evreject]"))) { const x = find(el.dataset.evreject); if (x) { x.status = "rejected"; markDirty("events"); renderEvents(); renderNavCounts(); } return; }
  if ((el = e.target.closest("[data-evremove]"))) { events.items = events.items.filter(x => x.id !== el.dataset.evremove); markDirty("events"); renderEvents(); return toast("Removed"); }
});
document.addEventListener("input", e => {
  const t = e.target; if (!t.dataset.evurl) return;
  const x = events.items.find(y => y.id === t.dataset.evurl); if (x) { x.url = t.value.trim(); markDirty("events"); }
});
document.addEventListener("submit", e => {
  if (e.target.id !== "evForm") return;
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target).entries());
  const url = httpsUrl(f.url); if (!url) return toast("The website must start with https://");
  if (f.end && f.end < f.start) return toast("The end date is before the start date");
  const id = (f.name + "-" + f.start.slice(0, 4)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
  events.items = events.items.filter(x => x.id !== id);
  events.items.push({ id, name: f.name.slice(0, 100), start: f.start, end: f.end || f.start, city: f.city.slice(0, 40), region: f.region.toUpperCase().slice(0, 4), country: f.country, venue: f.venue.slice(0, 80), url, about: f.about.slice(0, 120), source: "curated", status: "live" });
  e.target.reset(); markDirty("events"); renderEvents(); toast("Added. Publish to show it in the app.");
});
