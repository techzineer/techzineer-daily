// TechZineer gatekeeper: two-step login (password + authenticator app code) in front of /admin.
// Everything else on techzineer.com is served straight from static files and never reaches this code.
//
// Secrets (Cloudflare dashboard > Workers > techzineer > Settings > Variables and Secrets, type "Secret"):
//   ADMIN_PASSWORD_HASH   made by the setup page (never the password itself)
//   ADMIN_TOTP_SECRET     the authenticator app's secret, made by the setup page
//   ADMIN_SESSION_KEY     random key that signs the login cookie (change it to log out every device)
// Until all three exist, /admin is closed and /admin/__setup shows the one-time setup page.
// Lost your phone? Sign in to Cloudflare, open /admin/__setup, and replace ADMIN_TOTP_SECRET (and the others).

import qrcode from "qrcode-generator";

const COOKIE = "tz_admin";
const SESSION_DAYS = 7;
const PBKDF2_ITER = 100000;              // Workers' maximum for PBKDF2
const MAX_FAILS = 5, LOCK_MIN = 15;      // 5 wrong tries => 15 minutes locked (per network address)
const OPEN = [/^\/admin\/manifest\.webmanifest$/, /^\/admin\/icon-\d+\.png$/];   // so "Add to Home Screen" works

const SEC_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains", "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow", "Cross-Origin-Opener-Policy": "same-origin"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith("/admin")) return env.ASSETS.fetch(request);
    if (OPEN.some(re => re.test(path))) return env.ASSETS.fetch(request);

    const NAMES = ["ADMIN_PASSWORD_HASH", "ADMIN_TOTP_SECRET", "ADMIN_SESSION_KEY"];
    const status = NAMES.map(n => [n, typeof env[n] === "string" && env[n].trim().length > 0]);
    const ready = status.every(([, ok]) => ok);
    if (path === "/admin/__setup") return ready ? page(alreadySetUp(), 200) : setup(request, status);
    if (!ready) return page(notSetUp(status), 503);

    if (path === "/admin/__logout") return new Response(null, { status: 303, headers: { Location: "/admin/__login", "Set-Cookie": `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, ...SEC_HEADERS } });
    if (path === "/admin/__login") return login(request, env, url);

    if (await validSession(request, env)) {
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set("Cache-Control", "no-store");
      out.headers.set("X-Robots-Tag", "noindex, nofollow");
      out.headers.set("X-Frame-Options", "DENY");
      return out;
    }
    if (request.method !== "GET") return new Response("Login required", { status: 401, headers: SEC_HEADERS });
    const next = path + url.search;
    return new Response(null, { status: 303, headers: { Location: "/admin/__login?next=" + encodeURIComponent(next), ...SEC_HEADERS } });
  }
};

/* ---------- login ---------- */
async function login(request, env, url) {
  const next = safeNext(url.searchParams.get("next"));
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (request.method === "GET") return page(loginForm(next, ""), 200);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: SEC_HEADERS });
  if (!sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });

  const fails = await getFails(ip);
  if (fails >= MAX_FAILS) return page(loginForm(next, `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`), 429);

  const form = await request.formData();
  const pw = String(form.get("password") || "").slice(0, 200);
  const code = String(form.get("code") || "").replace(/\s+/g, "");
  const pwOk = await checkPassword(pw, env.ADMIN_PASSWORD_HASH);
  const codeOk = /^\d{6}$/.test(code) && await checkTotp(code, env.ADMIN_TOTP_SECRET);
  if (!pwOk || !codeOk) {
    await setFails(ip, fails + 1);
    await new Promise(r => setTimeout(r, 800));
    const left = MAX_FAILS - fails - 1;
    return page(loginForm(next, left > 0 ? `Password or code is wrong. ${left} tr${left === 1 ? "y" : "ies"} left.` : `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`), 401);
  }
  await setFails(ip, 0);
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = `${exp}.${await hmac(env.ADMIN_SESSION_KEY, "session:" + exp)}`;
  return new Response(null, { status: 303, headers: {
    Location: next, ...SEC_HEADERS,
    "Set-Cookie": `${COOKIE}=${token}; Path=/admin; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`
  } });
}

async function validSession(request, env) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{10})\\.([a-f0-9]{64})`));
  if (!m) return false;
  if (+m[1] < Date.now() / 1000) return false;
  return safeEqual(m[2], await hmac(env.ADMIN_SESSION_KEY, "session:" + m[1]));
}

const safeNext = n => (typeof n === "string" && /^\/admin(\/[A-Za-z0-9._\-\/]*)?(\?[A-Za-z0-9=&._\-]*)?$/.test(n) && !n.startsWith("/admin/__")) ? n : "/admin/";
function sameOrigin(request, url) {
  const site = request.headers.get("Sec-Fetch-Site");             // set by the browser itself; pages can't fake it
  if (site) return site === "same-origin" || site === "none";
  const o = request.headers.get("Origin");
  if (o && o !== "null") return o === url.origin;
  const r = request.headers.get("Referer");
  return !r || r.startsWith(url.origin + "/");
}

/* failed tries, counted in Cloudflare's free cache (per data centre, per network address) */
const failKey = ip => new Request(`https://tz-login-fails.invalid/${encodeURIComponent(ip)}`);
async function getFails(ip) { try { const r = await caches.default.match(failKey(ip)); return r ? +(await r.text()) || 0 : 0; } catch { return 0; } }
async function setFails(ip, n) {
  try {
    if (!n) return void await caches.default.delete(failKey(ip));
    await caches.default.put(failKey(ip), new Response(String(n), { headers: { "Cache-Control": `max-age=${LOCK_MIN * 60}` } }));
  } catch {}
}

/* ---------- crypto ---------- */
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const unhex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
async function hmac(keyHex, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(keyHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
async function pbkdf2(pw, saltHex, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: iter }, key, 256));
}
async function hashPassword(pw) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2$${PBKDF2_ITER}$${salt}$${await pbkdf2(pw, salt, PBKDF2_ITER)}`;
}
async function checkPassword(pw, stored) {
  const [kind, iter, salt, want] = String(stored || "").split("$");
  if (kind !== "pbkdf2" || !pw) return false;
  return safeEqual(await pbkdf2(pw, salt, Math.min(+iter || PBKDF2_ITER, PBKDF2_ITER)), want);
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32encode(bytes) { let bits = "", out = ""; for (const b of bytes) bits += b.toString(2).padStart(8, "0"); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; }
function b32decode(s) {
  const clean = String(s || "").toUpperCase().replace(/[^A-Z2-7]/g, ""); let bits = "";
  for (const c of clean) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const out = new Uint8Array(Math.floor(bits.length / 8)); for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2); return out;
}
export async function totp(secretB32, step) {
  const key = await crypto.subtle.importKey("raw", b32decode(secretB32), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8); new DataView(msg).setUint32(4, step);
  new DataView(msg).setUint32(0, Math.floor(step / 2 ** 32));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
}
async function checkTotp(code, secret) {
  const now = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) if (safeEqual(await totp(secret, now + d), code)) return true;   // allows 30 s of clock drift
  return false;
}

/* ---------- one-time setup (only while the secrets are missing) ---------- */
async function setup(request, status) {
  if (request.method !== "POST") return page(secretStatus(status) + setupForm(""), 200);
  const url = new URL(request.url);
  if (!sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });
  const f = await request.formData();
  const pw = String(f.get("password") || ""), pw2 = String(f.get("password2") || "");
  if (pw.length < 12) return page(setupForm("Use at least 12 characters (a short sentence works well)."), 400);
  if (pw !== pw2) return page(setupForm("The two passwords don't match."), 400);
  const secret = b32encode(crypto.getRandomValues(new Uint8Array(20)));
  const hash = await hashPassword(pw);
  const sessionKey = hex(crypto.getRandomValues(new Uint8Array(32)));
  const uri = `otpauth://totp/TechZineer:Control%20room?secret=${secret}&issuer=TechZineer&algorithm=SHA1&digits=6&period=30`;
  const qr = qrcode(0, "M"); qr.addData(uri); qr.make();
  return page(setupResult(qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }), secret, hash, sessionKey), 200);
}

/* ---------- pages ---------- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function page(body, status) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>TechZineer Control room</title><style>
:root{color-scheme:light dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2b3238;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b2228;padding:20px}
.card{background:#f4f5f2;border-radius:16px;padding:26px 22px;width:100%;max-width:420px;box-shadow:0 10px 40px rgba(0,0,0,.35)}
.card.wide{max-width:640px}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 18px;font-weight:800;font-size:19px}
.tile{width:34px;height:34px;border-radius:9px;background:#f6c324;display:grid;place-items:center;font-size:19px}
h1{font-size:19px;margin:0 0 6px}p{margin:0 0 14px}small,.muted{color:#5b666e;font-size:13.5px}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 5px}
input{width:100%;font:inherit;font-size:17px;padding:12px;border:1.5px solid #c9cfc8;border-radius:10px;background:#fff;color:#1b2228}
input:focus{outline:3px solid #f6c324;border-color:#b98f00}
input.code{letter-spacing:.35em;font-size:24px;text-align:center;font-variant-numeric:tabular-nums}
button{margin-top:18px;width:100%;font:inherit;font-weight:700;font-size:17px;padding:13px;border:0;border-radius:10px;background:#f6c324;color:#14181c;cursor:pointer}
.err{background:#fbe9e7;border:1px solid #c8372d;color:#8e2219;padding:10px 12px;border-radius:10px;font-size:14.5px;margin:0 0 6px}
.qr{background:#fff;border-radius:12px;padding:8px;width:230px;margin:6px auto 10px}.qr svg{display:block;width:100%;height:auto}
code,.val{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;word-break:break-all}
.val{display:block;background:#fff;border:1px solid #c9cfc8;border-radius:8px;padding:9px 10px;margin:4px 0 12px;user-select:all}
ol{padding-left:20px}li{margin-bottom:10px}
@media (prefers-color-scheme:dark){.card{background:#1b2227;color:#e8ece9}input,.val{background:#0f1417;color:#e8ece9;border-color:#3a464e}small,.muted{color:#9aa6ad}.err{background:#3a1d1a;color:#ffb4a9}}
</style></head><body><main class="card ${body.includes('class="qr"') ? "wide" : ""}"><div class="brand"><span class="tile">⚡</span>TechZineer Control room</div>${body}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", ...SEC_HEADERS } });
}
const loginForm = (next, err) => `
<h1>Sign in</h1><p class="muted">Two steps: your password and the 6-digit code from your authenticator app.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__login?next=${encodeURIComponent(next)}" autocomplete="on">
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<label for="code">Code from your authenticator app</label><input id="code" class="code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required placeholder="123456">
<button>Sign in</button></form>
<p class="muted" style="margin-top:14px">Stays signed in on this device for ${SESSION_DAYS} days.</p>`;
const secretStatus = status => status.some(([, ok]) => ok) || true ? `<div style="background:#fff;border:1px solid #c9cfc8;border-radius:10px;padding:10px 12px;margin:0 0 16px;font-size:14px"><b>What Cloudflare can see right now</b>${status.map(([n, ok]) => `<div>${ok ? "✅" : "❌"} <code>${n}</code> ${ok ? "found" : "missing"}</div>`).join("")}<small>Names only; values are never shown. If you already added these, they're in the wrong place: they must be under Workers &amp; Pages → techzineer → Settings → <b>Variables and Secrets</b> (not Build variables), type Secret.</small></div>` : "";
const notSetUp = status => `<h1>Not set up yet</h1>${secretStatus(status)}<p>The Control room stays locked until all three are found.</p><p><a href="/admin/__setup">Open the one-time setup</a> (only if you haven't added the secrets yet)</p>`;
const alreadySetUp = () => `<h1>Already set up</h1><p>Two-step login is on. <a href="/admin/">Go to the Control room</a>.</p><p class="muted">To start over (for example after losing your phone), delete the three ADMIN_ secrets in Cloudflare, then open this page again.</p>`;
const setupForm = err => `
<h1>Set up two-step login</h1><p class="muted">Choose the password for your Control room. Use at least 12 characters; a short sentence is easy to remember and hard to guess. Don't reuse your Gmail or GitHub password.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__setup">
<label for="pw">New password</label><input id="pw" name="password" type="password" autocomplete="new-password" minlength="12" required autofocus>
<label for="pw2">Type it again</label><input id="pw2" name="password2" type="password" autocomplete="new-password" minlength="12" required>
<button>Next</button></form>
<p class="muted" style="margin-top:14px">Nothing is saved until you add the values from the next page to Cloudflare.</p>`;
const setupResult = (svg, secret, hash, key) => `
<h1>Almost done</h1>
<p><b>Keep this page open</b> until the last step. It's shown only once; refreshing makes new values.</p>
<ol>
<li><b>Scan this with your authenticator app</b> (Google Authenticator or Microsoft Authenticator: tap +, then scan a QR code).
<div class="qr">${svg}</div><small>Can't scan? Enter this key by hand, time-based:</small><span class="val">${esc(secret.replace(/(.{4})/g, "$1 ").trim())}</span></li>
<li><b>Add three secrets in Cloudflare.</b> Go to dash.cloudflare.com → Workers &amp; Pages → <b>techzineer</b> → Settings → Variables and Secrets → <b>+ Add</b>. For each one, choose type <b>Secret</b>, paste the name and value, then <b>Deploy</b>.
<label>Name: <code>ADMIN_PASSWORD_HASH</code></label><span class="val">${esc(hash)}</span>
<label>Name: <code>ADMIN_TOTP_SECRET</code></label><span class="val">${esc(secret)}</span>
<label>Name: <code>ADMIN_SESSION_KEY</code></label><span class="val">${esc(key)}</span></li>
<li>Open <a href="/admin/">techzineer.com/admin</a> and sign in with your password and the 6-digit code.</li>
</ol>
<p class="muted">Paste these values only into Cloudflare, never into a chat. The password hash can't be turned back into your password.</p>`;
