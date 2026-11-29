#!/usr/bin/env python3
"""
TechZineer Learn: your explainer videos on the website, in the app and on YouTube Shorts.

Who owns what (so the Control room and the robot never overwrite each other):
  data/learn.json        you (Control room): titles, descriptions, topics, uploads waiting
  data/learn-media.json  robot: processing results (files, length, errors)
  public/learn.json      robot: the published list the website and app read
  branch "media"         robot: the finished video files (kept out of the main project so it stays small)
  branch "upload-<id>"   Control room: your original upload, deleted once processed

Each run:
  1. Opens the "media" branch in .media/
  2. For every new upload: makes a website copy (under 24 MB), a thumbnail and, for videos up
     to 3 minutes, a vertical 9:16 copy for YouTube Shorts / Reels. Saves them to the media branch.
  3. Deletes files of lessons you removed, copies the rest to public/learn/ for publishing.
  4. Writes public/learn.json and puts a YouTube Shorts / LinkedIn draft in Approvals for new lessons.

  python3 scripts/learn.py            (needs git, ffmpeg; pushes only when running on GitHub Actions)
"""
import json, os, re, shutil, subprocess, sys, tempfile
from datetime import datetime, timezone

ADMIN = "data/learn.json"
MEDIA_STATE = "data/learn-media.json"
PUBLIC = "public/learn.json"
INBOX = "data/social-inbox.json"
QUEUE = "data/social.json"
OUT_DIR = "public/learn"
WT = ".media"
SITE = os.environ.get("SITE_URL", "").rstrip("/")
PUSH = os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("LEARN_NO_PUSH") != "1"
MAX_BYTES = 24 * 1024 * 1024          # Cloudflare allows 25 MiB per file; keep a margin
MAX_SHORTS = 180                      # YouTube Shorts: up to 3 minutes
MAX_LESSON = 15 * 60
ID_RE = re.compile(r"^[a-z0-9-]{3,70}$")
BRANCH_RE = re.compile(r"^upload-[a-z0-9-]{3,80}$")
PATH_RE = re.compile(r"^incoming/[a-z0-9-]{3,80}\.(mp4|mov|m4v|webm)$")
TOPICS = {"PLCs & Controls", "Drives & Motors", "Robotics", "AI & Software", "Electrical & Power", "Cybersecurity", "Sensors", "Basics"}

def now(): return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
def log(*a): print("[learn]", *a, flush=True)
def load(p, d):
    try: return json.load(open(p))
    except Exception: return d
def save(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f: json.dump(d, f, indent=1, ensure_ascii=False); f.write("\n")
def clean_lines(t, n):   # like clean() but keeps line breaks (for social captions)
    t = re.sub(r"<[^>]*>|[\x00-\x09\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e]", " ", str(t or ""))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(re.sub(r"[ \t]+", " ", l).strip() for l in t.split("\n"))).strip()[:n]
def clean(t, n): return re.sub(r"\s+", " ", re.sub(r"<[^>]*>|[\x00-\x1f\x7f​-‏‪-‮]", " ", str(t or ""))).strip()[:n]
def run(*cmd, check=True, capture=False):
    r = subprocess.run(cmd, check=False, text=True, stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE)
    if check and r.returncode: raise RuntimeError(f"{cmd[0]} failed: {(r.stderr or '')[-300:]}")
    return r

# ---------- media branch ----------
def open_media():
    if os.path.isdir(WT): return
    has = run("git", "ls-remote", "--exit-code", "--heads", "origin", "media", check=False, capture=True).returncode == 0
    if has:
        run("git", "fetch", "--depth=1", "origin", "media:refs/remotes/origin/media")
        run("git", "worktree", "add", "-f", "-B", "media", WT, "origin/media")
    else:
        run("git", "worktree", "add", "-f", "--orphan", "-b", "media", WT)
    os.makedirs(os.path.join(WT, "learn"), exist_ok=True)

def save_media(msg):
    run("git", "-C", WT, "add", "-A")
    if not run("git", "-C", WT, "status", "--porcelain", capture=True).stdout.strip(): return
    run("git", "-C", WT, "-c", "user.name=techzineer-bot", "-c", "user.email=techzineer-bot@users.noreply.github.com", "commit", "-q", "-m", msg)
    if PUSH: run("git", "-C", WT, "push", "-q", "origin", "media")

# ---------- video ----------
def probe(path):
    r = run("ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path, capture=True)
    j = json.loads(r.stdout or "{}")
    v = next((s for s in j.get("streams", []) if s.get("codec_type") == "video"), None)
    a = any(s.get("codec_type") == "audio" for s in j.get("streams", []))
    if not v: raise RuntimeError("This file has no video track")
    return float(j.get("format", {}).get("duration") or 0), int(v["width"]), int(v["height"]), a

def encode(src, dst, dur, vf, audio, budget=MAX_BYTES):
    total = budget * 8 / max(dur, 1) * 0.92 / 1000            # kbit/s that fit the size budget
    vk = int(max(250, min(2500, total - (96 if audio else 0))))
    for attempt in range(3):
        args = ["ffmpeg", "-y", "-v", "error", "-i", src, "-vf", vf, "-c:v", "libx264", "-preset", "veryfast",
                "-b:v", f"{vk}k", "-maxrate", f"{int(vk*1.25)}k", "-bufsize", f"{vk*2}k", "-pix_fmt", "yuv420p",
                "-r", "30", "-movflags", "+faststart", "-map_metadata", "-1"]
        args += ["-c:a", "aac", "-b:a", "96k", "-ac", "2"] if audio else ["-an"]
        run(*args, dst + ".part.mp4")
        if os.path.getsize(dst + ".part.mp4") <= budget:
            os.replace(dst + ".part.mp4", dst); return
        vk = int(vk * 0.75)
    os.remove(dst + ".part.mp4")
    raise RuntimeError("Couldn't make the video small enough. Try a shorter video.")

def still(src, dst, at, width):
    run("ffmpeg", "-y", "-v", "error", "-ss", f"{at:.2f}", "-i", src, "-frames:v", "1", "-vf", f"scale={width}:-2", "-q:v", "3", dst)

def process(lid, src):
    dur, w, h, audio = probe(src)
    if dur < 3: raise RuntimeError("The video is shorter than 3 seconds")
    if dur > MAX_LESSON: raise RuntimeError("Lessons can be up to 15 minutes long")
    portrait = h > w
    base = os.path.join(WT, "learn", lid)
    if portrait: vf = "scale=720:-2:force_original_aspect_ratio=decrease"
    else:
        height = 720 if dur <= 300 else 540 if dur <= 600 else 432
        vf = f"scale=-2:{height}"
    encode(src, base + ".mp4", dur, vf, audio)
    still(base + ".mp4", base + ".jpg", min(2.0, dur / 3), 1280 if not portrait else 720)
    out = {"video": f"learn/{lid}.mp4", "poster": f"learn/{lid}.jpg", "dur": round(dur, 1), "portrait": portrait}
    if dur <= MAX_SHORTS:
        if portrait:
            out["vvideo"] = out["video"]; out["vposter"] = out["poster"]
        else:   # blurred full-screen background with the lesson centred: ready for Shorts / Reels
            vf9 = ("split[a][b];[a]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,"
                   "boxblur=24:2,eq=brightness=-0.18[bg];[b]scale=720:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2")
            encode(src, base + "-vertical.mp4", dur, vf9, audio)
            still(base + "-vertical.mp4", base + "-vertical.jpg", min(2.0, dur / 3), 720)
            out["vvideo"] = f"learn/{lid}-vertical.mp4"; out["vposter"] = f"learn/{lid}-vertical.jpg"
    return out

def fetch_upload(branch, path, dst):
    run("git", "fetch", "--depth=1", "origin", f"{branch}:refs/remotes/origin/{branch}")
    with open(dst, "wb") as f:
        r = subprocess.run(["git", "show", f"origin/{branch}:{path}"], stdout=f, stderr=subprocess.PIPE)
    if r.returncode: raise RuntimeError("Couldn't read the uploaded file")

def delete_branch(branch):
    if PUSH: run("git", "push", "-q", "origin", "--delete", branch, check=False)

# ---------- social draft for a new lesson ----------
def queue_draft(it, m):
    if not it.get("share", True) or not m.get("vvideo"): return
    inbox, q = load(INBOX, {"posts": []}), load(QUEUE, {"posts": []})
    pid = f"p-learn-{it['id']}"[:90]
    if any(p.get("id") == pid for p in inbox.get("posts", []) + q.get("posts", [])): return
    ch = ((q.get("settings") or {}).get("channels") or {})
    link = f"{SITE}/learn/{it['id']}/" if SITE else ""
    def cap(k, default_tags):
        tags = (ch.get(k) or {}).get("tags", default_tags)
        body = f"{it['title']}\n\n{it.get('about','')}".strip()
        return clean_lines(f"{body}\n\nWatch the full lesson: {link}\n\n{tags}" if link and k in ("linkedin", "facebook") else f"{body}\n\n{tags}", 2000)
    defaults = {"linkedin": "#IndustrialAutomation #Engineering #Learning", "instagram": "#automation #engineering #learning #techzineer",
                "facebook": "#Automation #Engineering", "tiktok": "#automation #engineering #learnontiktok", "youtube": "#Shorts #Automation #Engineering"}
    platforms = {k: {"on": k in ("youtube", "linkedin", "instagram", "tiktok", "facebook") and (ch.get(k) or {}).get("on", True), "caption": cap(k, v)} for k, v in defaults.items()}
    inbox.setdefault("posts", []).insert(0, {"id": pid, "storyId": f"learn-{it['id']}", "kind": "lesson", "title": it["title"], "cat": it.get("topic", "Basics"),
        "co": "TechZineer Learn", "region": "global", "poster": m["poster"], "video": m["video"], "vvideo": m["vvideo"], "vposter": m.get("vposter", ""),
        "link": link, "created": now(), "platforms": platforms})
    save(INBOX, inbox)
    log(f"draft queued for approval: {it['title']}")

# ---------- main ----------
def main():
    admin = load(ADMIN, {"items": []}); state = load(MEDIA_STATE, {"items": {}})
    items = [i for i in admin.get("items", []) if isinstance(i, dict) and ID_RE.match(str(i.get("id", "")))]
    wanted = {i["id"] for i in items}
    if not items and not state["items"] and not os.path.exists(PUBLIC):
        save(PUBLIC, {"updatedAt": now(), "items": []}); log("no lessons yet"); return
    open_media()
    done_uploads = []
    for it in items:
        lid, up = it["id"], it.get("upload") or {}
        st = state["items"].get(lid, {})
        if st.get("status") == "live" and st.get("upload") == up.get("branch"): continue
        if not up: continue
        branch, path = str(up.get("branch", "")), str(up.get("path", ""))
        if not BRANCH_RE.match(branch) or not PATH_RE.match(path):
            state["items"][lid] = {"status": "failed", "error": "Upload details look wrong. Remove this lesson and upload again.", "at": now()}; continue
        if st.get("status") == "failed" and st.get("upload") == branch and not it.get("retry"): continue
        log(f"processing {lid} ({branch})")
        tmp = tempfile.mkdtemp()
        try:
            src = os.path.join(tmp, "in" + os.path.splitext(path)[1])
            fetch_upload(branch, path, src)
            m = process(lid, src)
            state["items"][lid] = {"status": "live", **m, "upload": branch, "at": now()}
            done_uploads.append(branch)
            queue_draft({**it, "title": clean(it.get("title"), 120), "about": clean(it.get("about"), 400)}, m)
            log(f"ready: {lid} ({m['dur']}s{', with Shorts copy' if m.get('vvideo') else ''})")
        except Exception as e:
            state["items"][lid] = {"status": "failed", "error": clean(str(e), 200), "upload": branch, "at": now()}
            log(f"failed: {lid}: {e}")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    # remove files of deleted lessons
    removed = 0
    for f in os.listdir(os.path.join(WT, "learn")):
        stem = re.sub(r"(-vertical)?\.(mp4|jpg)$", "", f)
        if stem not in wanted: os.remove(os.path.join(WT, "learn", f)); removed += 1
    for lid in list(state["items"]):
        if lid not in wanted: state["items"].pop(lid)
    save_media(f"Learn videos {now()}")
    for b in done_uploads: delete_branch(b)
    # copy to the site and write the public list
    shutil.rmtree(OUT_DIR, ignore_errors=True); shutil.copytree(os.path.join(WT, "learn"), OUT_DIR)
    pub = []
    for it in items:
        st = state["items"].get(it["id"], {})
        if st.get("status") != "live" or it.get("hidden"): continue
        if not os.path.exists(os.path.join("public", st["video"])): continue
        topic = it.get("topic") if it.get("topic") in TOPICS else "Basics"
        pub.append({"id": it["id"], "title": clean(it.get("title"), 120), "about": clean(it.get("about"), 400), "topic": topic,
                    "video": st["video"], "poster": st["poster"], "dur": st.get("dur", 0), "portrait": bool(st.get("portrait")),
                    "date": str(it.get("addedAt", ""))[:10]})
    pub.sort(key=lambda x: x["date"], reverse=True)
    save(MEDIA_STATE, state); save(PUBLIC, {"updatedAt": now(), "items": pub})
    log(f"{len(pub)} lessons live, {removed} old files removed")

def keep_safe():
    """If something went wrong, publish only lessons whose files are really there (never broken players)."""
    try:
        if os.path.isdir(os.path.join(WT, "learn")) and not os.path.isdir(OUT_DIR):
            shutil.copytree(os.path.join(WT, "learn"), OUT_DIR)
        pub = load(PUBLIC, {"items": []})
        pub["items"] = [x for x in pub.get("items", []) if os.path.exists(os.path.join("public", str(x.get("video", "")))) and str(x.get("video", "")).startswith("learn/")]
        save(PUBLIC, pub)
    except Exception as e:
        log(f"could not tidy the lesson list: {e}")

if __name__ == "__main__":
    try: main()
    except Exception as e:
        log(f"skipped: {e}"); keep_safe()
    sys.exit(0)     # never stop the news run because of a lesson
