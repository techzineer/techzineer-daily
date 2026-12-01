"use strict";
/* Template picker for the Control room: 8 numbered templates (+ the original), each in light and dark.
   Your choice is remembered on this device. × hides a template from the list (Show all brings it back). */
(function () {
  const SKINS = [
    [1, "Obsidian amber", "#ffb020"], [2, "Deep ocean", "#2f7cf6"], [3, "Neon violet", "#a78bfa"], [4, "Glass aurora", "#5eead4"],
    [5, "Carbon racing", "#ff3b30"], [6, "Midnight emerald", "#34d399"], [7, "Sunset gradient", "#ff7a59"], [8, "Industrial SCADA", "#22d3e6"]];
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const root = document.documentElement;
  const apply = n => { if (n) root.dataset.skin = String(n); else delete root.dataset.skin; };
  apply(get("tz_admin_skin", 0));                       // as early as possible, so the page doesn't flash

  function isDark() { return root.dataset.theme === "dark"; }
  let pressing = false;
  function setMode(m) {                                 // reuse the Control room's own sun/moon switch
    if (isDark() === (m === "dark")) return;
    pressing = true; try { document.getElementById("themeBtn")?.click(); } finally { pressing = false; }
  }
  let pop = null;
  function render() {
    const cur = get("tz_admin_skin", 0), hidden = new Set(get("tz_admin_skin_hidden", []));
    const list = SKINS.filter(([n]) => !hidden.has(n));
    pop.innerHTML = `<h3>Dashboard style</h3><p>Try each template on your real Control room. Dark and light work for every one.</p>
      <div class="row"><button data-mode="light" class="${isDark() ? "" : "on"}">☀ Light</button><button data-mode="dark" class="${isDark() ? "on" : ""}">☾ Dark</button></div>
      <ul><li><button class="pick ${cur ? "" : "on"}" data-skin="0"><span class="num" style="background:#d5dad4">0</span>Original design</button></li>
      ${list.map(([n, name, c]) => `<li><button class="pick ${cur === n ? "on" : ""}" data-skin="${n}"><span class="num" style="background:${c}">${n}</span>${name}</button><button class="rm" data-hide="${n}" aria-label="Remove ${name} from the list" title="Remove from the list">×</button></li>`).join("")}</ul>
      <div class="foot"><span>${hidden.size ? `${hidden.size} removed` : ""}</span>${hidden.size ? `<button data-showall>Show all</button>` : "<span></span>"}</div>`;
  }
  function open() {
    if (pop) return close();
    pop = document.createElement("div"); pop.className = "skinpop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Dashboard style");
    document.body.appendChild(pop); render();
  }
  function close() { pop?.remove(); pop = null; }
  document.addEventListener("click", e => {
    if (pressing) return;                               // our own press of the sun/moon button
    const t = e.target;
    if (t.closest("#skinBtn")) return open();
    if (!pop) return;
    if (!t.closest(".skinpop")) return close();
    const s = t.closest(".skinpop .pick"), h = t.closest(".skinpop [data-hide]"), m = t.closest(".skinpop [data-mode]");
    if (s) { const n = +s.dataset.skin; set("tz_admin_skin", n); apply(n); }
    else if (h) { const hid = new Set(get("tz_admin_skin_hidden", [])); hid.add(+h.dataset.hide); set("tz_admin_skin_hidden", [...hid]);
      if (get("tz_admin_skin", 0) === +h.dataset.hide) { set("tz_admin_skin", 0); apply(0); } }
    else if (t.closest("[data-showall]")) set("tz_admin_skin_hidden", []);
    else if (m) setMode(m.dataset.mode);
    render();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
})();
