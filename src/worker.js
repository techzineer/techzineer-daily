// TechZineer gatekeeper: two-step login in front of /admin: your password, then a 6-digit code from your
// authenticator app, OR a one-time code sent to your phone (TechZineer alerts via ntfy) or to your email.
// PRIVATE MODE: the whole site (website, app, videos) is behind the same sign-in, so only the owner can see it.
// To open the site to the public again, set PRIVATE_SITE to false and publish.
//
// First visit to /admin: choose a password, scan the QR code, type the 6-digit code. That's all; the
// settings are kept in a private Cloudflare KV store ("STORE", key "auth"), never in the public code.
// Start over (lost phone / forgot password): Cloudflare dashboard > Storage & databases > Workers KV >
// the techzineer store > delete the key "auth", then open /admin again.

import qrcode from "qrcode-generator";
import { EmailMessage } from "cloudflare:email";

const COOKIE = "tz_admin";
const SESSION_DAYS = 7;
const PBKDF2_ITER = 100000;              // Workers' maximum for PBKDF2
const MAX_FAILS = 5, LOCK_MIN = 15;      // 5 wrong tries => 15 minutes locked (per network address)
const OTP_MIN = 10, OTP_TRIES = 5;      // a sent code works for 10 minutes and 5 tries
const SEND_GAP_S = 60, SEND_MAX_HOUR = 6; // at most one code a minute, 6 an hour
const OPEN = [/^\/admin\/manifest\.webmanifest$/, /^\/admin\/icon-\d+\.png$/,   // so "Add to Home Screen" works
  /^\/manifest\.webmanifest$/, /^\/icons\/[a-z0-9-]+\.(png|svg)$/, /^\/favicon\.(ico|png)$/];
const PRIVATE_SITE = true;               // true = only you (signed in) can see techzineer.com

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
    if (OPEN.some(re => re.test(path))) return env.ASSETS.fetch(request);
    if (path === "/robots.txt" && PRIVATE_SITE) return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    if (!path.startsWith("/admin") && !PRIVATE_SITE) return env.ASSETS.fetch(request);
    // the news robot copies existing videos from the site before each update; it shows its private key (never shown to people)
    if (PRIVATE_SITE && env.ROBOT_KEY && request.method === "GET" && !path.startsWith("/admin") && await sameText(request.headers.get("X-TZ-Robot") || "", env.ROBOT_KEY)) return env.ASSETS.fetch(request);

    if (!env.STORE) return page(`<h1>Almost ready</h1><p>The login store is being created. Try again in a few minutes.</p>`, 503);
    const auth = await getAuth(env);
    if (!auth) return setup(request, env, url);
    if (path === "/admin/__logout") {   // clear the sign-in cookie (new whole-site one and the older Control-room-only one)
      const out = new Response(null, { status: 303, headers: { Location: "/admin/__login", ...SEC_HEADERS } });
      out.headers.append("Set-Cookie", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
      out.headers.append("Set-Cookie", `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
      return out;
    }
    if (path === "/admin/__login") return login(request, env, url, auth);
    if (path === "/admin/__security") return (await validSession(request, auth)) ? security(request, env, url, auth) : new Response(null, { status: 303, headers: { Location: "/admin/__login?next=%2Fadmin%2F", ...SEC_HEADERS } });
    if (path === "/admin/__setup") return Response.redirect(url.origin + "/admin/", 303);

    if (await validSession(request, auth)) {
      if (path.startsWith("/admin/__linkedin")) return linkedin(request, env, url);
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      if (path.startsWith("/admin")) out.headers.set("Cache-Control", "no-store");
      else out.headers.set("Cache-Control", "private, no-cache");   // your browser may keep a copy; shared caches never do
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
  const ways = { phone: !!env.NTFY_TOPIC, email: !!(env.EMAIL && auth.email) };
  if (request.method === "GET") return url.searchParams.get("forgot") ? page(forgotPage(next, "", ways), 200) : page(loginForm(next, "", ways), 200);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: SEC_HEADERS });
  if (!sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });

  const fails = await getFails(ip);
  if (fails >= MAX_FAILS) return page(loginForm(next, `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`, ways), 429);

  const form = await request.formData();
  const via = String(form.get("via") || "");
  if (form.get("step") === "otp") return checkSentCode(request, env, next, auth, form, ip, fails);
  if (form.get("step") === "forgot") return sendReset(request, env, next, auth, String(form.get("via") || ""), ways);
  if (form.get("step") === "reset") return doReset(request, env, next, auth, form, ip, fails, ways);
  const pw = String(form.get("password") || "").slice(0, 200);
  if (via === "phone" || via === "email") return sendCode(request, env, next, auth, pw, via, ip, fails, ways);
  const code = String(form.get("code") || "").replace(/\s+/g, "");
  const pwOk = await checkPassword(pw, auth.hash);
  const codeOk = /^\d{6}$/.test(code) && await checkTotp(code, auth.secret);
  if (!pwOk || !codeOk) {
    await setFails(ip, fails + 1);
    await new Promise(r => setTimeout(r, 800));
    const left = MAX_FAILS - fails - 1;
    return page(loginForm(next, left > 0 ? `Password or code is wrong. ${left} tr${left === 1 ? "y" : "ies"} left.` : `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`, ways), 401);
  }
  await setFails(ip, 0);
  return signedIn(next, auth);
}
/* ---------- one-time code sent to your phone (ntfy) or email ---------- */
const maskEmail = e => { const [u, d] = String(e).split("@"); return u && d ? `${u[0]}${"•".repeat(Math.max(2, Math.min(6, u.length - 1)))}@${d}` : ""; };
async function sendCode(request, env, next, auth, pw, via, ip, fails, ways) {
  const wrong = async msg => { await setFails(ip, fails + 1); await new Promise(r => setTimeout(r, 800)); return page(loginForm(next, msg, ways), 401); };
  if (!(await checkPassword(pw, auth.hash))) { const left = MAX_FAILS - fails - 1; return wrong(left > 0 ? `Password is wrong. ${left} tr${left === 1 ? "y" : "ies"} left.` : `Too many wrong tries. Wait ${LOCK_MIN} minutes and try again.`); }
  if (!ways[via]) return page(loginForm(next, via === "email" ? "Email codes aren't set up yet. Use the phone code or the authenticator app." : "Phone codes aren't set up yet.", ways), 400);
  // rate limit
  const now = Math.floor(Date.now() / 1000);
  let rate = []; try { rate = (await env.STORE.get("otp_rate", "json")) || []; } catch {}
  rate = rate.filter(t => now - t < 3600);
  if (rate.length && now - rate[rate.length - 1] < SEND_GAP_S) return page(loginForm(next, "A code was just sent. Wait a minute before asking for another.", ways), 429);
  if (rate.length >= SEND_MAX_HOUR) return page(loginForm(next, "Too many codes this hour. Use the authenticator app or try again later.", ways), 429);
  // make the code
  const n = new Uint32Array(1); crypto.getRandomValues(n); const code = String(n[0] % 1000000).padStart(6, "0");
  const idb = new Uint8Array(16); crypto.getRandomValues(idb); const id = [...idb].map(b => b.toString(16).padStart(2, "0")).join("");
  const text = `Your TechZineer Control room code is ${code}\n\nIt works for ${OTP_MIN} minutes. If you didn't just try to sign in, someone may know your password: change it, and don't share this code.`;
  try {
    if (via === "phone") {
      await ntfyPost(env, "TechZineer sign-in code: " + code, text);
    } else {
      const from = "login@techzineer.com", to = auth.email;
      const raw = [`From: TechZineer Control room <${from}>`, `To: <${to}>`, `Subject: Your sign-in code: ${code}`, `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${id}@techzineer.com>`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit", "", text.replace(/\n/g, "\r\n")].join("\r\n");
      await env.EMAIL.send(new EmailMessage(from, to, raw));
    }
  } catch (e) { return page(loginForm(next, `Couldn't send the code (${String(e.message || e).slice(0, 80)}). Use the other way or the authenticator app.`, ways), 502); }
  rate.push(now); await env.STORE.put("otp_rate", JSON.stringify(rate), { expirationTtl: 3600 });
  await env.STORE.put("otp:" + id, JSON.stringify({ h: await hmac(auth.key, `otp:${id}:${code}`), exp: now + OTP_MIN * 60, tries: 0 }), { expirationTtl: OTP_MIN * 60 });
  await setFails(ip, 0);
  const res = page(otpPage(next, via === "phone" ? "your phone (ntfy app)" : maskEmail(auth.email), ""), 200);
  res.headers.append("Set-Cookie", `tz_otp=${id}; Path=/admin/__login; Max-Age=${OTP_MIN * 60}; HttpOnly; Secure; SameSite=Strict`);
  return res;
}
async function checkSentCode(request, env, next, auth, form, ip, fails) {
  const id = ((request.headers.get("Cookie") || "").match(/(?:^|;\s*)tz_otp=([a-f0-9]{32})/) || [])[1];
  const code = String(form.get("code") || "").replace(/\s+/g, "");
  const ways = { phone: !!env.NTFY_TOPIC, email: !!(env.EMAIL && auth.email) };
  const rec = id ? await env.STORE.get("otp:" + id, "json") : null;
  if (!rec || rec.exp < Date.now() / 1000) return page(loginForm(next, "That code has expired. Sign in again to get a new one.", ways), 401);
  if (rec.tries >= OTP_TRIES) { await env.STORE.delete("otp:" + id); return page(loginForm(next, "Too many wrong codes. Sign in again to get a new one.", ways), 429); }
  if (/^\d{6}$/.test(code) && safeEqual(rec.h, await hmac(auth.key, `otp:${id}:${code}`))) {
    await env.STORE.delete("otp:" + id); await setFails(ip, 0);
    const res = await signedIn(next, auth); const out = new Response(null, res);
    out.headers.append("Set-Cookie", "tz_otp=; Path=/admin/__login; Max-Age=0; HttpOnly; Secure; SameSite=Strict");
    return out;
  }
  rec.tries++; await env.STORE.put("otp:" + id, JSON.stringify(rec), { expirationTtl: Math.max(60, Math.round(rec.exp - Date.now() / 1000)) });
  await setFails(ip, fails + 1); await new Promise(r => setTimeout(r, 800));
  return page(otpPage(next, "", `That code isn't right. ${OTP_TRIES - rec.tries} tr${OTP_TRIES - rec.tries === 1 ? "y" : "ies"} left.`), 401);
}

/* ntfy limits each internet address; Cloudflare's addresses are shared, so retry a few times when it says "too many" */
async function ntfyPost(env, title, text) {
  let last = 0;
  for (const wait of [0, 2500, 5500]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    const r = await fetch((env.NTFY_URL_FOR_TESTS || "https://ntfy.sh/") + encodeURIComponent(env.NTFY_TOPIC), { method: "POST", headers: { Title: title, Priority: "5", Tags: "key" }, body: text });
    if (r.ok) return; last = r.status; if (r.status !== 429 && r.status < 500) break;
  }
  throw new Error(last === 429 ? "the phone alert service is busy right now" : "ntfy " + last);
}

/* ---------- forgot password: a reset code to your phone (or email), then a new password ---------- */
async function deliver(env, auth, via, title, text, id) {
  if (via === "phone") {
    await ntfyPost(env, title, text);
  } else {
    const from = "login@techzineer.com", to = auth.email;
    const raw = [`From: TechZineer Control room <${from}>`, `To: <${to}>`, `Subject: ${title}`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${id}@techzineer.com>`,
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit", "", text.replace(/\n/g, "\r\n")].join("\r\n");
    await env.EMAIL.send(new EmailMessage(from, to, raw));
  }
}
async function rateOk(env) {
  const now = Math.floor(Date.now() / 1000);
  let rate = []; try { rate = (await env.STORE.get("otp_rate", "json")) || []; } catch {}
  rate = rate.filter(t => now - t < 3600);
  if (rate.length && now - rate[rate.length - 1] < SEND_GAP_S) return [false, "A code was just sent. Wait a minute before asking for another."];
  if (rate.length >= SEND_MAX_HOUR) return [false, "Too many codes this hour. Try again later."];
  rate.push(now); await env.STORE.put("otp_rate", JSON.stringify(rate), { expirationTtl: 3600 });
  return [true, ""];
}
async function sendReset(request, env, next, auth, via, ways) {
  if (!ways[via]) return page(forgotPage(next, "That way of getting a code isn't set up.", ways), 400);
  const [ok, why] = await rateOk(env); if (!ok) return page(forgotPage(next, why, ways), 429);
  const n = new Uint32Array(1); crypto.getRandomValues(n); const code = String(n[0] % 1000000).padStart(6, "0");
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  try { await deliver(env, auth, via, "TechZineer password reset code: " + code, `Your TechZineer Control room password reset code is ${code}\n\nIt works for ${OTP_MIN} minutes. If you didn't ask to reset your password, ignore this: nothing changes without the code.`, id); }
  catch (e) { return page(forgotPage(next, `Couldn't send the code (${String(e.message || e).slice(0, 80)}).`, ways), 502); }
  await env.STORE.put("reset:" + id, JSON.stringify({ h: await hmac(auth.key, `reset:${id}:${code}`), exp: Math.floor(Date.now() / 1000) + OTP_MIN * 60, tries: 0 }), { expirationTtl: OTP_MIN * 60 });
  const res = page(resetPage(next, via === "phone" ? "your phone (ntfy app)" : maskEmail(auth.email), ""), 200);
  res.headers.append("Set-Cookie", `tz_reset=${id}; Path=/admin/__login; Max-Age=${OTP_MIN * 60}; HttpOnly; Secure; SameSite=Strict`);
  return res;
}
async function doReset(request, env, next, auth, form, ip, fails, ways) {
  const id = ((request.headers.get("Cookie") || "").match(/(?:^|;\s*)tz_reset=([a-f0-9]{32})/) || [])[1];
  const rec = id ? await env.STORE.get("reset:" + id, "json") : null;
  if (!rec || rec.exp < Date.now() / 1000) return page(forgotPage(next, "That reset code has expired. Ask for a new one.", ways), 401);
  if (rec.tries >= OTP_TRIES) { await env.STORE.delete("reset:" + id); return page(forgotPage(next, "Too many wrong codes. Ask for a new one.", ways), 429); }
  const code = String(form.get("code") || "").replace(/\s+/g, ""), pw = String(form.get("password") || ""), pw2 = String(form.get("password2") || "");
  if (!(/^\d{6}$/.test(code) && safeEqual(rec.h, await hmac(auth.key, `reset:${id}:${code}`)))) {
    rec.tries++; await env.STORE.put("reset:" + id, JSON.stringify(rec), { expirationTtl: Math.max(60, Math.round(rec.exp - Date.now() / 1000)) });
    await setFails(ip, fails + 1); await new Promise(r => setTimeout(r, 800));
    return page(resetPage(next, "", `That code isn't right. ${OTP_TRIES - rec.tries} tr${OTP_TRIES - rec.tries === 1 ? "y" : "ies"} left.`), 401);
  }
  if (pw.length < 12) return page(resetPage(next, "", "Use at least 12 characters (a short sentence works well). Your code still works."), 400);
  if (pw !== pw2) return page(resetPage(next, "", "The two passwords don't match. Your code still works."), 400);
  const a = { ...auth, hash: await hashPassword(pw), key: hex(crypto.getRandomValues(new Uint8Array(32))), passwordChangedAt: new Date().toISOString() };   // new key = every other device signed out
  await env.STORE.put("auth", JSON.stringify(a)); await env.STORE.delete("reset:" + id); await setFails(ip, 0);
  try { if (env.NTFY_TOPIC) await deliver(env, a, "phone", "TechZineer: password changed", "Your Control room password was just changed, and every other device was signed out. If this wasn't you, reset it again right away.", id); } catch {}
  const res = await signedIn(next, a); const out = new Response(null, res);
  out.headers.append("Set-Cookie", "tz_reset=; Path=/admin/__login; Max-Age=0; HttpOnly; Secure; SameSite=Strict");
  return out;
}

/* ---------- sign-in settings (signed in only): the email that receives codes ---------- */
async function security(request, env, url, auth) {
  let msg = "", err = "";
  if (request.method === "POST") {
    if (!sameOrigin(request, url)) return new Response("Bad origin", { status: 403, headers: SEC_HEADERS });
    const form = await request.formData(), act = String(form.get("act") || "");
    if (act === "save") {
      const e = String(form.get("email") || "").trim().toLowerCase().slice(0, 120);
      if (e && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(e)) err = "That doesn't look like an email address.";
      else { const a = { ...auth }; if (e) a.email = e; else delete a.email; await env.STORE.put("auth", JSON.stringify(a)); auth = a; msg = e ? "Saved. Send yourself a test code to check it arrives." : "Email codes switched off."; }
    } else if (act === "test") {
      if (!env.EMAIL) err = "Email sending isn't switched on yet: do the Cloudflare steps below first.";
      else if (!auth.email) err = "Save your email address first.";
      else try {
        const from = "login@techzineer.com", raw = [`From: TechZineer Control room <${from}>`, `To: <${auth.email}>`, "Subject: Test: sign-in codes work", `Date: ${new Date().toUTCString()}`, `Message-ID: <t${Date.now()}@techzineer.com>`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "This is a test from your TechZineer Control room. Email sign-in codes will arrive like this."].join("\r\n");
        await env.EMAIL.send(new EmailMessage(from, auth.email, raw)); msg = `Test sent to ${maskEmail(auth.email)}. Check your inbox (and spam).`;
      } catch (e) { err = `Couldn't send: ${String(e.message || e).slice(0, 120)}. Check the address is verified in Cloudflare (step 3 below).`; }
    }
  }
  return page(securityPage(auth, env, msg, err), err ? 400 : 200);
}

async function signedIn(next, auth) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = `${exp}.${await hmac(auth.key, "session:" + exp)}`;
  return new Response(null, { status: 303, headers: {
    Location: next, ...SEC_HEADERS,
    "Set-Cookie": `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`
  } });
}

async function validSession(request, auth) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{10})\\.([a-f0-9]{64})`));
  if (!m) return false;
  if (+m[1] < Date.now() / 1000) return false;
  return safeEqual(m[2], await hmac(auth.key, "session:" + m[1]));
}

const safeNext = n => (typeof n === "string" && /^\/(?!\/)[A-Za-z0-9._\-\/%~]*(\?[A-Za-z0-9=&._\-%+]*)?$/.test(n) && !n.startsWith("/admin/__") && !n.includes("..")) ? n : "/admin/";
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
button.alt{background:transparent;border:1.5px solid #9aa6ad;color:inherit;margin-top:10px}
.or{display:flex;align-items:center;gap:10px;margin:18px 0 0;color:#5b666e;font-size:13.5px}.or::before,.or::after{content:"";flex:1;height:1px;background:#c9cfc8}
.h2{font-size:16px;margin:18px 0 4px}a{color:inherit}
.err{background:#fbe9e7;border:1px solid #c8372d;color:#8e2219;padding:10px 12px;border-radius:10px;font-size:14.5px;margin:0 0 6px}
.qr{background:#fff;border-radius:12px;padding:8px;width:230px;margin:6px auto 10px}.qr svg{display:block;width:100%;height:auto}
code,.val{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;word-break:break-all}
.val{display:block;background:#fff;border:1px solid #c9cfc8;border-radius:8px;padding:9px 10px;margin:4px 0 12px;user-select:all}
ol{padding-left:20px}li{margin-bottom:10px}
@media (prefers-color-scheme:dark){.card{background:#1b2227;color:#e8ece9}input,.val{background:#0f1417;color:#e8ece9;border-color:#3a464e}small,.muted{color:#9aa6ad}.err{background:#3a1d1a;color:#ffb4a9}}
</style></head><body><main class="card ${body.includes('class="qr"') ? "wide" : ""}"><div class="brand"><span class="tile">⚡</span>TechZineer Control room</div>${body}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", ...SEC_HEADERS } });
}
const loginForm = (next, err, ways = {}) => `
<h1>Sign in</h1>${PRIVATE_SITE && !next.startsWith("/admin") ? `<p class="muted"><b>This site is private for now.</b></p>` : ""}<p class="muted">Your password, then a 6-digit code from your authenticator app${ways.phone || ways.email ? `, or a code we send you` : ""}.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__login?next=${encodeURIComponent(next)}" autocomplete="on">
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
<label for="code">Code from your authenticator app</label><input id="code" class="code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" placeholder="123456">
<button name="via" value="app">Sign in</button>
${ways.phone || ways.email ? `<div class="or"><span>No authenticator app with you?</span></div>
${ways.email ? `<button class="alt" name="via" value="email">Email me a code</button>` : ""}
${ways.phone ? `<button class="alt" name="via" value="phone">Send a code to my phone</button>` : ""}
<p class="muted" style="margin-top:8px">Type your password above first.</p>` : ""}
</form>
${ways.phone || ways.email ? `<p style="margin-top:14px"><a href="/admin/__login?forgot=1&next=${encodeURIComponent(next)}">Forgot password?</a></p>` : ""}
<p class="muted" style="margin-top:14px">Stays signed in on this device for ${SESSION_DAYS} days.</p>`;
const otpPage = (next, where, err) => `
<h1>Enter your code</h1>${where ? `<p class="muted">We sent a 6-digit code to <b>${esc(where)}</b>. It works for ${OTP_MIN} minutes.</p>` : ""}
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__login?next=${encodeURIComponent(next)}"><input type="hidden" name="step" value="otp">
<label for="code">6-digit code</label><input id="code" class="code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus placeholder="123456">
<button>Sign in</button></form>
<p class="muted" style="margin-top:14px">Didn't get it? <a href="/admin/__login?next=${encodeURIComponent(next)}">Go back</a> and try again in a minute.</p>`;
const forgotPage = (next, err, ways = {}) => `
<h1>Forgot your password?</h1><p class="muted">We'll send a reset code. Then you choose a new password.</p>
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__login?next=${encodeURIComponent(next)}"><input type="hidden" name="step" value="forgot">
${ways.phone ? `<button name="via" value="phone">Send a reset code to my phone</button>` : ""}
${ways.email ? `<button class="alt" name="via" value="email">Email me a reset code</button>` : ""}
${!ways.phone && !ways.email ? `<p class="err">No way to send a reset code is set up yet.</p>` : ""}
</form>
<p style="margin-top:14px"><a href="/admin/__login?next=${encodeURIComponent(next)}">← Back to sign in</a></p>`;
const resetPage = (next, where, err) => `
<h1>Choose a new password</h1>${where ? `<p class="muted">We sent a 6-digit reset code to <b>${esc(where)}</b>. It works for ${OTP_MIN} minutes.</p>` : ""}
${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<form method="post" action="/admin/__login?next=${encodeURIComponent(next)}"><input type="hidden" name="step" value="reset">
<label for="code">Reset code</label><input id="code" class="code" name="code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus placeholder="123456">
<label for="pw">New password <small>at least 12 characters</small></label><input id="pw" name="password" type="password" autocomplete="new-password" minlength="12" required>
<label for="pw2">Type it again</label><input id="pw2" name="password2" type="password" autocomplete="new-password" minlength="12" required>
<button>Save and sign in</button></form>
<p class="muted" style="margin-top:14px">Your authenticator app keeps working as before. Every other device will be signed out.</p>`;
const securityPage = (auth, env, msg, err) => `
<h1>Sign-in settings</h1><p class="muted">Ways to get your code when your authenticator app isn't with you.</p>
${msg ? `<p class="ok" role="status">${esc(msg)}</p>` : ""}${err ? `<p class="err" role="alert">${esc(err)}</p>` : ""}
<h2 class="h2">Code on your phone</h2><p>${env.NTFY_TOPIC ? "✅ On: uses your TechZineer phone alerts (ntfy app)." : "Off: the phone alert topic isn't connected yet."}</p>
<h2 class="h2">Code by email</h2>
<form method="post" action="/admin/__security"><input type="hidden" name="act" value="save">
<label for="em">Email that gets your codes <small>leave empty to switch off</small></label><input id="em" name="email" type="email" value="${esc(auth.email || "")}" placeholder="you@gmail.com" autocomplete="email">
<button>Save email</button></form>
<form method="post" action="/admin/__security"><input type="hidden" name="act" value="test"><button class="alt">Send me a test email</button></form>
<p>${env.EMAIL ? "✅ Email sending is switched on." : "⚠️ Email sending isn't switched on yet. Do these once in Cloudflare (free, works on your phone), then tell Claude so it can connect it:"}</p>
${env.EMAIL ? "" : `<ol class="muted"><li>Cloudflare dashboard → <b>techzineer.com</b> → <b>Email</b> → <b>Email Routing</b> → <b>Get started / Enable</b>. Accept the DNS records it adds.</li>
<li>In Email Routing → <b>Destination addresses</b> → <b>Add</b> your email above.</li><li>Open the email Cloudflare sends you and tap <b>Verify</b>.</li></ol>`}
<a class="btn" href="/admin/">Back to the Control room</a>`;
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

// compare two secrets without leaking how much matched
async function sameText(a, b) {
  const enc = new TextEncoder(), [x, y] = await Promise.all([a, b].map(v => crypto.subtle.digest("SHA-256", enc.encode(v))));
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = a.length ^ b.length;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0 && b.length >= 32;
}
