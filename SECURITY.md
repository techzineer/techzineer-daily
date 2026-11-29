# TechZineer Daily security

Last full check: November 29, 2026.

## How the site is built (and why that keeps it safe)
- **Static pages only.** The website and app are plain files on Cloudflare. There is no server code, no database, no visitor accounts and no passwords, so there is nothing to break into on the site itself.
- **No secrets in the code.** All codes (GitHub, Meta, LinkedIn, Cloudflare) live only in GitHub → Settings → Secrets, which GitHub hides and also blanks out of robot logs.
- **Strict browser rules (security headers).** Only the site's own scripts can run, the site can't be put inside another site's frame, and the camera, microphone and location are switched off. Rules are in `hosting/_headers`.
- **Untrusted text is made harmless.** News feeds, AI summaries and social comments are cleaned by the robot and escaped again when shown. Only `https://` links are kept, and only the site's own video and image files are shown.
- **Minimal visitor counting.** GoatCounter counts page views if you switch it on: no cookies, no personal data, and it respects "Do Not Track".
- **No permissions on phones.** The app never asks for camera, microphone, location, contacts or photos.

## The Control room (techzineer.com/admin)
- Without your GitHub code it only shows demo data and can't change anything.
- Changes need a **fine-grained GitHub token** that works on this one repository only (Contents and Actions: read and write) and **expires** (90 days recommended). It stays in your browser on your own device.
- **Recommended extra lock:** put Cloudflare Access (free) in front of `/admin`, so the page itself asks for a code sent to techzineer@gmail.com before it opens.

## The repository is Public
The robots run free only on a public repository. That's fine: nothing in it is secret. Never commit a `.env` file or paste a code into any file. In GitHub → Settings → Code security, turn on **secret scanning**, **push protection** and **Dependabot alerts**.

## Your checklist (your accounts are the real target)
- [ ] Two-step verification on Gmail, GitHub, Cloudflare and Hostinger.
- [ ] A different strong password for each.
- [ ] Never paste codes or passwords into chats, emails or other AI tools.
- [ ] Type cloudflare.com, github.com and hostinger.com yourself; ignore emails asking you to log in.
- [ ] Renew the Control room token when it expires; delete old ones in GitHub → Settings → Developer settings.
- [ ] Merge Dependabot security updates when they appear.

## Before a big launch or taking sponsor money
A one-time review by a human developer or security tester.
