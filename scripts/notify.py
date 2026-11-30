#!/usr/bin/env python3
"""Morning email: "N new stories are waiting for your approval", with a link to the Control room.

Sends at most one email a day, on the first robot run between 5 and 10 a.m. Toronto time, and only when
stories are waiting. Free: it uses your own Gmail through an "app password".

GitHub secrets it needs (if either is missing it does nothing):
  GMAIL_ADDRESS        the Gmail account that sends the email, e.g. techzineer@gmail.com
  GMAIL_APP_PASSWORD   a 16-letter app password from that Google account (not your normal password)
Optional:
  NOTIFY_TO            where to send it (default: the same Gmail address)
  NOTIFY_FORCE=1       send now whatever the time (for testing)
"""
import html, json, os, smtplib, ssl, sys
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


def main():
    sender = os.environ.get("GMAIL_ADDRESS", "").strip()
    pw = os.environ.get("GMAIL_APP_PASSWORD", "").replace(" ", "").strip()
    to = os.environ.get("NOTIFY_TO", "").strip() or sender
    if not sender or not pw:
        print("[notify] no email set up (GMAIL_ADDRESS / GMAIL_APP_PASSWORD secrets): skipping")
        return
    if load(CONFIG, {}).get("robot", {}).get("review") is False:
        print("[notify] review is switched off: no approval emails")
        return

    waiting = [s for s in load(PENDING, {}).get("items", []) if s.get("status", "waiting") == "waiting"]
    now = datetime.now(TZ)
    state = load(STATE, {})
    force = os.environ.get("NOTIFY_FORCE") == "1"
    if not waiting:
        print("[notify] nothing waiting")
        return
    if not force and not (5 <= now.hour < 10):
        print(f"[notify] {len(waiting)} waiting; the email goes out with the morning run (now {now:%H:%M} Toronto)")
        return
    if not force and state.get("lastDay") == now.date().isoformat():
        print("[notify] already emailed today")
        return

    n = len(waiting)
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
        return
    except Exception as e:
        print(f"[notify] email failed: {e}")
        return
    STATE.write_text(json.dumps({"lastDay": now.date().isoformat(), "lastSent": datetime.now(timezone.utc).isoformat(timespec="seconds"), "count": n}, indent=2) + "\n")
    print(f"[notify] emailed {to}: {n} stories waiting")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never break the robot over an email
        print(f"[notify] skipped: {e}")
    sys.exit(0)
