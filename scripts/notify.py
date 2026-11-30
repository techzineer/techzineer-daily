#!/usr/bin/env python3
"""Morning alert: "N new stories are waiting for your approval", with a link to the Control room.

Sends once a day after the early-morning robot run (about 4 a.m. Toronto). The phone alert is timed to
arrive at 5:30 a.m. (or straight away if the run finishes later). When nothing is waiting, the phone still
gets a quiet "No new stories this morning" so silence never leaves you guessing. Free. Two ways:

Phone notification (ntfy app, no account):
  NTFY_TOPIC           your secret channel name (long and random, e.g. tz-xxxxxxxxxxxxxxxxxxxxxx);
                       subscribe to the same name in the ntfy app
  NTFY_SERVER          optional, default https://ntfy.sh
Email (your own Gmail through an "app password"):
  GMAIL_ADDRESS        the Gmail account that sends the email, e.g. techzineer@gmail.com
  GMAIL_APP_PASSWORD   a 16-letter app password from that Google account (not your normal password)
  NOTIFY_TO            optional, where to send it (default: the same Gmail address)
Testing:
  NOTIFY_FORCE=1       send now whatever the time; NOTIFY_TEST=1 also sends when nothing is waiting
"""
import html, json, os, re, smtplib, ssl, sys, urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
PENDING = ROOT / "data" / "news-pending.json"
STATE = ROOT / "data" / "notify-state.json"
CONFIG = ROOT / "public" / "config.json"
TZ = ZoneInfo("America/Toronto")
ADMIN = (os.environ.get("SITE_URL") or "https://techzineer.com").rstrip("/") + "/admin/#news"


def load(p, d):
    try:
        return json.loads(p.read_text())
    except Exception:
        return d


def deliver_at(now):
    """5:30 a.m. Toronto today if that's still ahead, else now (None)."""
    target = now.replace(hour=5, minute=30, second=0, microsecond=0)
    return str(int(target.timestamp())) if now < target else None


def send_ntfy(topic, n, waiting, delay=None):
    server = (os.environ.get("NTFY_SERVER") or "https://ntfy.sh").rstrip("/")
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", topic) or not server.startswith("https://"):
        print("[notify] NTFY_TOPIC must be 8-64 letters, numbers, - or _ (and the server https)")
        return False
    heads = "\n".join(f"• {s.get('title', '')[:110]}" for s in waiting[:5]) + (f"\n…and {n - 5} more" if n > 5 else "")
    if n:
        payload = {"topic": topic, "title": f"{n} new stor{'y' if n == 1 else 'ies'} waiting for approval", "message": heads,
                   "click": ADMIN, "tags": ["newspaper"], "priority": 4,
                   "actions": [{"action": "view", "label": "Review and approve", "url": ADMIN, "clear": True}]}
    else:
        payload = {"topic": topic, "title": "No new stories this morning",
                   "message": "The robot checked the news and nothing new passed the filter. It checks again every 6 hours.",
                   "tags": ["zzz"], "priority": 2}
    if delay:
        payload["delay"] = delay
    req = urllib.request.Request(server + "/", data=json.dumps(payload).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "TechZineerBot/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            ok = 200 <= r.status < 300
    except Exception as e:
        print(f"[notify] phone notification failed: {e}")
        return False
    print("[notify] phone notification sent" if ok else "[notify] phone notification refused")
    return ok


def send_email(sender, pw, to, n, waiting):
    subject = f"TechZineer: {n} new stor{'y' if n == 1 else 'ies'} waiting for your approval"
    lines = [f"- {s.get('title', '')[:140]}  ({s.get('src', '')})" for s in waiting[:15]]
    text = (f"Good morning,\n\n{n} new stor{'y is' if n == 1 else 'ies are'} waiting. Nothing goes on techzineer.com until you approve.\n\n"
            + "\n".join(lines) + ("\n- ...and more" if n > 15 else "")
            + f"\n\nApprove or skip them here:\n{ADMIN}\n\nStories you don't decide on keep waiting for up to 3 days.\n")
    items = "".join(f"<li style='margin:0 0 8px'><b>{html.escape(s.get('title', '')[:140])}</b><br>"
                    f"<span style='color:#667'>{html.escape(s.get('cat', ''))} · {html.escape(s.get('src', ''))}</span></li>" for s in waiting[:15])
    body = f"""<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1b2228;max-width:560px">
<p>Good morning,</p>
<p><b>{n} new stor{'y is' if n == 1 else 'ies are'} waiting.</b> Nothing goes on techzineer.com until you approve.</p>
<ul style="padding-left:18px">{items}</ul>{'<p>…and more</p>' if n > 15 else ''}
<p><a href="{html.escape(ADMIN)}" style="display:inline-block;background:#f6c324;color:#14181c;padding:12px 20px;border-radius:8px;font-weight:bold;text-decoration:none">Review and approve</a></p>
<p style="color:#667;font-size:13px">Stories you don't decide on keep waiting for up to 3 days. Sent by your TechZineer robot.</p></div>"""
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = subject, f"TechZineer robot <{sender}>", to
    msg.set_content(text)
    msg.add_alternative(body, subtype="html")
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=30) as s:
            s.login(sender, pw)
            s.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        print("[notify] Gmail refused the login: check the GMAIL_APP_PASSWORD secret (it must be an app password)")
        return False
    except Exception as e:
        print(f"[notify] email failed: {e}")
        return False
    print(f"[notify] emailed {to}")
    return True


def main():
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    sender = os.environ.get("GMAIL_ADDRESS", "").strip()
    pw = os.environ.get("GMAIL_APP_PASSWORD", "").replace(" ", "").strip()
    to = os.environ.get("NOTIFY_TO", "").strip() or sender
    if not topic and not (sender and pw):
        print("[notify] no alerts set up (NTFY_TOPIC, or GMAIL_ADDRESS + GMAIL_APP_PASSWORD secrets): skipping")
        return
    test = os.environ.get("NOTIFY_TEST") == "1"
    force = test or os.environ.get("NOTIFY_FORCE") == "1"
    if not test and load(CONFIG, {}).get("robot", {}).get("review") is False:
        print("[notify] review is switched off: no approval alerts")
        return

    waiting = [s for s in load(PENDING, {}).get("items", []) if s.get("status", "waiting") == "waiting"]
    now = datetime.now(TZ)
    state = load(STATE, {})
    if not force and not (3 <= now.hour < 11):
        print(f"[notify] {len(waiting)} waiting; the alert goes out with the early-morning run (now {now:%H:%M} Toronto)")
        return
    if not force and state.get("lastDay") == now.date().isoformat():
        print("[notify] already sent today")
        return

    n = len(waiting)
    sent = False
    delay = None if force else deliver_at(now)
    if topic:
        sent = send_ntfy(topic, n, waiting, delay) or sent
        if sent and delay:
            print("[notify] phone alert scheduled for 5:30 a.m. Toronto")
    if sender and pw and (n or test):
        sent = send_email(sender, pw, to, n, waiting) or sent
    if sent and not test:
        STATE.write_text(json.dumps({"lastDay": now.date().isoformat(), "lastSent": datetime.now(timezone.utc).isoformat(timespec="seconds"), "count": n}, indent=2) + "\n")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never break the robot over an email
        print(f"[notify] skipped: {e}")
    sys.exit(0)
