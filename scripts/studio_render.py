#!/usr/bin/env python3
"""TechZineer Video studio renderer: script (JSON) -> vertical 1080x1920 lesson video (MP4) + poster (JPG).

  python3 scripts/studio_render.py spec.json out.mp4 out.jpg

spec.json: {"title": "...", "topic": "...", "scenes": [{"title": "...", "say": "...", "visual": {"type": "...", ...}}]}

How it works:
  1. Voiceover per scene with the same free voice as the news videos (scripts/make_video.py: Chatterbox, Kokoro fallback).
  2. Scene timings come from the voice length; caption words get times inside each scene.
  3. scripts/studio/studio.html draws every frame (animated diagrams, transitions, captions) in a headless browser.
  4. ffmpeg joins the frames with the voice, soft whooshes on scene changes and a quiet synthesized music bed
     (made here from sine tones, so there are no copyright issues).
"""
import json, math, os, subprocess, sys, tempfile, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
FPS = 30
INTRO, OUTRO, GAP, LEAD = 1.6, 2.6, 0.25, 0.15


def log(*a): print("[studio]", *a, flush=True)


def voice_for(text):
    import make_video as mv            # reuse the news videos' voice engine
    a = mv.synth(text)
    return np.asarray(a, dtype=np.float32), mv.SR


def word_times(text, start, dur):
    words = text.split()
    if not words: return []
    weights = [len(w.strip(".,!?;:")) + 2 for w in words]
    tot = sum(weights); t = start; out = []
    for w, k in zip(words, weights):
        d = dur * k / tot
        out.append({"w": w, "s": round(t, 3), "e": round(t + d, 3)}); t += d
    return out


def whoosh(sr, length=0.45):
    n = int(sr * length); t = np.arange(n) / sr
    noise = np.random.default_rng(7).standard_normal(n).astype(np.float32)
    # band-limited sweep: simple moving average filters with a rising cutoff feel
    env = np.sin(np.pi * np.clip(t / length, 0, 1)) ** 2
    kernel = np.ones(24, dtype=np.float32) / 24
    smooth = np.convolve(noise, kernel, mode="same")
    return (smooth * env * 0.22).astype(np.float32)


def music_bed(sr, total):
    """Quiet ambient pad: slow chords from sine tones (copyright-free)."""
    n = int(sr * total); t = np.arange(n) / sr; out = np.zeros(n, dtype=np.float32)
    chords = [(220.0, 261.63, 329.63), (174.61, 220.0, 261.63), (196.0, 246.94, 293.66), (164.81, 207.65, 246.94)]
    seg = 4.0
    for i in range(int(total // seg) + 1):
        a, b = int(i * seg * sr), min(n, int((i + 1) * seg * sr) + int(0.6 * sr))
        if a >= n: break
        tt = t[a:b] - i * seg
        env = np.clip(tt / 1.2, 0, 1) * np.clip((seg + 0.6 - tt) / 1.2, 0, 1)
        for f in chords[i % len(chords)]:
            out[a:b] += (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt)) * env * 0.018
    fade = np.clip(t / 1.5, 0, 1) * np.clip((total - t) / 1.5, 0, 1)
    return (out * fade).astype(np.float32)


def chime(sr):
    n = int(sr * 1.2); t = np.arange(n) / sr
    return ((np.sin(2 * np.pi * 880 * t) * 0.5 + np.sin(2 * np.pi * 1318.5 * t) * 0.35) * np.exp(-t * 3.2) * 0.25).astype(np.float32)


def build(spec):
    scenes = [s for s in spec.get("scenes", []) if str(s.get("say", "")).strip()]
    if not scenes: raise SystemExit("script has no scenes")
    clips, sr = [], None
    for i, sc in enumerate(scenes):
        a, sr = voice_for(sc["say"]); clips.append(a)
        log(f"voice {i + 1}/{len(scenes)}: {len(a) / sr:.1f}s")
    t = INTRO
    for sc, a in zip(scenes, clips):
        dur = max(2.6, len(a) / sr + LEAD + 0.45)
        sc["start"], sc["dur"] = round(t, 3), round(dur, 3)
        sc["words"] = word_times(sc["say"], t + LEAD, len(a) / sr)
        t += dur + GAP
        sc["dur"] = round(dur + GAP, 3)
    total = t + OUTRO
    # mix audio
    n = int(sr * total) + sr
    mix = music_bed(sr, n / sr)
    sw = whoosh(sr)
    for sc, a in zip(scenes, clips):
        s0 = int(sc["start"] * sr)
        mix[s0:s0 + len(sw)] += sw[: max(0, min(len(sw), n - s0))]
        v0 = int((sc["start"] + LEAD) * sr)
        mix[v0:v0 + len(a)] += a[: max(0, min(len(a), n - v0))] * 0.95
    c = chime(sr); o0 = int((total - OUTRO + 0.1) * sr)
    mix[o0:o0 + len(c)] += c[: max(0, min(len(c), n - o0))]
    peak = float(np.abs(mix).max()) or 1.0
    mix = (mix / max(1.0, peak / 0.95))
    spec_out = {"title": spec.get("title", ""), "topic": spec.get("topic", "Basics"), "scenes": scenes,
                "intro": INTRO, "outro": OUTRO, "total": round(total, 3)}
    return spec_out, mix, sr


def write_wav(path, audio, sr):
    pcm = (np.clip(audio, -1, 1) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())


def render(spec, audio_path, out_mp4, out_jpg):
    from playwright.sync_api import sync_playwright
    total = spec["total"]; frames = int(math.ceil(total * FPS))
    tmp = out_mp4 + ".part.mp4"
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-",
                           "-i", audio_path, "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p",
                           "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", tmp], stdin=subprocess.PIPE)
    page_url = "file://" + os.path.join(HERE, "studio", "studio.html")
    poster_t = spec["scenes"][0]["start"] + min(2.0, spec["scenes"][0]["dur"] * 0.7)
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--disable-gpu", "--force-color-profile=srgb"])
        pg = b.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
        pg.goto(page_url); pg.evaluate("document.fonts.ready"); pg.evaluate("s => setup(s)", spec)
        for i in range(frames):
            t = i / FPS
            pg.evaluate(f"render({t:.4f})")
            img = pg.screenshot(type="jpeg", quality=88)
            ff.stdin.write(img)
            if abs(t - poster_t) < 0.5 / FPS: open(out_jpg, "wb").write(img)
            if i % (FPS * 10) == 0: log(f"frames {i}/{frames}")
        b.close()
    ff.stdin.close()
    if ff.wait() != 0: raise SystemExit("ffmpeg failed")
    os.replace(tmp, out_mp4)
    return total


def main():
    spec_path, out_mp4, out_jpg = sys.argv[1:4]
    spec = json.load(open(spec_path))
    spec_out, mix, sr = build(spec)
    with tempfile.TemporaryDirectory() as d:
        wav = os.path.join(d, "a.wav"); write_wav(wav, mix, sr)
        total = render(spec_out, wav, out_mp4, out_jpg)
    log(f"done: {out_mp4} ({total:.1f}s)")
    print(json.dumps({"dur": round(total, 1)}))


if __name__ == "__main__":
    main()
