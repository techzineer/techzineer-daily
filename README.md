# TechZineer Daily v3: industrial automation news. Read it or watch it.

An installable news app in the style of Inshorts. Every story is a 60-word card, **and** a ~45-second landscape video report read by **Ava**, an original animated AI presenter.

Everything runs on free services:

| Job | Free tool |
|---|---|
| Find news | RSS feeds + Google News |
| Write 60-word summaries | **Cloudflare Workers AI** (free: 10,000 neurons a day on your Cloudflare account) |
| Ava's voice | **Chatterbox Turbo**, a free open-source, human-like AI voice (MIT licence) that runs on GitHub's computers. Kokoro is kept as a backup. |
| Make the videos | `scripts/make_video.py` (ffmpeg + Python) |
| Run it every 6 hours, post hourly | **GitHub Actions** (free and unlimited for public repos; private repos get 2,000 free minutes a month) |
| Host the app and videos | **Netlify** free plan |

```
public/                 the app (what gets hosted)
  index.html            Read/Watch modes, swipe cards, video player, bookmarks, share
  news.json             the stories
  videos/               one .mp4 + poster .jpg per story (lives on Netlify, not in git)
scripts/
  update-news.mjs       feeds → free AI summaries → news.json
  make_video.py         story → AI anchor video report
  sync_videos.py        keeps videos on Netlify only, keeps the newest 30
  feeds.json            ← edit to add or remove news sources
  fonts/                Inter font (open license) used in the videos
.github/workflows/update-news.yml   runs everything every 6 hours
```

---

## Go live (about 30 minutes, $0)

### 1. Put the first version online with Netlify Drop
1. Go to **app.netlify.com/drop** and sign up (free).
2. Drag the **`public`** folder onto the page. In a few seconds you get a link like `https://wonderful-name-123.netlify.app`.
3. Open it on your phone and try **Read** and **▶ Watch**. Rename the site under *Site configuration → Change site name* (e.g. `autoshorts.netlify.app`).

### 2. Put the code on GitHub
1. Make a free account at **github.com** → **New repository** → name it `techzineer-daily` → **Public** → Create. (Public keeps the robots free and unlimited. Your keys stay hidden in GitHub secrets either way. A Private repo works too, but its 2,000 free minutes a month only cover news every 12 hours: change `"17 */6 * * *"` to `"17 */12 * * *"` in `.github/workflows/update-news.yml`.)
2. Upload everything in this folder **except** `public/videos` (the videos already live on Netlify). Include the hidden `.github` folder. GitHub Desktop makes this easiest.

### 3. Connect GitHub to Netlify (3 secrets)
In your repo: **Settings → Secrets and variables → Actions → New repository secret**, then add these three:

| Name | Where to find the value |
|---|---|
| `SITE_URL` | Your Netlify link from step 1, e.g. `https://autoshorts.netlify.app` |
| `NETLIFY_SITE_ID` | Netlify → your site → *Site configuration* → **Site ID** |
| `NETLIFY_AUTH_TOKEN` | Netlify → your avatar → *User settings* → **Applications → Personal access tokens → New** |

No AI key is needed. The workflow uses GitHub's free AI models automatically.

### 4. Turn it on
Repo → **Actions** → enable workflows → **Update news + videos** → **Run workflow**.
Open the run to watch the log. You'll see feeds checked, stories added (`+`), videos rendered (`video 44.1s …`), and the deploy to Netlify. A run with new stories takes about 5–10 minutes.

After that it runs on its own every 6 hours.

---

## Editions: North America first, then India and Asia

The app has three editions: **North America**, **India** and **Asia**, plus **Global** stories that show in every edition. Readers pick theirs in Aa → Edition (the app guesses from the phone's time zone on first open).

- Right now only North America collects news (Canadian/US Google News plus Control Engineering, The Robot Report and Plant Engineering).
- To launch India: open `scripts/feeds.json` on GitHub, find `"in"`, change `"enabled": false` to `"enabled": true`, and commit. Do the same for `"asia"` when you're ready.
- You can add search topics or publisher feeds for any edition in the same file.

## Control room (admin dashboard)

Your private dashboard lives at `https://techzineer.com/admin/` (search engines are told not to list it).

**One-time setup (5 minutes)**
1. On GitHub: avatar → Settings → Developer settings → Fine-grained tokens → Generate new token.
2. Repository access: only your app's repository. Permissions: **Contents: Read and write** and **Actions: Read and write**. Set an expiry, e.g. 90 days.
3. Open the dashboard, tap **Connect**, enter `your-name/your-repo` and paste the token. It's stored only in that browser; tap Connect → Disconnect to wipe it.

**Two-step login (password + authenticator app)**
- techzineer.com/admin is guarded by a tiny Cloudflare Worker (`src/worker.js`, free plan). Only /admin runs through it; every other page is plain static files.
- One-time setup: open **techzineer.com/admin/__setup**, choose a password (12+ characters), scan the QR code with Google or Microsoft Authenticator, and add the three values it shows as **Secrets** in Cloudflare (Workers & Pages → techzineer → Settings → Variables and Secrets): `ADMIN_PASSWORD_HASH`, `ADMIN_TOTP_SECRET`, `ADMIN_SESSION_KEY`. Until then /admin stays closed.
- Devices stay signed in for 7 days. 5 wrong tries lock that network out for 15 minutes.
- Lost your phone or forgot the password: sign in to Cloudflare, delete the three ADMIN_ secrets, and run the setup page again. Changing only `ADMIN_SESSION_KEY` signs every device out.

**Approve news before it goes live (on by default)**
- New stories wait under **News to approve**. Tap ✓ Approve or ✕ Skip (tap a headline or summary to fix it), then **Publish**. Approved stories go live in about 5–10 minutes; skipped ones never come back; undecided ones expire after 3 days.
- Switch it off under **Robots & app → Review stories before they go live** to publish automatically again.
- **Phone icon:** open techzineer.com/admin in Safari → Share → **Add to Home Screen**. Connect once inside the icon (it keeps its own storage).
- **Morning phone alert (ntfy, free, no account):** install the ntfy app, subscribe to a long random channel name, and add the same name as a GitHub secret **`NTFY_TOPIC`**. Test it with Run workflow → tick "Send a test phone notification".
- **Morning email (optional):** the 5:17 a.m. (Toronto) run emails you when stories are waiting. Set up once: turn on 2-Step Verification for the Gmail account, create an app password at myaccount.google.com/apppasswords, then add two GitHub secrets: **`GMAIL_ADDRESS`** (e.g. techzineer@gmail.com) and **`GMAIL_APP_PASSWORD`** (the 16 letters). Optional **`NOTIFY_TO`** sends it to another address.

**Using it**
- **Remove** a story and pick a reason (Not relevant, Company request, Inaccurate, Duplicate, Other) with an optional note. Removed stories never come back.
- Tick "Also block all stories about…" to stop a company's news entirely, or add rules for companies, news sources or keywords in **Block rules**.
- Change a story's edition from the dropdown.
- **Takedown log** keeps the date, story, reason and note, as proof for companies.
- Tap **Publish changes**. The app updates in about 2–3 minutes (the workflow runs in "publish only" mode, so no new videos are made).

Without a connection the dashboard opens in read-only demo mode.

## Social media: approve once, posted everywhere

Every time the news robot runs, it writes a draft post for each new story: a caption for LinkedIn, Instagram, Facebook, TikTok and YouTube Shorts, plus a vertical 9:16 video for Reels, TikTok and Shorts. **Nothing is posted until you approve it** in the Control room.

**Daily use (Control room → Approvals)**
- Check the preview for each platform, edit any caption, and switch platforms on or off.
- Choose **Suggested times** (the best times you set per channel), **As soon as possible**, or **Pick a time**.
- Tap **Approve and schedule**, or **Reject**. Then lift the cover and press **Publish**.
- **Calendar** shows the next 7 days. Drag a post to another day (on a computer) or tap it to change the time or caption.
- **Overview** shows the production line, channel lamps, posts per day, and anything that needs you.
- The posting robot runs every hour and posts whatever is due. A post more than a day late is held back and flagged, so a backlog never floods your feeds.

**Lamps:** green = posts automatically, amber = you post with one tap, red = something failed, grey = off.

**TikTok and YouTube (one tap, by hand):** posting automatically needs those platforms to review your app, so for now they show **Post now** when it's time. On your iPhone, tap **Share video to the TikTok app** (or YouTube): the video and caption go straight into the app. Then tap **I've posted it**.

**Connect Facebook + Instagram (one key, about 15 minutes, free)**
1. In the Instagram app, switch your account to **Professional** (Business or Creator) and link it to your Facebook Page.
2. Go to **developers.facebook.com** → My Apps → **Create app** → choose **Business**. While the app stays in development mode it can post only to Pages and accounts you manage, which is all you need.
3. Open **Tools → Graph API Explorer**. Pick your app, then **Generate Access Token** with these permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `read_insights`, `business_management` (the insights ones let Analytics read views and likes).
4. Open **Tools → Access Token Debugger**, paste that token and press **Extend Access Token**. Copy the long-lived token.
5. Back in Graph API Explorer, paste the long-lived token and request `me/accounts`. Copy the `access_token` shown next to your Page. A Page token made this way doesn't expire.
6. In GitHub, go to repository → Settings → Secrets and variables → Actions → New secret: **`META_PAGE_TOKEN`** = that Page token.

**Connect LinkedIn (one key, about 10 minutes, free)**
1. Go to **linkedin.com/developers** → **Create app**. LinkedIn asks for a Company Page; a free "TechZineer Daily" page works.
2. Under **Products**, add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth → OAuth 2.0 tools**, create a token with the scopes `openid`, `profile` and `w_member_social`.
4. Add it as the GitHub secret **`LINKEDIN_TOKEN`**. It posts to your personal profile.
5. LinkedIn tokens last 60 days. When the LinkedIn lamp goes red, make a new token and replace the secret.

Posting as the TechZineer company page instead of your profile needs LinkedIn to approve your app for their Community Management API.

**Keys and privacy:** these keys live only in GitHub secrets. They never reach the app, the dashboard or your phone.

## Local first: Canadian news on top, plus a trade show calendar

**Country first, not country only.** The app works out the reader's country from the phone's time zone (no location permission) and shows that country's stories first, then the rest of North America, then global news. Readers can change it with the globe button: Canada, United States, Mexico, India or the rest of Asia. Stories tied to one country get a small label, such as 🇨🇦 Canada. The news robot tags each story's country and also searches Canadian sources (Canadian Manufacturing, Manufacturing AUTOMATION, Design Engineering, plus Google News for Ontario, Quebec, Alberta, BC, tariffs and CSA standards).

**Trade shows and events.** The app's **Events** tab and the website's **Events** page list upcoming automation, manufacturing, electrical and energy shows. Readers see shows in their own country first, then the rest of North America, then the world. The list starts with verified shows (CMTS, ADM Toronto, WMTS, Global Energy Show Canada, Automate, ProMat, Hannover Messe, automatica, SPS and more).
- Each news run, the robot looks for new events in the news. They wait in **Control room → Events** until you approve them. Approving needs the organizer's own website, not a news link.
- You can add your own events or remove any event there. Past events disappear by themselves.
- Dates can change, so every event links to the organizer's website.

## Website: www.techzineer.com

The news robot also builds the website on every run: a home page with today's briefing, video reels and the latest stories, plus one page per story with its video, our summary and a **Read the full story on (publisher)** button linking to the original. It also builds an About page with the editorial, copyright and takedown policy, a Privacy page, an RSS feed and a sitemap for Google. Social posts link to these story pages, so LinkedIn and Facebook show a proper preview card.

- **Addresses:** the website is at `/`, the app at `/app.html` (`/app` also works), and the Control room at `/admin/`.
- **Archive:** story pages stay online after a story drops out of the app (kept in `data/archive.json`). Removing a story in the Control room removes its page too.

**Connect your domain (free HTTPS, about 15 minutes plus DNS time)**
1. Netlify → your project → **Domain management → Add a domain** → `techzineer.com`. Add `www.techzineer.com` too and make **www** the primary domain.
2. Netlify shows the DNS records to add. At the company where you bought the domain, open its DNS settings and add exactly what Netlify shows: usually an **A record** for `@` and a **CNAME** for `www` pointing to your `….netlify.app` address. Or switch the domain's nameservers to Netlify DNS, which is the easiest option.
3. Wait for the check mark (minutes to a few hours). Netlify then turns on HTTPS by itself.
4. In GitHub secrets, change **`SITE_URL`** to `https://www.techzineer.com`.
5. Set up the email address `techzineer@gmail.com` (most domain sellers offer free email forwarding to your Gmail). It's the contact for corrections and takedown requests. To use another address, add a GitHub secret **`CONTACT_EMAIL`** and add `CONTACT_EMAIL: ${{ secrets.CONTACT_EMAIL }}` to the website step of the workflow.

**How the copyright risk is kept low**
- Summaries are written in our own words (the AI is told never to reuse more than 4 words in a row or copy headlines, and to use no quotes).
- Only our own videos and images appear. Publisher photos aren't shown and company logos are never used: brand colours only.
- Every story names its publisher and links to the original article.
- Clear "not affiliated" notes and a takedown process (About page, plus the Control room's Remove button).

This follows common news-aggregator practice but isn't legal advice. Consider a short check with a Canadian media lawyer before you run ads or sponsorships.

## Analytics, robots and app controls (Control room)

**Analytics tab:** views, likes, comments, shares and engagement for each platform over 7, 30 or 90 days, compared with the previous period. You also get top posts, best topics and companies, best hour to post (one tap copies these into your posting times), latest comments with a Reply link, and reader-app numbers.
- **Facebook and Instagram:** collected automatically every hour with the same `META_PAGE_TOKEN`.
- **YouTube:** collected automatically if you paste the Short's link when you tap "I've posted it" and add a free **`YOUTUBE_API_KEY`** secret. To get one: console.cloud.google.com → new project → enable "YouTube Data API v3" → Credentials → Create API key.
- **TikTok and LinkedIn:** tap a posted item in the Calendar and type the numbers from the app.
- **Your app:** make a free account at goatcounter.com (free for personal use) and enter its code under Robots & app → App analytics. Then create an API token in GoatCounter (Settings → API, with "Read statistics") and add it as the **`GOATCOUNTER_TOKEN`** secret. No cookies and no personal data are collected.

**Robots & app tab**
- **Fetch news now**, **Post due posts now** and **Republish the app** run the robots straight away.
- **Videos per news run** (0–8) and **Vertical videos** on or off.
- **Breaking news:** pins a story to the top of the app with a red Breaking badge for 6 hours to 2 days. You can also pin from App stories.
- **Message to readers:** a closable banner in the app (Info or Alert), with an optional link.
- **Editions and news sources:** switch North America, India or Asia on or off, and add or remove publisher feeds and Google News search topics.
- **Light or dark theme:** the sun/moon button at the top. Your choice is remembered on that device.

**Giving the Control room its own address (optional, more private)**
1. In Netlify, add a second project (Deploy manually works; it gets replaced).
2. Copy its **Project ID** into a GitHub secret named **`NETLIFY_ADMIN_SITE_ID`**.
3. Press **Fetch news now**. The Control room moves to the new address and is removed from the app's site.
4. Open the new address, tap Connect, and fill in **App address** (your app's link).

## Everyday changes

| I want to… | Do this |
|---|---|
| Add a news source | Edit `scripts/feeds.json` |
| More or fewer videos per run | Change `MAX_VIDEOS_PER_RUN` in the workflow (default 4, about 2–3 min each) |
| Keep more videos online | Add `KEEP_VIDEOS: "50"` under `env:` in the workflow (default 30) |
| Change Ava's voice | Replace `scripts/voice_ref_ava.wav` with a ~10-second clip of the voice you want (only use a voice you have the rights to, such as your own). Chatterbox copies its tone. |
| Use the faster, more robotic voice | Add `AUTOSHORTS_TTS: kokoro` under `env:` in the workflow |
| Remove a bad story | Edit `public/news.json` on GitHub, delete its `{ … }` block, then *Run workflow* |
| Re-make one video on your computer | `python3 scripts/make_video.py --news public/news.json --out public/videos --id <story-id> --update-json` |

## Limits of the free setup
- **Cloudflare Workers AI** has a free daily allowance (10,000 neurons, resets at midnight UTC; about 15-20 per story). On the Free plan, going over just pauses summaries until the next day: nothing is ever billed. (GitHub Models, used before, was retired by GitHub in July 2026.)
- **Netlify free** includes a monthly bandwidth allowance. Each video is about 1.3 MB, so that covers a lot of views for a new app. Check your usage in Netlify if it takes off.
- Ava is an animated character, not a photo-real human. That keeps it free and clearly labelled as an AI presenter.
- Summaries are rewritten by AI from the feed text and always link to the original article.

## Run on your computer (optional)
```bash
npm install
pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cpu
pip install -r scripts/requirements.txt                    # plus ffmpeg
mkdir tts && cd tts && curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx \
  && curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin && cd ..
npm run dry-run                                             # list new stories found
python3 scripts/make_video.py --news public/news.json --out public/videos --missing --update-json
npx serve public                                            # preview at localhost:3000
```

---

## Put the real app on your iPhone (free, for your own testing)

You need: your Dell laptop, your iPhone 12, a USB cable, and your free Apple ID.

1. **Build the app file:** GitHub repo → **Actions** → **Build iPhone app (for testing)** → **Run workflow**. Wait ~10–15 min. Open the finished run and download **TechZineerDaily-iPhone-app** (a zip containing `TechZineerDaily.ipa`). Unzip it.
2. **Install Apple's drivers on the Dell:** install **iTunes from apple.com** (the Microsoft Store version doesn't work with Sideloadly).
3. **Install Sideloadly** from **sideloadly.io** (free).
4. Plug in your iPhone, tap **Trust** on the phone. In Sideloadly, drag in `TechZineerDaily.ipa`, type your Apple ID, click **Start** and enter the code Apple sends you.
5. On the iPhone: **Settings → General → VPN & Device Management →** tap your Apple ID → **Trust**. Then turn on **Settings → Privacy & Security → Developer Mode** if asked and restart.
6. Open TechZineer Daily from your home screen.

Limits of the free route: the app stops opening after **7 days**. Plug in and press Start in Sideloadly again (your bookmarks are kept). You can have up to 3 such apps at once. For other testers (TestFlight) and the App Store you'll need Apple's $99 USD/year developer program.

The iPhone app loads your live site, so new stories and videos appear without reinstalling.

## Security
See **SECURITY.md**: what protects users, plus a short checklist for your accounts.

## Learn: your explainer videos

**Control room → Learn → Upload lesson.** Choose a video you made (MP4, MOV, M4V or WebM, up to 75 MB; export at 720p), give it a title, a short description and a topic.

What happens next, automatically:
1. The original goes to a temporary `upload-…` branch (so the main project stays small) and the robot starts.
2. The robot makes a website copy under 24 MB, a thumbnail and, for videos up to 3 minutes, a vertical 9:16 copy for YouTube Shorts and Reels. Finished files are kept on the `media` branch.
3. The lesson appears on **techzineer.com/learn** (each lesson gets its own page) and in the app's **Learn** tab. The Learn menu link and tab only show once there's at least one lesson.
4. A YouTube Shorts and LinkedIn draft waits in **Approvals**. YouTube is posted by hand from the draft (download the vertical video, copy the caption).

Edit titles, hide or remove lessons in the same screen and press **Publish**. Only upload videos you made yourself: no other channels' clips, logos, music or names.
