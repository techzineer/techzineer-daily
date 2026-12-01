#!/usr/bin/env python3
"""
TechZineer Daily video maker: turns one story into a 1280x720 news report.
An original animated AI anchor ("Ava") reads the story with a free,
open-source voice (Kokoro), with lip movement matched to the audio,
a headline panel, live captions and a news ticker.

  python3 scripts/make_video.py --news public/news.json --id <story-id> --out public/videos
  python3 scripts/make_video.py --news public/news.json --all --out public/videos

Needs: ffmpeg, pip install kokoro-onnx soundfile cairosvg pillow numpy,
and the Kokoro model files (see README) in $KOKORO_DIR (default: ./tts).
Everything is free and runs offline.
"""
import argparse, json, math, os, re, subprocess, sys, textwrap
from datetime import datetime
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1280, 720, 30
SR = 24000
VOICE = os.environ.get("AUTOSHORTS_VOICE", "af_heart")
KOKORO_DIR = os.environ.get("KOKORO_DIR", os.path.join(os.path.dirname(__file__), "..", "tts"))

GREEN = (61, 214, 140)
BG = (11, 15, 20)
INK = (238, 242, 247)
MUTED = (147, 161, 179)

CAT_STYLE = {
  "Events": (("#7c3aed", "#2e1065"), "cal"), "PLCs & Controls": (("#0ea5e9", "#0c2a4a"), "chip"),
  "Electrical & Power": (("#f59e0b", "#4a2a05"), "bolt"), "Robotics": (("#ef4444", "#450a0a"), "robot"),
  "Business": (("#64748b", "#111827"), "chart"), "Drives & Motors": (("#22c55e", "#052e16"), "motor"),
  "AI & Software": (("#ec4899", "#3b0a24"), "spark"), "Products": (("#14b8a6", "#042f2e"), "box"),
  "Cybersecurity": (("#6366f1", "#1e1b4b"), "shield"),
}
ICONS = {
  "cal": '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.5" fill="#fff"/>',
  "chip": '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  "bolt": '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  "robot": '<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16.5h6M2 12v4M22 12v4"/><circle cx="12" cy="3" r="1"/>',
  "chart": '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-7"/><path d="M17 7h3v3"/>',
  "motor": '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/><circle cx="12" cy="12" r="7.5"/>',
  "spark": '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  "box": '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  "shield": '<path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z"/><path d="m9 12 2 2 4-4"/>',
}

def font(weight, size):
    names = {"reg": "FiraSans-Regular.ttf", "med": "FiraSans-Medium.ttf", "semi": "FiraSans-SemiBold.ttf",
             "bold": "FiraSans-Bold.ttf", "black": "FiraSans-Bold.ttf", "plate": "ArchivoBlack-Regular.ttf"}
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts", names[weight])
    if os.path.exists(p): return ImageFont.truetype(p, size)
    return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if weight in ("bold", "black", "semi", "plate") else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", size)

def hexrgb(h): h = h.lstrip("#"); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))
def ease(t): t = max(0.0, min(1.0, t)); return 1 - (1 - t) ** 3

# ---------------------------------------------------------------- speech
def tts_clean(s):
    s = s.replace("TechZineer", "Techzineer")       # one word, read naturally (option A, chosen by ear)
    s = s.replace("—", ", ").replace("–", " to ").replace("&", " and ").replace("’", "'")
    s = re.sub(r"€\s?([\d.]+)\s?(billion|million|B|M)\b", lambda m: f"{m.group(1)} {'billion' if m.group(2) in ('billion','B') else 'million'} euros", s)
    s = re.sub(r"(?:US)?\$\s?([\d.]+)\s?(billion|million|B|M)\b", lambda m: f"{m.group(1)} {'billion' if m.group(2) in ('billion','B') else 'million'} US dollars", s)
    s = re.sub(r"JPY\s?([\d.]+)\s?billion", r"\1 billion yen", s)
    s = re.sub(r"\bQ([1-4])\b", lambda m: ["first","second","third","fourth"][int(m.group(1))-1] + " quarter", s)
    s = re.sub(r"(\d+)\s?%", r"\1 percent", s)
    s = re.sub(r"\bIT/OT\b", "I T and O T", s)
    s = re.sub(r"\bOT\b", "O T", s)
    s = re.sub(r"\bSP 800-82r4\b|\bSP 800-82 Revision 4\b", "S P 800-82, revision 4", s)
    s = re.sub(r"\bS7-1200\b", "S7 twelve hundred", s)
    s = re.sub(r"\bMCC\b", "M C C", s)
    s = re.sub(r"\bEBITA\b", "EBITA", s)
    s = re.sub(r"(\d),(\d{3})", r"\1\2", s)
    s = s.replace("~", "about ").replace("+", " plus").replace("/", " and ")
    s = s.replace("'", "'")
    return re.sub(r"\s+", " ", s).strip()

BRAND = "TechZineer Daily"
INTRO_LINE = "Here's your TechZineer Daily brief."
OUTRO_LINE = "Swipe for the next story on TechZineer Daily."
OLD_INTRO, OLD_OUTRO = INTRO_LINE, OUTRO_LINE     # lines in the existing videos (used when re-recording them)

def split_sentences(text):
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9'\"(])", text.strip())
    return [p.strip() for p in parts if p.strip()]

# Voice engine. Default "chatterbox": a free open-source, human-like voice (Chatterbox Turbo, MIT licence),
# matched to Ava's tone with scripts/voice_ref_ava.wav. "kokoro" is the faster, more robotic fallback.
ENGINE = os.environ.get("AUTOSHORTS_TTS", "chatterbox")
VOICE_REF = os.environ.get("AUTOSHORTS_VOICE_REF", os.path.join(os.path.dirname(os.path.abspath(__file__)), "voice_ref_ava.wav"))
_kokoro = None
_cbx = None
def _synth_kokoro(text):
    global _kokoro
    if _kokoro is None:
        from kokoro_onnx import Kokoro
        _kokoro = Kokoro(os.path.join(KOKORO_DIR, "kokoro-v1.0.onnx"), os.path.join(KOKORO_DIR, "voices-v1.0.bin"))
    samples, sr = _kokoro.create(tts_clean(text), voice=VOICE, speed=1.04, lang="en-us")
    assert sr == SR
    return np.asarray(samples, dtype=np.float32)

def _synth_chatterbox(text):
    global _cbx
    import torch
    if _cbx is None:
        os.environ.setdefault("TQDM_DISABLE", "1")
        torch.set_num_threads(int(os.environ.get("TTS_THREADS", os.cpu_count() or 2)))
        from chatterbox.tts_turbo import ChatterboxTurboTTS
        _cbx = ChatterboxTurboTTS.from_pretrained(device="cpu")
        _cbx.prepare_conditionals(VOICE_REF, norm_loudness=False)
    with torch.inference_mode():
        w = _cbx.generate(tts_clean(text)).squeeze().cpu().numpy().astype(np.float32)
    if _cbx.sr != SR:
        import torchaudio
        w = torchaudio.functional.resample(torch.from_numpy(w), _cbx.sr, SR).numpy()
    peak = float(np.abs(w).max()) or 1.0
    return (w / peak * 0.8).astype(np.float32)   # even loudness sentence to sentence

def synth(text):
    global ENGINE
    if ENGINE == "chatterbox":
        try:
            return _synth_chatterbox(text)
        except ImportError:
            print("Chatterbox not installed; using Kokoro voice", file=sys.stderr); ENGINE = "kokoro"
    return _synth_kokoro(text)

def build_audio(story):
    """Returns full audio, list of caption segments (start, end, text), why_start time."""
    intro_pad = 1.7
    lines = [("intro", INTRO_LINE)]
    lines += [("body", s) for s in split_sentences(story["body"])]
    if story.get("why"): lines.append(("why", "Why it matters: " + story["why"]))
    lines.append(("outro", OUTRO_LINE))
    chunks, segs, t = [np.zeros(int(intro_pad * SR), np.float32)], [], intro_pad
    why_start = None; outro_start = None
    for kind, text in lines:
        a = synth(text)
        # trim leading/trailing near-silence for tighter pacing
        nz = np.where(np.abs(a) > 0.01)[0]
        if len(nz): a = a[max(0, nz[0] - 600): nz[-1] + 1200]
        dur = len(a) / SR
        if kind == "why": why_start = t
        if kind == "outro": outro_start = t
        if kind != "outro":
            for (cs, ce, ct) in caption_chunks(text, t, t + dur): segs.append((cs, ce, ct))
        chunks.append(a); t += dur
        gap = 0.32 if kind != "intro" else 0.25
        chunks.append(np.zeros(int(gap * SR), np.float32)); t += gap
    chunks.append(np.zeros(int(1.6 * SR), np.float32)); t += 1.6
    audio = np.concatenate(chunks)
    return audio, segs, why_start, outro_start

def caption_chunks(text, t0, t1, max_words=10):
    words = text.split()
    pieces, cur = [], []
    for w in words:
        cur.append(w)
        if (len(cur) >= max_words) or (len(cur) >= 5 and re.search(r"[,;:]$", w)):
            pieces.append(" ".join(cur)); cur = []
    if cur:
        if pieces and len(cur) <= 2: pieces[-1] += " " + " ".join(cur)
        else: pieces.append(" ".join(cur))
    total = sum(len(p) for p in pieces) or 1
    out, t = [], t0
    for p in pieces:
        d = (t1 - t0) * len(p) / total
        out.append((t, t + d, p)); t += d
    return out

def mouth_levels(audio, n_frames):
    """Mouth shape per frame from loudness, scaled to this voice so any voice looks natural."""
    hop = SR // FPS
    rms = np.array([float(np.sqrt(np.mean(audio[i*hop:(i+1)*hop] ** 2))) if len(audio[i*hop:(i+1)*hop]) else 0.0 for i in range(n_frames)])
    env = np.zeros_like(rms); e = 0.0
    for i, r in enumerate(rms): e = max(r, e * 0.55); env[i] = e
    quiet = max(0.01, env.max() * 0.08)
    speech = env[env > quiet]
    if len(speech) < 10: return np.zeros(n_frames, np.int8)
    t1, t2 = np.percentile(speech, [30, 85])
    lv = np.where(env < quiet, 0, np.where(env < t1, 1, np.where(env < t2, 2, 3)))
    # brief closures between syllables so it doesn't look like constant chatter
    for i in range(1, n_frames - 1):
        if lv[i] >= 1 and env[i] < env[i-1] * 0.6 and env[i] < env[i+1] * 0.6: lv[i] = 1
    return lv.astype(np.int8)

# ---------------------------------------------------------------- anchor ("Ava", an original character)
S = 2  # supersample
def _anchor_parts():
    cw, ch = 520, 560
    skin, skin_d = (198, 140, 108), (176, 118, 90)
    hair = (38, 26, 22)
    blazer, blazer_d = (24, 92, 86), (16, 66, 62)

    def canvas(): return Image.new("RGBA", (cw * S, ch * S), (0, 0, 0, 0))

    body = canvas(); d = ImageDraw.Draw(body)
    d.rounded_rectangle([230*S, 300*S, 290*S, 420*S], radius=20*S, fill=skin_d)            # neck
    d.ellipse([60*S, 380*S, 460*S, 760*S], fill=blazer)                                      # shoulders
    d.polygon([(205*S, 392*S), (315*S, 392*S), (260*S, 500*S)], fill=(240, 244, 248))        # shirt V
    d.polygon([(205*S, 392*S), (260*S, 500*S), (232*S, 520*S), (178*S, 410*S)], fill=blazer_d)  # lapels
    d.polygon([(315*S, 392*S), (260*S, 500*S), (288*S, 520*S), (342*S, 410*S)], fill=blazer_d)
    d.chord([60*S, 380*S, 460*S, 760*S], 200, 250, fill=(34, 112, 104))
    d.ellipse([318*S, 452*S, 340*S, 474*S], fill=GREEN)                                     # brand pin
    d.ellipse([243*S, 410*S, 277*S, 426*S], fill=(230, 210, 120))                            # necklace bead
    body = body.resize((cw, ch), Image.LANCZOS)

    def head(eyes_open, mouth):
        im = canvas(); d = ImageDraw.Draw(im)
        d.ellipse([150*S, 70*S, 370*S, 350*S], fill=hair)                                     # hair back (bob)
        d.rounded_rectangle([150*S, 170*S, 370*S, 345*S], radius=40*S, fill=hair)
        d.ellipse([170*S, 205*S, 196*S, 255*S], fill=skin_d); d.ellipse([324*S, 205*S, 350*S, 255*S], fill=skin_d)  # ears
        d.ellipse([182*S, 100*S, 338*S, 320*S], fill=skin)                                    # face
        d.chord([172*S, 80*S, 352*S, 250*S], 180, 360, fill=hair)                             # top hair
        d.polygon([(185*S, 160*S), (250*S, 110*S), (300*S, 150*S), (240*S, 175*S)], fill=hair)  # side-swept fringe
        d.polygon([(300*S, 150*S), (338*S, 140*S), (340*S, 190*S)], fill=hair)
        d.arc([190*S, 92*S, 330*S, 200*S], 200, 260, fill=(70, 50, 42), width=6*S)
        # brows
        d.arc([208*S, 186*S, 246*S, 206*S], 200, 330, fill=hair, width=5*S); d.arc([274*S, 186*S, 312*S, 206*S], 210, 340, fill=hair, width=5*S)
        # eyes
        for cx in (227, 293):
            if eyes_open:
                d.ellipse([(cx-13)*S, 208*S, (cx+13)*S, 228*S], fill=(250, 250, 252))
                d.ellipse([(cx-7)*S, 210*S, (cx+7)*S, 226*S], fill=(52, 34, 26))
                d.ellipse([(cx-2)*S, 212*S, (cx+2)*S, 216*S], fill=(255, 255, 255))
                d.arc([(cx-14)*S, 206*S, (cx+14)*S, 230*S], 200, 340, fill=hair, width=3*S)
            else:
                d.arc([(cx-13)*S, 206*S, (cx+13)*S, 226*S], 10, 170, fill=hair, width=3*S)
        # nose, cheeks
        d.arc([248*S, 225*S, 272*S, 262*S], 30, 150, fill=skin_d, width=3*S)
        d.ellipse([200*S, 245*S, 228*S, 262*S], fill=(214, 140, 120)); d.ellipse([292*S, 245*S, 320*S, 262*S], fill=(214, 140, 120))
        # mouth
        lip = (164, 70, 72)
        if mouth == 0:
            d.arc([238*S, 262*S, 282*S, 290*S], 20, 160, fill=lip, width=4*S)
        else:
            h = {1: 5, 2: 9, 3: 13}[mouth]
            w = {1: 18, 2: 20, 3: 21}[mouth]
            d.ellipse([(260 - w)*S, (276 - h // 2)*S, (260 + w)*S, (276 + h)*S], fill=(110, 38, 44), outline=lip, width=3*S)
            if mouth >= 2: d.chord([(260 - w + 5)*S, (276 - h // 2 + 2)*S, (260 + w - 5)*S, (276 + h // 2)*S], 180, 360, fill=(245, 245, 245))
        return im.resize((cw, ch), Image.LANCZOS)

    heads = {(e, m): head(e, m) for e in (True, False) for m in range(4)}
    return body, heads

# ---------------------------------------------------------------- design tokens (match the app's "control panel" look)
ENCL = (217, 221, 216)      # RAL 7035 enclosure grey
DOOR = (247, 248, 245)      # panel door white
SLATE = (30, 38, 44)        # ink
STEEL = (93, 105, 112)
LINE = (196, 202, 195)
CAUTION = (246, 195, 36)
CAUTION_BG = (255, 244, 201)
BEZEL = (20, 26, 31)
CAT_LAMP = {"PLCs & Controls": "#2f6fde", "Drives & Motors": "#1e9e5a", "Robotics": "#d6403a", "AI & Software": "#7b4ddb",
            "Electrical & Power": "#e08a00", "Cybersecurity": "#3d4fb8", "Products": "#11928a", "Business": "#5d6970", "Events": "#c23c8c"}

def rounded(size, radius, fill, outline=None, width=0):
    im = Image.new("RGBA", size, (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=fill, outline=outline, width=width)
    return im

def shadow(size, radius, blur=18, alpha=70, offset=10):
    pad = blur * 3
    im = Image.new("RGBA", (size[0] + pad * 2, size[1] + pad * 2), (0, 0, 0, 0))
    ImageDraw.Draw(im).rounded_rectangle([pad, pad + offset, pad + size[0], pad + size[1] + offset], radius=radius, fill=(30, 38, 44, alpha))
    return im.filter(ImageFilter.GaussianBlur(blur)), pad

_BRANDS = None
def brand_tint(co):
    """Company logo colours (light, dark): brands.json, then looked-up colours in data/brand-colors.json; TechZineer blue otherwise."""
    global _BRANDS
    here = os.path.dirname(os.path.abspath(__file__))
    if _BRANDS is None:
        with open(os.path.join(here, "brands.json"), encoding="utf-8") as f: _BRANDS = json.load(f)
        try:
            with open(os.path.join(here, "..", "data", "brand-colors.json"), encoding="utf-8") as f: _BRANDS["learned"] = json.load(f).get("brands", {})
        except Exception: _BRANDS["learned"] = {}
    import unicodedata
    def norm(s):
        s = "".join(ch for ch in unicodedata.normalize("NFD", str(s or "").lower()) if not unicodedata.combining(ch))
        return " ".join("".join(ch if ch.isalnum() else " " for ch in s).split())
    c = norm(co)
    if c and c != "industry":
        for b in _BRANDS["brands"]:
            if any(norm(n) == c for n in b["names"]): return tuple(b["c"])
        for n, t in _BRANDS["learned"].items():
            if norm(n) == c and t: return tuple(t)
        for b in _BRANDS["brands"]:
            if any(c.startswith(norm(n) + " ") for n in b["names"]): return tuple(b["c"])
        return tuple(_BRANDS["unknown"])      # a company with no colour of its own
    return tuple(_BRANDS["default"])

def category_art(cat, w, h, seed, grad=None):
    (g0, g1), icon = CAT_STYLE.get(cat, CAT_STYLE["Business"])
    if grad: g0, g1 = grad
    import cairosvg, io, random
    rnd = random.Random(seed)
    circles = "".join(f'<circle cx="{rnd.random()*400:.0f}" cy="{rnd.random()*220:.0f}" r="{20+rnd.random()*70:.0f}" fill="#fff" opacity="{0.06+rnd.random()*0.12:.2f}"/>' for _ in range(7))
    lines = "".join(f'<path d="M0 {30+i*40+rnd.random()*10:.0f} H{80+rnd.random()*120:.0f} l20 20 H400" stroke="#fff" stroke-opacity=".12" stroke-width="2" fill="none"/>' for i in range(5))
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 220" width="{w}" height="{h}" preserveAspectRatio="xMidYMid slice">
      <defs><radialGradient id="g" cx="20%" cy="10%" r="120%"><stop offset="0" stop-color="{g0}"/><stop offset="1" stop-color="{g1}"/></radialGradient></defs>
      <rect width="400" height="220" fill="url(#g)"/>{lines}{circles}
      <g transform="translate(158 56) scale(3.5)" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">{ICONS[icon]}</g></svg>'''
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=w, output_height=h))).convert("RGBA")

def mark_tile(size):
    """Yellow brand tile with a lightning bolt (same as the app header)."""
    import cairosvg, io
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26" width="{size}" height="{size}">
      <rect width="26" height="26" rx="7" fill="#f6c324"/><rect y="22" width="26" height="4" rx="2" fill="#000" opacity=".12"/>
      <path d="M14.1 4.5 6.2 15h6.2l-1 6.6 8-10.6h-6.2z" fill="#1e262c"/></svg>'''
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=size, output_height=size))).convert("RGBA")

def wrap(draw, text, fnt, maxw):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=fnt) <= maxw: cur = t
        else:
            if cur: lines.append(cur)
            cur = w
    if cur: lines.append(cur)
    return lines

def enclosure_background():
    """Light cabinet grey with a faint brushed-metal texture."""
    rng = np.random.default_rng(7)
    cols = rng.normal(0, 2.2, W).astype(np.float32)
    arr = np.ones((H, W, 3), np.float32) * np.array(ENCL, np.float32)
    arr += cols[None, :, None]
    yy = np.linspace(0, 1, H)[:, None, None]
    arr += (1 - yy) * 6 - 3     # slightly lighter at the top
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))

def text_center(d, cx, y, txt, fnt, fill):
    w = d.textlength(txt, font=fnt); d.text((cx - w / 2, y), txt, font=fnt, fill=fill)

def plate_img(text, fnt, hexcol=None):
    """Nameplate with two screws, in the company's main brand colour (slate when unknown)."""
    tmp = ImageDraw.Draw(Image.new("RGB", (4, 4)))
    tw = int(tmp.textlength(text, font=fnt)); w, h = tw + 44, 34
    if hexcol:
        base = hexrgb(hexcol); top = tuple(min(255, int(v * 1.08 + 6)) for v in base); bot = tuple(int(v * .86) for v in base)
        lin = [(v / 255) / 12.92 if v / 255 <= .03928 else ((v / 255 + .055) / 1.055) ** 2.4 for v in base]
        L = .2126 * lin[0] + .7152 * lin[1] + .0722 * lin[2]
        ink, shade = ((17, 17, 17), (255, 255, 255, 90)) if (L + .05) / .05 > 1.05 / (L + .05) else ((255, 255, 255), (0, 0, 0, 150))
    else:
        top, bot, ink, shade = (58, 69, 76), (37, 46, 52), (232, 236, 233), (0, 0, 0, 160)
    im = Image.new("RGBA", (w, h + 2), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 1, w - 1, h], radius=5, fill=(255, 255, 255, 255))
    grad = Image.new("RGBA", (w, h), (0, 0, 0, 0)); gd = ImageDraw.Draw(grad)
    for y in range(h):
        k = y / h; c = tuple(int(a + (b - a) * k) for a, b in zip(top, bot))
        gd.line([(0, y), (w, y)], fill=c + (255,))
    m = Image.new("L", (w, h), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=5, fill=255)
    im.paste(grad, (0, 0), m)
    screw = tuple(int(v * .55 + 70) for v in bot)
    for sx in (8, w - 12):
        d.ellipse([sx, h / 2 - 2, sx + 5, h / 2 + 3], fill=screw)
    d.text((22, 5), text, font=fnt, fill=shade); d.text((22, 6), text, font=fnt, fill=ink)
    return im

def lamp_img(hexcol, on=True, size=18):
    c = hexrgb(hexcol); pad = 12
    im = Image.new("RGBA", (size + pad * 2, size + pad * 2), (0, 0, 0, 0))
    if on:
        g = Image.new("RGBA", im.size, (0, 0, 0, 0)); ImageDraw.Draw(g).ellipse([pad - 6, pad - 6, pad + size + 6, pad + size + 6], fill=c + (120,))
        im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(6)))
    d = ImageDraw.Draw(im)
    d.ellipse([pad, pad, pad + size, pad + size], fill=c if on else tuple(int(v * .5 + 150 * .5) for v in c))
    d.ellipse([pad + 4, pad + 3, pad + size * .55, pad + size * .45], fill=(255, 255, 255, 90))
    return im

# ---------------------------------------------------------------- audio reuse (restyle without re-recording the voice)
def _line_list(story, intro, outro):
    lines = [("intro", intro)] + [("body", x) for x in split_sentences(story["body"])]
    if story.get("why"): lines.append(("why", "Why it matters: " + story["why"]))
    lines.append(("outro", outro))
    return lines

def _spans(audio, lines):
    """Finds where each spoken line starts and ends, using the pauses between them."""
    hop = SR // 100
    rms = np.array([np.sqrt(np.mean(audio[i:i + hop] ** 2)) for i in range(0, len(audio) - hop, hop)])
    loud = rms > max(0.006, rms.max() * 0.03)
    idx = np.where(loud)[0]
    first, last = idx[idx > 120][0], idx[-1]
    gaps, run = [], None
    for k in range(first, last):
        if not loud[k]:
            run = k if run is None else run
        elif run is not None:
            if k - run >= 25: gaps.append((run, k))
            run = None
    need = len(lines) - 1
    if len(gaps) >= need:
        gaps = sorted(sorted(gaps, key=lambda g: g[1] - g[0], reverse=True)[:need])
        bounds = [first] + [g for pair in gaps for g in pair] + [last]
        return [(bounds[2 * i] / 100, bounds[2 * i + 1] / 100) for i in range(len(lines))]
    total = sum(len(t) for _, t in lines); t0 = first / 100; dur = (last - first) / 100; spans = []
    for _, t in lines:
        d = dur * len(t) / total; spans.append((t0, t0 + d)); t0 += d
    return spans

def _segments(lines, spans):
    segs, why_t, outro_t = [], None, None
    for (kind, text), (s_, e_) in zip(lines, spans):
        if kind == "why": why_t = s_
        if kind == "outro": outro_t = s_
        if kind != "outro": segs += caption_chunks(text, s_, e_)
    return segs, why_t, outro_t

def audio_from_video(path, story):
    """Reuses the voice from an earlier video. If it says the old app name, the opening and closing
    lines are re-recorded with the new name and spliced in, so the rest of the narration is untouched."""
    raw = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"])
    audio = np.frombuffer(raw, np.float32).copy()
    old_lines = _line_list(story, OLD_INTRO, OLD_OUTRO)
    spans = _spans(audio, old_lines)
    if os.environ.get("RELABEL", "0") == "1":     # set RELABEL=1 to re-record the opening and closing lines
        def clip(t0, t1): return audio[int(t0 * SR): int(t1 * SR)]
        def trim(a):
            nz = np.where(np.abs(a) > 0.01)[0]
            return a[max(0, nz[0] - 600): nz[-1] + 1200] if len(nz) else a
        middle = clip(spans[1][0] - 0.02, spans[-2][1] + 0.05)          # body + why, exactly as recorded
        peak = float(np.abs(middle).max()) or 1.0
        def match(a): return (a / (float(np.abs(a).max()) or 1.0) * peak).astype(np.float32)
        if not hasattr(audio_from_video, "_lines"):                     # record the two lines once per run
            audio_from_video._lines = (trim(synth(INTRO_LINE)), trim(synth(OUTRO_LINE)))
        intro, outro = (match(x) for x in audio_from_video._lines)
        z = lambda sec: np.zeros(int(sec * SR), np.float32)
        audio = np.concatenate([z(1.7), intro, z(0.32), middle, z(0.36), outro, z(1.6)])
        lines = _line_list(story, INTRO_LINE, OUTRO_LINE)
        spans = _spans(audio, lines)
        segs, why_t, outro_t = _segments(lines, spans)
        return audio, segs, why_t, outro_t
    segs, why_t, outro_t = _segments(old_lines, spans)
    return audio, segs, why_t, outro_t

# ---------------------------------------------------------------- render
def render(story, all_titles, out_dir, date_text=None, audio_src=None):
    os.makedirs(out_dir, exist_ok=True)
    sid = story["id"]
    if audio_src and os.path.exists(audio_src):
        audio, segs, why_t, outro_t = audio_from_video(audio_src, story)
    else:
        audio, segs, why_t, outro_t = build_audio(story)
    dur = len(audio) / SR
    n = int(math.ceil(dur * FPS))
    mouth = mouth_levels(audio, n)
    wav = os.path.join(out_dir, f".{sid}.wav")
    import soundfile as sf
    sf.write(wav, audio, SR)

    lamp_hex = CAT_LAMP.get(story["cat"], "#5d6970"); lamp_rgb = hexrgb(lamp_hex)
    tint = brand_tint(story.get("co")); tint_rgb = hexrgb(tint[0])      # company colours behind the report
    date_text = date_text or datetime.now().strftime("%a, %b %-d")
    f_word = font("plate", 30); f_read = font("semi", 18); f_head = font("bold", 35); f_cat = font("semi", 21)
    f_src = font("reg", 17); f_cap = font("semi", 27); f_tick = font("med", 18); f_plate = font("plate", 16)
    f_why_h = font("bold", 18); f_why = font("med", 25); f_strap = font("bold", 19); f_strap2 = font("reg", 15)

    # layout: two equal panels, 48 px margins and gutters
    M, G = 48, 48
    PW = (W - 2 * M - G) // 2            # 568
    PY, PH = 104, 444
    LX, RX = M, M + PW + G

    # ---------- static frame
    base = enclosure_background().convert("RGBA")
    d = ImageDraw.Draw(base)
    tile = mark_tile(44); base.alpha_composite(tile, (M, 30))
    d.text((M + 58, 33), "TechZineer", font=f_word, fill=SLATE)
    wx = M + 58 + int(d.textlength("TechZineer", font=f_word)) + 10; f_daily = font("bold", 17); dw = int(d.textlength("Daily", font=f_daily)) + 18
    d.rounded_rectangle([wx, 38, wx + dw, 66], radius=7, fill=CAUTION); d.text((wx + 9, 41), "Daily", font=f_daily, fill=SLATE)
    rw = int(d.textlength(date_text, font=f_read)) + 32
    base.alpha_composite(rounded((rw, 40), 9, BEZEL + (255,)), (W - M - rw, 32))
    d.text((W - M - rw + 16, 40), date_text, font=f_read, fill=(191, 236, 203))

    # left panel: presenter screen (bezel + category-tinted studio)
    for (x, w_) in ((LX, PW), (RX, PW)):
        sh, pad = shadow((w_, PH), 24); base.alpha_composite(sh, (x - pad, PY - pad))
    base.alpha_composite(rounded((PW, PH), 24, BEZEL + (255,)), (LX, PY))
    inner_w, inner_h = PW - 16, PH - 16
    yy, xx = np.mgrid[0:inner_h, 0:inner_w]
    glow = np.exp(-(((xx - inner_w / 2) / (inner_w * .55)) ** 2 + ((yy - inner_h * .35) / (inner_h * .6)) ** 2))[..., None]
    studio = (np.array((16, 22, 27), np.float32) * (1 - glow) + (np.array(tint_rgb, np.float32) * .62 + np.array((40, 52, 58)) * .38) * glow)
    studio = Image.fromarray(np.clip(studio, 0, 255).astype(np.uint8))   # RGB so the grid blends softly
    sd_ = ImageDraw.Draw(studio, "RGBA")
    for gx in range(24, inner_w, 48): sd_.line([(gx, 0), (gx, inner_h)], fill=(255, 255, 255, 14))
    for gy in range(24, inner_h, 48): sd_.line([(0, gy), (inner_w, gy)], fill=(255, 255, 255, 14))
    studio = studio.convert("RGBA")
    studio_mask = Image.new("L", (inner_w, inner_h), 0); ImageDraw.Draw(studio_mask).rounded_rectangle([0, 0, inner_w - 1, inner_h - 1], radius=17, fill=255)

    # right panel: door with category screen, lamp, nameplate, headline
    door = rounded((PW, PH), 24, DOOR + (255,), outline=(233, 235, 231, 255), width=1)
    dd = ImageDraw.Draw(door)
    art_w, art_h = PW - 28, 172
    door.alpha_composite(rounded((art_w, art_h), 16, BEZEL + (255,)), (14, 14))
    art = category_art(story["cat"], art_w - 12, art_h - 12, sid, grad=tint)
    am = Image.new("L", art.size, 0); ImageDraw.Draw(am).rounded_rectangle([0, 0, art.size[0] - 1, art.size[1] - 1], radius=11, fill=255)
    door.paste(art, (20, 20), am)
    door.alpha_composite(lamp_img(lamp_hex, True, 16), (24 - 12, 206 - 12))
    dd.text((48, 201), story["cat"], font=f_cat, fill=lamp_rgb)
    co = story.get("co") or ""
    if co and co != "Industry":
        pl = plate_img(co, f_plate, tint[0]); door.alpha_composite(pl, (PW - 24 - pl.size[0], 198))
    hl = wrap(dd, story["title"], f_head, PW - 52)[:4]
    hy = 248 + (3 - min(len(hl), 3)) * 0
    for i, line in enumerate(hl): dd.text((26, hy + i * 43), line, font=f_head, fill=SLATE)
    dd.line([(26, PH - 52), (PW - 26, PH - 52)], fill=LINE, width=1)
    dd.text((26, PH - 40), story.get("src", ""), font=f_src, fill=STEEL)
    base.alpha_composite(door, (RX, PY))

    # caution tag (slides over the headline area during "Why it matters")
    why_img = None
    if story.get("why"):
        ww, wh = PW - 28, PH - 52 - 196 - 12
        why_img = rounded((ww, wh), 14, CAUTION_BG + (255,), outline=(240, 215, 122, 255), width=2)
        wd = ImageDraw.Draw(why_img)
        stripe = Image.new("RGBA", (14, wh), CAUTION + (255,)); sdw = ImageDraw.Draw(stripe)
        for k in range(-wh, wh, 12): sdw.polygon([(0, k), (14, k - 14), (14, k - 8), (0, k + 6)], fill=(43, 39, 18, 255))
        smask = Image.new("L", (ww, wh), 0); ImageDraw.Draw(smask).rounded_rectangle([0, 0, ww - 1, wh - 1], radius=14, fill=255)
        st_full = Image.new("RGBA", (ww, wh), (0, 0, 0, 0)); st_full.paste(stripe, (0, 0))
        why_img.alpha_composite(Image.composite(st_full, Image.new("RGBA", (ww, wh), (0, 0, 0, 0)), smask))
        wd.text((32, 18), "Why it matters", font=f_why_h, fill=(122, 93, 0))
        for i, line in enumerate(wrap(wd, story["why"], f_why, ww - 56)[:4]): wd.text((32, 48 + i * 34), line, font=f_why, fill=(43, 39, 18))

    # ---------- left screen: TechZineer News "on air" panel with a voice-reactive sound wave
    def tz_logo():
        tl = mark_tile(54); fw = font("plate", 40); fn = font("bold", 20)
        tmp = ImageDraw.Draw(Image.new("RGB", (4, 4)))
        w1 = int(tmp.textlength("TechZineer", font=fw)); nw = int(tmp.textlength("Daily", font=fn)) + 22
        im = Image.new("RGBA", (54 + 14 + w1 + 12 + nw, 58), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
        im.alpha_composite(tl, (0, 2))
        d.text((68, 2), "TechZineer", font=fw, fill=(247, 248, 245))
        x = 68 + w1 + 12
        d.rounded_rectangle([x, 14, x + nw, 46], radius=8, fill=CAUTION); d.text((x + 11, 17), "Daily", font=fn, fill=SLATE)
        return im
    logo = tz_logo()
    panel_static = studio.copy(); pd_ = ImageDraw.Draw(panel_static)
    panel_static.alpha_composite(logo, ((inner_w - logo.size[0]) // 2, 74))
    def pill(text, fnt, dot=None, pad=14):
        tmp = ImageDraw.Draw(Image.new("RGB", (4, 4))); tw = int(tmp.textlength(text, font=fnt))
        w_ = tw + pad * 2 + (18 if dot else 0); im = rounded((w_, 32), 16, (0, 0, 0, 120)); d = ImageDraw.Draw(im)
        if dot: d.ellipse([pad, 11, pad + 10, 21], fill=dot)
        d.text((pad + (18 if dot else 0), 6), text, font=fnt, fill=(240, 243, 240)); return im
    cat_pill = pill(story["cat"], font("semi", 15), dot=lamp_rgb)
    panel_static.alpha_composite(cat_pill, (inner_w - 20 - cat_pill.size[0], 20))
    sub = "Industrial automation brief"; f_sub2 = font("med", 16)
    pd_.text(((inner_w - pd_.textlength(sub, font=f_sub2)) / 2, 318), sub, font=f_sub2, fill=(205, 214, 210))
    desk_h = 64
    desk = Image.new("RGBA", (inner_w, desk_h), DOOR + (255,)); ddk = ImageDraw.Draw(desk)
    ddk.rectangle([0, 0, inner_w, 4], fill=CAUTION)
    desk.alpha_composite(lamp_img("#1e9e5a", True, 12), (22 - 12, 34 - 6 - 12))
    ddk.text((48, 19), "TechZineer Daily", font=f_strap, fill=SLATE)
    ddk.text((inner_w - 22 - ddk.textlength("AI narrated", font=f_strap2), 22), "AI narrated", font=f_strap2, fill=STEEL)
    panel_static.alpha_composite(desk, (0, inner_h - desk_h))
    onair_off = pill("On air", font("semi", 15), dot=(120, 60, 60)); onair_on = pill("On air", font("semi", 15), dot=(255, 72, 64))

    # sound-wave data: 16 frequency bands per frame, mirrored into 31 symmetrical bars
    NB = 16; win = 2048; hann = np.hanning(win).astype(np.float32)
    freqs = np.fft.rfftfreq(win, 1 / SR); edges = np.geomspace(90, 5000, NB + 1)
    band_idx = [np.where((freqs >= edges[b]) & (freqs < edges[b + 1]))[0] for b in range(NB)]
    bands = np.zeros((n, NB), np.float32)
    for fi in range(n):
        c = int(fi * SR / FPS); seg = audio[max(0, c - win // 2): c + win // 2]
        if len(seg) < win: seg = np.pad(seg, (0, win - len(seg)))
        mag = np.abs(np.fft.rfft(seg * hann))
        bands[fi] = [np.log1p(mag[ix].mean() * 40) if len(ix) else 0 for ix in band_idx]
    ref = np.percentile(bands[bands.sum(1) > 0.5], 96, axis=0) if (bands.sum(1) > 0.5).any() else np.ones(NB)
    bands = np.clip(bands / np.maximum(ref, 1e-3), 0, 1)
    sm = np.zeros_like(bands)
    for fi in range(n):
        prev = sm[fi - 1] if fi else np.zeros(NB)
        sm[fi] = np.where(bands[fi] > prev, prev + (bands[fi] - prev) * 0.65, prev * 0.78)
    env = sm.mean(1)
    order = list(range(NB - 1, 0, -1)) + list(range(NB))      # high..low..high: tallest in the centre
    BW, BG_, CY, HMAX = 8, 6, 232, 66
    bx0 = (inner_w - (31 * BW + 30 * BG_)) // 2
    bar_cols = []
    for k in range(31):
        dist = abs(k - 15) / 15
        mix = 0.15 + 0.6 * dist
        bar_cols.append(tuple(int(255 * (1 - mix) + tint_rgb[j] * mix) for j in range(3)) + (255,))

    # ticker: inset rounded bar
    others = [t for t in all_titles if t != story["title"]][:8] or [story["title"]]
    tick_text = "     •     ".join(others) + "     •     "
    tmp = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    tlen = int(tmp.textlength(tick_text, font=f_tick)) + 1
    TY, TH = 650, 44
    lab_w = 118
    ticker = Image.new("RGB", (tlen * 2, TH), SLATE); td = ImageDraw.Draw(ticker)
    td.text((0, 11), tick_text, font=f_tick, fill=(214, 220, 216)); td.text((tlen, 11), tick_text, font=f_tick, fill=(214, 220, 216))
    tick_w = W - 2 * M - lab_w
    tick_mask = Image.new("L", (W - 2 * M, TH), 0); ImageDraw.Draw(tick_mask).rounded_rectangle([0, 0, W - 2 * M - 1, TH - 1], radius=12, fill=255)
    lab = Image.new("RGB", (lab_w, TH), CAUTION); ImageDraw.Draw(lab).text((22, 10), "Latest", font=font("plate", 19), fill=SLATE)

    blank_studio = studio.copy()

    def cap_at(t):
        for s, e, txt in segs:
            if s <= t < e: return txt
        return None

    ff = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
          "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-shortest", os.path.join(out_dir, f".{sid}.tmp.mp4")]
    proc = subprocess.Popen(ff, stdin=subprocess.PIPE)
    rng = np.random.default_rng(abs(hash(sid)) % (2 ** 32))
    blink = set(); f_ = int(FPS * 1.0)
    while f_ < n: blink.update({f_, f_ + 1, f_ + 2}); f_ += int(FPS * rng.uniform(2.4, 4.6))
    poster_frame = int(FPS * 4.2)
    cap_cache = {}
    intro_bg = enclosure_background().convert("RGBA")
    big_tile = mark_tile(150); f_intro = font("plate", 76); f_sub = font("med", 24)
    base_rgb = base.convert("RGB")

    for i in range(n):
        t = i / FPS
        if t < 1.7:                                     # ---- intro: tile + wordmark on the grey
            fr = intro_bg.copy(); d = ImageDraw.Draw(fr)
            k = ease(t / 0.6); sz = int(150 * (0.6 + 0.4 * k)); tl = big_tile.resize((sz, sz), Image.LANCZOS)
            fr.alpha_composite(tl, (W // 2 - sz // 2, 205 + (150 - sz) // 2))
            a = int(255 * ease((t - 0.3) / 0.5))
            txt = Image.new("RGBA", (W, 160), (0, 0, 0, 0)); xd = ImageDraw.Draw(txt)
            text_center(xd, W / 2, 0, "TechZineer Daily", f_intro, SLATE + (a,))
            text_center(xd, W / 2, 104, "Industrial automation news", f_sub, STEEL + (a,))
            fr.alpha_composite(txt, (0, 392))
            fr = fr.convert("RGB")
            if t > 1.4: fr = Image.blend(fr, base_rgb, (t - 1.4) / 0.3)
            proc.stdin.write(fr.tobytes()); continue

        fr = base.copy()
        # left screen: TechZineer News panel
        scr = panel_static.copy(); sdr = ImageDraw.Draw(scr)
        vals = sm[i]
        for k, bi in enumerate(order):
            v = vals[bi] * (1 - 0.25 * abs(k - 15) / 15)
            h = 4 + v * HMAX + 1.5 * math.sin(t * 3 + k * .5) * (env[i] < 0.05)
            x = bx0 + k * (BW + BG_)
            sdr.rounded_rectangle([x, CY - h, x + BW, CY + h], radius=4, fill=bar_cols[k])
        scr.alpha_composite(onair_on if env[i] > 0.08 else onair_off, (20, 20))
        fr.paste(scr, (LX + 8, PY + 8), studio_mask)
        # caution tag during "Why it matters"
        if why_img is not None and why_t and t >= why_t - 0.2 and (outro_t is None or t < outro_t + 0.3):
            kw = ease((t - why_t + 0.2) / 0.45)
            wi = why_img if kw >= 1 else Image.blend(Image.new("RGBA", why_img.size, (0, 0, 0, 0)), why_img, kw)
            fr.alpha_composite(wi, (RX + 14, PY + 196 + int((1 - kw) * 24)))
        # captions, centred between panels and ticker
        cap = cap_at(t)
        if cap:
            if cap not in cap_cache:
                cd = ImageDraw.Draw(Image.new("RGB", (10, 10)))
                lines = wrap(cd, cap, f_cap, 1040)[:2]
                bw_ = int(max(cd.textlength(l, font=f_cap) for l in lines)) + 48; bh_ = 20 + 36 * len(lines)
                ci = rounded((bw_, bh_), 14, SLATE + (240,)); cdd = ImageDraw.Draw(ci)
                for j, l in enumerate(lines): text_center(cdd, bw_ / 2, 9 + j * 36, l, f_cap, (255, 255, 255))
                cap_cache[cap] = ci
            ci = cap_cache[cap]
            fr.alpha_composite(ci, ((W - ci.size[0]) // 2, 599 - ci.size[1] // 2))
        # ticker
        off = int((t * 80) % tlen)
        strip = Image.new("RGB", (W - 2 * M, TH), SLATE)
        strip.paste(ticker.crop((off, 0, off + tick_w, TH)), (lab_w, 0)); strip.paste(lab, (0, 0))
        fr.paste(strip, (M, TY), tick_mask)
        fr = fr.convert("RGB")
        # outro card
        if outro_t and t > dur - 1.9:
            ko = ease((t - (dur - 1.9)) / 0.5)
            end = intro_bg.copy(); ed = ImageDraw.Draw(end)
            end.alpha_composite(mark_tile(120), (W // 2 - 60, 190))
            text_center(ed, W / 2, 350, "Read the full story", font("bold", 52), SLATE)
            text_center(ed, W / 2, 422, f"On TechZineer Daily, from {story.get('src', '')}", font("med", 24), STEEL)
            fr = Image.blend(fr, end.convert("RGB"), ko)
        if i == poster_frame:
            fr.save(os.path.join(out_dir, f"{sid}.jpg"), quality=84)
            th_h = int(inner_w * 9 / 16); ty0 = PY + 8 + 52
            fr.crop((LX + 8, ty0, LX + 8 + inner_w, ty0 + th_h)).resize((640, 360), Image.LANCZOS).save(os.path.join(out_dir, f"{sid}-thumb.jpg"), quality=84)
        proc.stdin.write(fr.tobytes())

    proc.stdin.close(); rc = proc.wait()
    os.remove(wav)
    if rc != 0: raise RuntimeError(f"ffmpeg failed for {sid}")
    os.replace(os.path.join(out_dir, f".{sid}.tmp.mp4"), os.path.join(out_dir, f"{sid}.mp4"))
    return round(dur, 1)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--news", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--id", action="append"); ap.add_argument("--all", action="store_true")
    ap.add_argument("--missing", action="store_true", help="only stories without a video yet")
    ap.add_argument("--max", type=int, default=999); ap.add_argument("--update-json", action="store_true")
    ap.add_argument("--reuse-audio", help="folder of earlier videos: restyle using their voice track instead of re-recording")
    a = ap.parse_args()
    data = json.load(open(a.news))
    items = data["items"]
    titles = [x["title"] for x in items]
    todo = [x for x in items if (a.all or a.missing or (a.id and x["id"] in a.id))]
    if a.missing:   # no video yet, or its video was made before the company's brand colour was known/changed
        keep = {x["id"] for x in items[:int(os.environ.get("KEEP_VIDEOS", "30"))]}   # only the newest stories keep videos on the site
        todo = [x for x in todo if x["id"] in keep]
        todo = [x for x in todo if not x.get("video")] + [x for x in todo if x.get("video") and x.get("videoTint") and x["videoTint"] != brand_tint(x.get("co"))[0]]
    todo = todo[:a.max]
    rel = os.path.relpath(a.out, os.path.dirname(os.path.abspath(a.news)))
    for s in todo:
        src = os.path.join(a.reuse_audio, s["id"] + ".mp4") if a.reuse_audio else None
        d = render(s, titles, a.out, audio_src=src)
        s["video"] = f"{rel}/{s['id']}.mp4"; s["poster"] = f"{rel}/{s['id']}.jpg"; s["thumb"] = f"{rel}/{s['id']}-thumb.jpg"; s["videoDur"] = d; s["videoTint"] = brand_tint(s.get("co"))[0]
        print(f"video  {d:>5}s  {s['id']}", flush=True)
        import gc; gc.collect()
        if a.update_json:
            json.dump(data, open(a.news, "w"), indent=2); open(a.news, "a").write("\n")

if __name__ == "__main__":
    main()
