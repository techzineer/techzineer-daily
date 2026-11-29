#!/usr/bin/env python3
"""
Keeps videos out of git. Videos live only on the Netlify site.

  pull : download the videos news.json already points to from the live site,
         so the next deploy still includes them. If one can't be downloaded,
         its video fields are cleared so make_video.py renders it again.
  prune: keep videos only for the newest N stories (default 30) and delete
         unreferenced files, so the site stays small.
"""
import json, os, sys, urllib.request

NEWS = "public/news.json"
VDIR = "public/videos"
KEEP = int(os.environ.get("KEEP_VIDEOS", "30"))

def load(): return json.load(open(NEWS))
def save(d):
    json.dump(d, open(NEWS, "w"), indent=2); open(NEWS, "a").write("\n")

def pull(site):
    site = site.rstrip("/")
    os.makedirs(VDIR, exist_ok=True)
    d = load(); got = miss = 0
    for s in d["items"]:
        if not s.get("video"): continue
        ok = True
        for key in ("video", "poster", "thumb", "vvideo", "vposter"):
            rel = s.get(key)
            if not rel: continue
            dst = os.path.join("public", rel)
            if os.path.exists(dst): continue
            try:
                req = urllib.request.Request(f"{site}/{rel}", headers={"User-Agent": "autoshorts-sync"})
                with urllib.request.urlopen(req, timeout=60) as r, open(dst + ".part", "wb") as f:
                    f.write(r.read())
                os.replace(dst + ".part", dst)
            except Exception as e:
                ok = False; print(f"  could not fetch {rel}: {e}")
        if ok: got += 1
        else:
            miss += 1
            for k in ("video", "poster", "thumb", "vvideo", "vposter", "videoDur"): s.pop(k, None)
    save(d)
    print(f"pull: {got} videos restored, {miss} will be re-rendered")

def prune():
    d = load()
    keep_ids = set()
    for i, s in enumerate(d["items"]):
        if i < KEEP and s.get("video"): keep_ids.add(s["id"])
        elif i >= KEEP:
            for k in ("video", "poster", "thumb", "vvideo", "vposter", "videoDur"): s.pop(k, None)
    save(d)
    removed = 0
    if os.path.isdir(VDIR):
        for f in os.listdir(VDIR):
            if os.path.splitext(f)[0].removesuffix("-thumb").removesuffix("-vertical") not in keep_ids:
                os.remove(os.path.join(VDIR, f)); removed += 1
    print(f"prune: kept {len(keep_ids)} videos, removed {removed} files")

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "pull": pull(sys.argv[2])
    elif cmd == "prune": prune()
    else: print(__doc__); sys.exit(1)
