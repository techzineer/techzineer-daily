// TechZineer gatekeeper: two-step login (password + authenticator app code) in front of /admin.
// Everything else on techzineer.com is served straight from static files and never reaches this code.
//
// First visit to /admin: choose a password, scan the QR code, type the 6-digit code. That's all; the
// settings are kept in a private Cloudflare KV store ("STORE", key "auth"), never in the public code.
// Start over (lost phone / forgot password): Cloudflare dashboard > Storage & databases > Workers KV >
// the techzineer store > delete the key "auth", then open /admin again.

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

    if (!env.STORE) return page(`<h1>Almost ready</h1><p>The login store is being created. Try again in a few minutes.</p>`, 503);
    const auth = await getAuth(env);
    if (!auth) return setup(request, env, url);
    if (path === "/admin/__logout") return new Response(null, { status: 303, headers: { Location: "/admin/__login", "Set-Cookie": `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, ...SEC_HEADERS } });
    if (path === "/admin/__login") return login(request, env, url, auth);
    if (path === "/admin/__setup") return Response.redirect(url.origin + "/admin/", 303);

    if (await validSession(request, auth)) {
      if (path.startsWith("/admin/__linkedin")) return linkedin(request, env, url);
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
async function getAuth(env) {
  try { const a = await env.STORE.get("auth", "json"); return a && a.hash && a.secret && a.key ? a : null; } catch { return null; }
}

async function login(request, env, url, auth) {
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
  const pwOk = await checkPassword(pw, auth.hash);
  const codeOk = /^\d{6}$/.test(code) && await checkTotp(code, auth.secret);
  if (!pwOk || !codeOk) {
    await setFails(ip, fails + 1);
    await new Promise(r => setTimeout(r, 800));
    const left = MAX_FAILS - fails - 1;
    return page(loginForm(next, left > 0 ? `Password or code is wrong. ${left} tr${left === 1 ? "y" : "ies"} left.` : `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`), 401);
  }
  await setFails(ip, 0);
  return signedIn(next, auth);
}
async function signedIn(next, auth) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = `${exp}.${await hmac(auth.key, "session:" + exp)}`;
  return new Response(null, { status: 303, headers: {
    Location: next, ...SEC_HEADERS,
    "Set-Cookie": `${COOKIE}=${token}; Path=/admin; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`
  } });
}

async function validSession(request, auth) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{10})\\.([a-f0-9]{64})`));
  if (!m) return false;
  if (+m[1] < Date.now() / 1000) return false;
  return safeEqual(m[2], await hmac(auth.key, "session:" + m[1]));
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

/* ---------- first-time setup: password, then QR code, then confirm with a 6-digit code ---------- */
async function setup(request, env, url) {
  if (request.method === "GET") return page(setupForm(""), 200);
  if (request.method !== "POST" || !sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await getFails(ip) >= MAX_FAILS) return page(setupForm(`Too many wrong codes. Wait ${LOCK_MIN} minutes and start again.`), 429);
  const f = await request.formData();

  if (f.get("step") === "confirm") {                     // step 2: check the code from the app, then save
    const nonce = ((request.headers.get("Cookie") || "").match(/(?:^|;\s*)tz_setup=([a-f0-9]{32})/) || [])[1];
    const pending = nonce ? await env.STORE.get("pending:" + nonce, "json") : null;
    if (!pending) return page(setupForm("That setup expired (10 minutes). Please start again."), 400);
    const code = String(f.get("code") || "").replace(/\s+/g, "");
    if (!/^\d{6}$/.test(code) || !(await checkTotp(code, pending.secret))) {
      await setFails(ip, (await getFails(ip)) + 1);
      return page(qrStep(pending.secret, "That code didn't match. Check the TechZineer entry in your app and type the code shown now."), 400);
    }
    if (await getAuth(env)) return Response.redirect(url.origin + "/admin/__login", 303);   // someone finished first
    const auth = { hash: pending.hash, secret: pending.secret, key: hex(crypto.getRandomValues(new Uint8Array(32))), createdAt: new Date().toISOString() };
    await env.STORE.put("auth", JSON.stringify(auth));
    await env.STORE.delete("pending:" + nonce);
    await setFails(ip, 0);
    const res = await signedIn("/admin/", auth);
    res.headers.append("Set-Cookie", "tz_setup=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    return res;
  }

  const pw = String(f.get("password") || ""), pw2 = String(f.get("password2") || "");   // step 1: password
  if (pw.length < 12) return page(setupForm("Use at least 12 characters (a short sentence works well)."), 400);
  if (pw !== pw2) return page(setupForm("The two passwords don't match."), 400);
  const secret = b32encode(crypto.getRandomValues(new Uint8Array(20)));
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  await env.STORE.put("pending:" + nonce, JSON.stringify({ hash: await hashPassword(pw), secret }), { expirationTtl: 600 });
  const res = page(qrStep(secret, ""), 200);
  res.headers.append("Set-Cookie", `tz_setup=${nonce}; Path=/admin; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
  return res;
}

function qrStep(secret, err) {
  const uri = `otpauth://totp/TechZineer:Control%20room?secret=${secret}&issuer=TechZineer&algorithm=SHA1&digits=6&period=30`;
  const qr = qrcode(0, "M"); qr.addData(uri); qr.make();
  return qrPage(qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }), secret, err);
}

/* ---------- LinkedIn connection (only reachable when signed in) ----------
   You paste your LinkedIn app's Client ID and Secret once; "Connect" opens LinkedIn's own approval page.
   LinkedIn sends back a posting-only key, kept in the private KV store ("linkedin"). The news robot reads
   it from there with the Cloudflare key it already has. Your LinkedIn password never comes here. */
const LI_SCOPES = "openid profile w_member_social";
const LI_HOST = "techzineer.com";
const liRedirect = url => (url.hostname === "127.0.0.1" || url.hostname === "localhost" ? url.origin : "https://" + LI_HOST) + "/admin/__linkedin/callback";
async function linkedin(request, env, url) {
  if (url.hostname !== LI_HOST && url.hostname.endsWith(LI_HOST) && request.method === "GET")   // www → plain address (LinkedIn needs one exact address)
    return Response.redirect("https://" + LI_HOST + url.pathname + url.search, 302);
  const sub = url.pathname.replace("/admin/__linkedin", "") || "/";
  const app = await env.STORE.get("linkedin_app", "json");
  const conn = await env.STORE.get("linkedin", "json");
  const back = (msg) => Response.redirect(url.origin + "/admin/__linkedin" + (msg ? "?m=" + encodeURIComponent(msg) : ""), 303);

  if (sub === "/status") {
    const days = conn ? Math.floor((conn.expiresAt - Date.now()) / 864e5) : null;
    return new Response(JSON.stringify({ app: !!app, connected: !!conn && days >= 0, name: conn?.name || "", daysLeft: days, connectedAt: conn?.connectedAt || "" }),
      { headers: { "Content-Type": "application/json", ...SEC_HEADERS } });
  }
  if (request.method === "POST") {
    if (!sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });
    const f = await request.formData();
    if (sub === "/app") {
      const id = String(f.get("client_id") || "").trim(), secret = String(f.get("client_secret") || "").trim();
      if (!/^[A-Za-z0-9]{8,40}$/.test(id) || !/^[A-Za-z0-9._=\-]{8,200}$/.test(secret)) return back("That Client ID or Secret doesn't look right. Copy them again from the Auth tab.");
      await env.STORE.put("linkedin_app", JSON.stringify({ id, secret, savedAt: new Date().toISOString() }));
      return back("App saved. Now tap Connect LinkedIn.");
    }
    if (sub === "/disconnect") { await env.STORE.delete("linkedin"); return back("Disconnected. The robot won't post to LinkedIn until you connect again."); }
    if (sub === "/forget-app") { await env.STORE.delete("linkedin_app"); await env.STORE.delete("linkedin"); return back("App details removed."); }
    return new Response("Not found", { status: 404, headers: SEC_HEADERS });
  }
  if (sub === "/connect") {
    if (!app) return back("Save your LinkedIn app details first.");
    const state = hex(crypto.getRandomValues(new Uint8Array(16)));
    const go = "https://www.linkedin.com/oauth/v2/authorization?" + new URLSearchParams({ response_type: "code", client_id: app.id, redirect_uri: liRedirect(url), state, scope: LI_SCOPES });
    return new Response(null, { status: 303, headers: { Location: go, ...SEC_HEADERS, "Set-Cookie": `tz_li_state=${state}; Path=/admin/__linkedin; Max-Age=600; HttpOnly; Secure; SameSite=Lax` } });
  }
  if (sub === "/callback") {
    const want = ((request.headers.get("Cookie") || "").match(/(?:^|;\s*)tz_li_state=([a-f0-9]{32})/) || [])[1];
    if (url.searchParams.get("error")) return back("LinkedIn said: " + (url.searchParams.get("error_description") || url.searchParams.get("error")).slice(0, 160));
    if (!want || url.searchParams.get("state") !== want || !app) return back("That connection attempt expired. Tap Connect LinkedIn again.");
    const tok = await fetch("https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: url.searchParams.get("code") || "", redirect_uri: liRedirect(url), client_id: app.id, client_secret: app.secret }) });
    const t = await tok.json().catch(() => ({}));
    if (!tok.ok || !t.access_token) return back("LinkedIn didn't give a key: " + String(t.error_description || t.error || tok.status).slice(0, 160));
    const me = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: "Bearer " + t.access_token } }).then(r => r.json()).catch(() => ({}));
    if (!me.sub) return back("Connected, but LinkedIn didn't say which account. Make sure the app has 'Sign In with LinkedIn using OpenID Connect'.");
    await env.STORE.put("linkedin", JSON.stringify({ token: t.access_token, expiresAt: Date.now() + (t.expires_in || 5184000) * 1000, author: "urn:li:person:" + me.sub, name: me.name || "", connectedAt: new Date().toISOString() }));
    const res = back(`Connected as ${me.name || "your LinkedIn account"}. The robot will post your approved LinkedIn posts at their times.`);
    return new Response(res.body, { status: 303, headers: { Location: res.headers.get("Location"), ...SEC_HEADERS, "Set-Cookie": "tz_li_state=; Path=/admin/__linkedin; Max-Age=0; HttpOnly; Secure; SameSite=Lax" } });
  }
  return page(liPage(url, app, conn, url.searchParams.get("m") || ""), 200);
}
function liPage(url, app, conn, msg) {
  const days = conn ? Math.floor((conn.expiresAt - Date.now()) / 864e5) : null;
  const state = conn && days >= 0 ? `<p class="ok">✅ Connected as <b>${esc(conn.name || "LinkedIn")}</b>. Renew in <b>${days} days</b> (LinkedIn keys last 60 days).</p>`
    : conn ? `<p class="err">The LinkedIn key has expired. Tap Connect LinkedIn to renew it.</p>` : app ? `<p class="muted">App saved. Not connected yet.</p>` : "";
  return `<h1>LinkedIn</h1>${msg ? `<p class="${/saved|Connected|Disconnected|removed/.test(msg) ? "ok" : "err"}" role="status">${esc(msg)}</p>` : ""}${state}
${app ? `<a class="btn" href="/admin/__linkedin/connect">${conn ? "Renew / reconnect LinkedIn" : "Connect LinkedIn"}</a>
<p class="muted" style="margin-top:10px">Opens LinkedIn's own page. Sign in as the TechZineer account and tap <b>Allow</b>. Your password stays with LinkedIn.</p>` : ""}
<details ${app ? "" : "open"} style="margin-top:18px"><summary><b>${app ? "Change LinkedIn app details" : "Step 1: your LinkedIn app details"}</b></summary>
<p class="muted">From developer.linkedin.com → My apps → your app → <b>Auth</b> tab. In the same tab, under <b>Authorized redirect URLs</b>, add:<br><span class="val">${esc(liRedirect(url))}</span></p>
<form method="post" action="/admin/__linkedin/app">
<label for="cid">Client ID</label><input id="cid" name="client_id" autocomplete="off" required>
<label for="cs">Primary Client Secret</label><input id="cs" name="client_secret" type="password" autocomplete="off" required>
<button>Save app details</button></form></details>
${conn ? `<form method="post" action="/admin/__linkedin/disconnect" style="margin-top:14px"><button class="ghost">Disconnect LinkedIn</button></form>` : ""}
<p style="margin-top:18px"><a href="/admin/">← Back to the Control room</a></p>`;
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
.ok{background:#e6f6ec;border:1px solid #2e8b57;color:#1d5e3a;padding:10px 12px;border-radius:10px;font-size:14.5px;margin:0 0 10px}
a.btn{display:block;text-align:center;margin-top:8px;font-weight:700;font-size:17px;padding:13px;border-radius:10px;background:#f6c324;color:#14181c;text-decoration:none}
button.ghost{background:transparent;border:1.5px solid #c8372d;color:#c8372d}
summary{cursor:pointer;margin:6px 0}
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
const setupForm = err => `
<h1>Set up your login</h1><p class="muted"><b>Step 1 of 2.</b> Choose a password for the Control room: at least 12 characters (a short sentence is easy to remember). Don't reuse your Gmail or GitHub password.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/">
<label for="pw">New password</label><input id="pw" name="password" type="password" autocomplete="new-password" minlength="12" required autofocus>
<label for="pw2">Type it again</label><input id="pw2" name="password2" type="password" autocomplete="new-password" minlength="12" required>
<button>Next</button></form>`;
const qrPage = (svg, secret, err) => `
<h1>Scan with your authenticator app</h1>
<p class="muted"><b>Step 2 of 2.</b> In Google Authenticator tap <b>+</b>, then <b>Scan a QR code</b>, and scan this. Then type the 6-digit code it shows.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<div class="qr">${svg}</div>
<details><summary class="muted">Can't scan? Enter a key instead</summary><span class="val">${esc(secret.replace(/(.{4})/g, "$1 ").trim())}</span></details>
<form method="post" action="/admin/"><input type="hidden" name="step" value="confirm">
<label for="code">6-digit code from the app</label><input id="code" class="code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus placeholder="123456">
<button>Finish</button></form>
<p class="muted" style="margin-top:14px">You'll sign in with your password and this app's code from now on.</p>`;
