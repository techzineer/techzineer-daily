// TechZineer AI helper: one place for every AI request the robots make.
//
// FREE by default: Cloudflare Workers AI on your Cloudflare account (10,000 free "neurons" a day;
// on the Free plan, requests above that simply fail until the next day, nothing is ever billed).
// Needs the CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN secrets; the token needs
// "Account > Workers AI > Read" permission.
//
// Optional paid alternative: set ANTHROPIC_API_KEY to use Claude instead.
//
// (GitHub Models, used before, was retired by GitHub on July 30, 2026.)

const ACCOUNT = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const CF_TOKEN = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
const ANTHROPIC = (process.env.ANTHROPIC_API_KEY || "").trim();
// Models on Cloudflare's free list, cheapest good one first (about 15 neurons per story summary)
const CF_MODELS = (process.env.CF_AI_MODELS || "@cf/google/gemma-4-26b-a4b-it,@cf/zai-org/glm-4.7-flash,@cf/meta/llama-3.3-70b-instruct-fp8-fast").split(",").map(s => s.trim()).filter(Boolean);
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";
const URL_OVERRIDE = process.env.AI_URL;         // for tests only

export const aiAvailable = () => !!(ANTHROPIC || (ACCOUNT && CF_TOKEN) || URL_OVERRIDE);
export const aiName = () => ANTHROPIC ? `Claude (${CLAUDE_MODEL})` : `Cloudflare Workers AI (${CF_MODELS[0]})`;

let modelIdx = 0, dailyLimitHit = false, refused = "";

let noThinkOk = true;   // ask "thinking" models to answer directly; dropped if Cloudflare rejects the setting

async function askCloudflare(prompt, { maxTokens, temperature }) {
  if (dailyLimitHit) throw new Error("Cloudflare's free AI allowance for today is used up");
  if (refused) throw new Error(refused);
  const url = URL_OVERRIDE || `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(ACCOUNT)}/ai/v1/chat/completions`;
  let budget = maxTokens, roomRetry = false;
  while (modelIdx < CF_MODELS.length) {
    const model = CF_MODELS[modelIdx];
    const body = { model, temperature, max_tokens: budget, messages: [{ role: "user", content: prompt }] };
    if (noThinkOk) { body.chat_template_kwargs = { enable_thinking: false }; body.reasoning_effort = "low"; }
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${CF_TOKEN}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000)
    });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    if (res.ok && data) {
      const ch = data.choices?.[0] || {}, msg = ch.message || {};
      const out = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map(p => p.text || "").join("") : "";
      if (out.trim()) return out;
      const thought = msg.reasoning_content || msg.reasoning || "";
      // A "thinking" model can spend the whole allowance thinking: give it more room once, then try the next model
      if (!roomRetry) { roomRetry = true; budget = Math.max(maxTokens * 4, 2500); console.log(`[ai] ${model} gave no answer (finish: ${ch.finish_reason || "?"}, thinking: ${thought.length} chars); retrying with more room`); continue; }
      console.log(`[ai] ${model} still gave no answer; trying the next model`);
      modelIdx++; budget = maxTokens; roomRetry = false; continue;
    }
    const why = (data?.errors?.[0]?.message || data?.error?.message || text).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new Error(refused = `Cloudflare refused the AI request (${res.status}). The CLOUDFLARE_API_TOKEN needs "Workers AI: Read" permission. ${why}`);
    if (res.status === 429 || /neuron|daily|quota|limit/i.test(why)) { dailyLimitHit = true; throw new Error(`Cloudflare's free AI allowance for today is used up: ${why}`); }
    if (noThinkOk && res.status === 400 && /chat_template|reasoning|enable_thinking|additional|unknown|unrecognized|not allowed/i.test(why)) { console.log(`[ai] Cloudflare rejected the no-thinking setting (${why}); sending without it`); noThinkOk = false; continue; }
    if ([400, 404].includes(res.status) && /model|not found|paid|plan/i.test(why)) { console.log(`[ai] model ${model} unavailable (${why}), trying the next one`); modelIdx++; continue; }
    throw new Error(`Cloudflare AI ${res.status}: ${why}`);
  }
  throw new Error("No Cloudflare AI model gave an answer (set CF_AI_MODELS)");
}

async function askClaude(prompt, { maxTokens, temperature }) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": ANTHROPIC, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens, temperature, messages: [{ role: "user", content: prompt }] }),
    signal: AbortSignal.timeout(90000)
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const d = await res.json();
  return (d.content || []).map(p => p.text || "").join("");
}

/** Ask the AI. Returns the reply text. */
export async function askAI(prompt, { maxTokens = 600, temperature = 0.3 } = {}) {
  if (!aiAvailable()) throw new Error("No AI configured: add the CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN secrets");
  return ANTHROPIC ? askClaude(prompt, { maxTokens, temperature }) : askCloudflare(prompt, { maxTokens, temperature });
}

/** Ask for JSON and parse it (tolerates ```json fences or text around the object). */
export async function askJSON(prompt, opts) {
  const text = await askAI(prompt, opts);
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("The AI didn't return JSON");
  return JSON.parse(text.slice(a, b + 1));
}
