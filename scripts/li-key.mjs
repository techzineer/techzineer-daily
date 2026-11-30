// Gives the posting robot the LinkedIn key you connected in the Control room (Robots & app → LinkedIn).
// It's kept in the private Cloudflare KV store; this reads it with the Cloudflare key the robot already
// has and hands it to the next step only (hidden from logs). Does nothing if a LINKEDIN_TOKEN secret is set
// or LinkedIn isn't connected. Never fails the job.
import fs from "node:fs";

const out = process.env.GITHUB_ENV;
const log = (...a) => console.log("[linkedin]", ...a);

try {
  const fixed = (process.env.LINKEDIN_TOKEN || "").trim();
  if (fixed) { if (out) fs.appendFileSync(out, `LINKEDIN_TOKEN=${fixed}\n`); log("using the LINKEDIN_TOKEN secret"); process.exit(0); }
  const acct = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim(), cf = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  const cfg = fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const ns = (cfg.match(/"binding":\s*"STORE",\s*"id":\s*"([a-f0-9]{32})"/) || [])[1];
  if (!acct || !cf || !ns) { log("not set up (Cloudflare key or store missing)"); process.exit(0); }
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/storage/kv/namespaces/${ns}/values/linkedin`,
    { headers: { Authorization: `Bearer ${cf}` }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) { log("not connected yet: Control room → Robots & app → LinkedIn"); process.exit(0); }
  if (res.status === 401 || res.status === 403) { log(`Cloudflare refused (${res.status}): the robot's Cloudflare key needs "Workers KV Storage: Read"`); process.exit(0); }
  if (!res.ok) { log(`couldn't read the key (${res.status})`); process.exit(0); }
  const li = await res.json();
  if (!li.token || !/^urn:li:person:[A-Za-z0-9_-]+$/.test(li.author || "")) { log("stored connection looks incomplete: reconnect in the Control room"); process.exit(0); }
  const days = Math.floor((li.expiresAt - Date.now()) / 864e5);
  if (days < 0) { log("the LinkedIn key has expired: renew it in the Control room"); process.exit(0); }
  console.log(`::add-mask::${li.token}`);
  if (out) fs.appendFileSync(out, `LINKEDIN_TOKEN=${li.token}\nLINKEDIN_AUTHOR=${li.author}\n`);
  log(`connected as ${li.name || "LinkedIn"} (renew in ${days} days)`);
  if (days <= 7) log("renew soon: Control room → Robots & app → LinkedIn → Renew");
} catch (e) {
  log("skipped:", e.message);
}
