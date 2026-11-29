#!/usr/bin/env python3
"""
Makes a vertical 1080x1920 copy of each story video for Instagram Reels, TikTok,
YouTube Shorts and Facebook Reels. No new voice or rendering: the landscape report
sits in the middle, over a blurred copy of itself, with the headline above and the
brand below.

  python3 scripts/make_vertical.py --news public/news.json --missing --update-json
"""
import argparse, json, os, subprocess, sys, textwrap
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, "fonts")
W, H = 1080, 1920
INK, CAUTION, DOOR = (30, 38, 44), (246, 195, 36), (247, 248, 245)

def font(name, size):
    for n in (name, "FiraSans-Bold.ttf", "DejaVuSans-Bold.ttf"):
        for d in (FONTS, "/usr/share/fonts/truetype/dejavu"):
            p = os.path.join(d, n)
            if os.path.exists(p): return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def overlay(title, cat, path):
    """Transparent PNG with the headline band (top) and brand plate (bottom)."""
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    # top band
    d.rectangle([0, 0, W, 560], fill=(30, 38, 44, 235))
    d.rectangle([0, 552, W, 560], fill=CAUTION + (255,))
    f_cat = font("FiraSans-SemiBold.ttf", 34)
    tag = (cat or "Industry").strip()
    tw = d.textlength(tag, font=f_cat)
    d.rounded_rectangle([64, 96, 64 + tw + 36, 150], radius=10, fill=CAUTION + (255,))
    d.text((82, 103), tag, font=f_cat, fill=INK)
    f_t = font("ArchivoBlack-Regular.ttf", 60)
    lines = textwrap.wrap(title, 26)[:5]
    if len(lines) == 5: lines[-1] = lines[-1].rstrip(".,; ") + "…"
    size = 60 if len(lines) <= 4 else 52
    f_t = font("ArchivoBlack-Regular.ttf", size)
    y = 190
    for ln in lines:
        d.text((64, y), ln, font=f_t, fill=DOOR); y += int(size * 1.22)
    # bottom plate
    d.rectangle([0, H - 380, W, H], fill=(30, 38, 44, 235))
    d.rectangle([0, H - 380, W, H - 372], fill=CAUTION + (255,))
    d.rounded_rectangle([64, H - 300, 136, H - 228], radius=16, fill=CAUTION + (255,))
    d.polygon([(106, H - 292), (82, H - 258), (100, H - 258), (92, H - 236), (120, H - 272), (102, H - 272), (112, H - 292)], fill=INK)
    f_b = font("ArchivoBlack-Regular.ttf", 54)
    d.text((160, H - 296), "TechZineer", font=f_b, fill=DOOR)
    bw = d.textlength("TechZineer", font=f_b)
    f_p = font("FiraSans-Bold.ttf", 34)
    d.rounded_rectangle([170 + bw, H - 286, 170 + bw + 112, H - 236], radius=10, fill=CAUTION + (255,))
    d.text((186 + bw, H - 282), "Daily", font=f_p, fill=INK)
    f_s = font("FiraSans-Regular.ttf", 36)
    d.text((64, H - 190), "Industrial automation news in 60 seconds.", font=f_s, fill=(200, 206, 200))
    d.text((64, H - 140), "Full story in the TechZineer Daily app.", font=f_s, fill=(200, 206, 200))
    im.save(path)

def make(src, dst, title, cat):
    ov = dst + ".overlay.png"; tmp = dst[:-4] + ".part.mp4"
    overlay(title, cat, ov)
    fc = ("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2,eq=brightness=-0.18[bg];"
          "[0:v]scale=1080:-2[fg];[bg][fg]overlay=0:746[v];[v][1:v]overlay=0:0,format=yuv420p[out]")
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-i", ov, "-filter_complex", fc,
           "-map", "[out]", "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
           "-r", "30", "-c:a", "copy", "-movflags", "+faststart", tmp]
    try:
        subprocess.run(cmd, check=True); os.replace(tmp, dst)
    finally:
        for p in (ov, tmp):
            if os.path.exists(p): os.remove(p)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--news", default="public/news.json")
    ap.add_argument("--missing", action="store_true", help="only stories without a vertical video")
    ap.add_argument("--max", type=int, default=10)
    ap.add_argument("--update-json", action="store_true")
    a = ap.parse_args()
    root = os.path.dirname(os.path.abspath(a.news))
    d = json.load(open(a.news)); done = 0
    for s in d["items"]:
        if done >= a.max: break
        if not s.get("video"): continue
        dst_rel = s["video"][:-4] + "-vertical.mp4"
        src, dst = os.path.join(root, s["video"]), os.path.join(root, dst_rel)
        if a.missing and s.get("vvideo") and os.path.exists(dst): continue
        if not os.path.exists(src): continue
        print(f"vertical: {s['title'][:60]}"); make(src, dst, s["title"], s.get("cat"))
        s["vvideo"] = dst_rel; done += 1
    for s in d["items"]:                       # a still frame of each vertical video, for previews
        if not s.get("vvideo"): continue
        prel = s["vvideo"][:-4] + ".jpg"; ppath = os.path.join(root, prel)
        if not os.path.exists(ppath) and os.path.exists(os.path.join(root, s["vvideo"])):
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "4", "-i", os.path.join(root, s["vvideo"]),
                            "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", ppath], check=False)
        if os.path.exists(ppath): s["vposter"] = prel
    if a.update_json:
        json.dump(d, open(a.news, "w"), indent=2); open(a.news, "a").write("\n")
    print(f"vertical: {done} made")

if __name__ == "__main__":
    sys.exit(main())
