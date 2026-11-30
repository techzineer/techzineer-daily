// TechZineer Video studio robot (runs in .github/workflows/studio.yml when you use the Control room's Video studio).
//
//  data/studio.json         you (Control room): topics, your edited scripts, "make video" requests
//  data/studio-state.json   robot: written scripts, render status, finished file names, errors
//  branch "studio"          robot: finished preview videos (studio/<id>.mp4 + .jpg), kept out of the main project
//
// 1. New topic, no script yet  -> the free AI writes a scene-by-scene script (you review and edit it).
// 2. You tap "Make video"      -> scripts/studio_render.py makes the 1080x1920 video; saved to the studio branch.
// 3. You tap "Publish to Learn" in the Control room -> it goes through the normal Learn upload (website, app, YouTube draft).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { askJSON, aiAvailable } from "./ai.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN = path.join(ROOT, "data/studio.json"), STATE = path.join(ROOT, "data/studio-state.json");
const WT = path.join(ROOT, ".studio"), PUSH = process.env.GITHUB_ACTIONS === "true";
const ID_RE = /^[a-z0-9-]{3,80}$/;
const TOPICS = ["Basics", "PLCs & Controls", "Drives & Motors", "Sensors", "Robotics", "Electrical & Power", "AI & Software", "Cybersecurity"];
const TYPES = ["title", "bullets", "compare", "sensor", "vfd", "plc_scan", "analog", "motor_start", "ups", "ladder", "number", "waveform"];
const MAX_RENDERS = 2;
const log = (...a) => console.log("[studio]", ...a);
const load = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
const save = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n"); };
const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const clean = (s, n) => String(s ?? "").replace(/<[^>]*>|[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const git = (...a) => execFileSync("git", a, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] }).toString();

/* ---------- the script ---------- */
const GUIDE = `Scene visual types (pick the one that best SHOWS what is being said; use each at most twice):
- title: {"type":"title","headline":"<question or topic, max 7 words>","kicker":"In 60 seconds"}  (first scene only)
- bullets: {"type":"bullets","items":["<max 6 words>", ... 3-4 items]}
- compare: {"type":"compare","left":{"title":"<1-2 words>","points":["<max 5 words>",...2-3]},"right":{...}}
- sensor: {"type":"sensor","kind":"PNP" or "NPN"}  (3-wire DC sensor wiring with current flow)
- vfd: {"type":"vfd","hz":<0-120>,"highlight":"rectifier"|"dc bus"|"inverter"|"all"}  (VFD power stages + motor)
- plc_scan: {"type":"plc_scan","steps":["Read inputs","Run program","Write outputs","Housekeeping"],"center":"Scan cycle","time":"<e.g. every 5-20 ms>"}
- analog: {"type":"analog","value":<4-20 mA>,"rangeLo":<n>,"rangeHi":<n>,"unit":"<bar|°C|%|...>","device":"<PT|TT|FT|LT>","note":"<max 10 words>"}
- motor_start: {"type":"motor_start","kind":"dol"|"soft"|"vfd"|"compare"}  (starting current graph)
- ups: {"type":"ups","mode":"normal"|"battery"|"bypass"}
- ladder: {"type":"ladder","rungs":[{"contacts":[{"name":"<1-2 words>","type":"NO"|"NC"}],"coil":"<1-2 words>"}],"energize":["<contact names that are pressed/on>"]}
- number: {"type":"number","value":<number>,"unit":"<short unit>","label":"<max 9 words>"}
- waveform: {"type":"waveform","kind":"sine"|"square"|"pwm","label":"<max 8 words>"}`;

function prompt(topic, seconds) {
  const words = Math.round(seconds * 2.3);
  return `You write short, accurate explainer videos for TechZineer Learn, watched by automation technicians, electricians, controls engineers and technical sales people.
Topic: ${topic}
Length: about ${seconds} seconds in total, so about ${words} spoken words across 5 to 7 scenes.
Style: clear and practical like a good trainer; plain words; one idea per scene; correct terminology; no hype; no brand names unless the topic asks; never invent figures. Units and standards should be accurate for North America where it matters.
Each scene: "title" (max 5 words, shown on screen), "say" (what the voice says, 12-30 words), "visual" (one of the types below, with its fields).
First scene uses the "title" visual; last scene sums up (bullets usually).
${GUIDE}
Also give: "title" (video title, max 8 words), "about" (one-sentence description, max 30 words), "topic" (one of: ${TOPICS.join(", ")}).
Reply with JSON only: {"title":"","about":"","topic":"","scenes":[{"title":"","say":"","visual":{}}]}`;
}

function tidy(script, fallbackTopic) {
  const out = { title: clean(script.title || fallbackTopic, 90), about: clean(script.about, 300), topic: TOPICS.includes(script.topic) ? script.topic : "Basics", scenes: [] };
  for (const sc of (Array.isArray(script.scenes) ? script.scenes : []).slice(0, 9)) {
    const say = clean(sc.say, 260); if (say.split(" ").length < 4) continue;
    let v = sc.visual && typeof sc.visual === "object" ? sc.visual : {};
    if (!TYPES.includes(v.type)) v = { type: "bullets", items: [clean(sc.title || say, 40)] };
    v = JSON.parse(JSON.stringify(v, (k, val) => typeof val === "string" ? clean(val, 80) : val));   // keep text short and plain
    out.scenes.push({ title: clean(sc.title, 60), say, visual: v });
  }
  if (out.scenes.length < 3) throw new Error("the AI's script was too short; tap Rewrite script");
  return out;
}

async function writeScript(it) {
  if (!aiAvailable()) throw new Error("no AI configured");
  const seconds = [30, 45, 60].includes(+it.seconds) ? +it.seconds : 45;
  const j = await askJSON(prompt(clean(it.topic, 300), seconds), { maxTokens: 2200, temperature: 0.4 });
  return tidy(j, clean(it.topic, 90));
}

/* ---------- the studio branch (finished previews) ---------- */
function openStudio() {
  fs.rmSync(WT, { recursive: true, force: true });
  try { git("worktree", "prune"); } catch {}
  let has = false; try { git("ls-remote", "--exit-code", "--heads", "origin", "studio"); has = true; } catch {}
  if (has) { git("fetch", "--depth=1", "origin", "studio:refs/remotes/origin/studio"); git("worktree", "add", "-f", "-B", "studio", WT, "origin/studio"); }
  else git("worktree", "add", "-f", "--orphan", "-b", "studio", WT);
  fs.mkdirSync(path.join(WT, "studio"), { recursive: true });
}
function saveStudio(msg) {
  const g = (...a) => execFileSync("git", ["-C", WT, ...a], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  g("add", "-A");
  if (!g("status", "--porcelain").trim()) return;
  g("-c", "user.name=techzineer-bot", "-c", "user.email=techzineer-bot@users.noreply.github.com", "commit", "-q", "-m", msg);
  if (PUSH) g("push", "-q", "origin", "studio");
}

/* ---------- main ---------- */
async function main() {
  const admin = load(ADMIN, { items: [] }), state = load(STATE, { items: {} });
  const items = (admin.items || []).filter(i => i && ID_RE.test(String(i.id || "")));
  const wanted = new Set(items.map(i => i.id));
  let changed = false;

  for (const it of items) {                              // 1. scripts
    const st = state.items[it.id] || {};
    const needs = (!st.script && !(it.script && it.script.scenes)) || (it.rewrite && it.rewrite !== st.rewroteFor);
    if (!needs || (st.status === "script_failed" && st.failedFor === (it.rewrite || "first") )) continue;
    try {
      log(`writing script: ${it.topic}`);
      state.items[it.id] = { ...st, script: await writeScript(it), status: "script_ready", scriptAt: now(), rewroteFor: it.rewrite || "", error: "" };
    } catch (e) {
      state.items[it.id] = { ...st, status: "script_failed", failedFor: it.rewrite || "first", error: clean(e.message, 200), at: now() };
      log(`script failed: ${e.message}`);
    }
    changed = true;
  }

  const toRender = items.filter(it => it.renderReq && it.renderReq !== (state.items[it.id] || {}).renderedFor).slice(0, MAX_RENDERS);
  if (toRender.length || Object.keys(state.items).some(id => !wanted.has(id))) {
    openStudio();
    for (const it of toRender) {                         // 2. videos
      const st = state.items[it.id] || {};
      const script = it.script && Array.isArray(it.script.scenes) ? tidy(it.script, it.topic) : st.script;
      if (!script) continue;
      const specFile = path.join(ROOT, `.studio-${it.id}.json`);
      fs.writeFileSync(specFile, JSON.stringify(script));
      state.items[it.id] = { ...st, status: "rendering", at: now() }; save(STATE, state);
      try {
        log(`making video: ${script.title}`);
        const outV = path.join(WT, "studio", `${it.id}.mp4`), outP = path.join(WT, "studio", `${it.id}.jpg`);
        const res = execFileSync("python3", [path.join(ROOT, "scripts/studio_render.py"), specFile, outV, outP], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 24 }).toString();
        const dur = (JSON.parse(res.trim().split("\n").pop() || "{}").dur) || 0;
        const size = fs.statSync(outV).size;
        state.items[it.id] = { ...state.items[it.id], status: "ready", video: `studio/${it.id}.mp4`, poster: `studio/${it.id}.jpg`, dur, size, renderedFor: it.renderReq, renderedAt: now(), error: "" };
        saveStudio(`Studio video ${it.id}`);
      } catch (e) {
        state.items[it.id] = { ...state.items[it.id], status: "render_failed", renderedFor: it.renderReq, error: clean(e.message, 200), at: now() };
        log(`video failed: ${e.message}`);
      } finally { fs.rmSync(specFile, { force: true }); }
      changed = true;
    }
    for (const id of Object.keys(state.items)) {       // 3. clean up removed topics
      if (wanted.has(id)) continue;
      for (const ext of ["mp4", "jpg"]) fs.rmSync(path.join(WT, "studio", `${id}.${ext}`), { force: true });
      delete state.items[id]; changed = true;
    }
    saveStudio(`Studio cleanup ${now()}`);
  }
  if (changed) { state.updatedAt = now(); save(STATE, state); }
  log(`done: ${items.length} topics, ${toRender.length} videos made`);
}

main().catch(e => { console.error("[studio] skipped:", e.message); process.exitCode = 0; });
