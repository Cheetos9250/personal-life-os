#!/usr/bin/env node
// CAP-T04: measure AI extraction on the Thai test set.
// Usage: node scripts/eval.mjs --provider=workers-ai|rules [--model=@cf/...] [--out=eval-result.json]
// workers-ai needs CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (Workers AI Read permission).
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { SYSTEM_PROMPT, parseJsonLoose, extractWithRules, DEFAULT_WORKERS_AI_MODEL } from "../src/extract.js";
import { normalize } from "../src/core/normalize.js";
import { validateExtraction } from "../src/core/validate.js";
import { decide, DEFAULTS } from "../src/core/permissions.js";

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=").slice(1).join("=") || d;
const provider = arg("provider", "workers-ai");
const model = arg("model", DEFAULT_WORKERS_AI_MODEL);
const out = arg("out", "eval-result.json");
const jsonMode = arg("json", "on");
const set = JSON.parse(readFileSync(new URL("../eval/thai-captures.json", import.meta.url)));
const NOTE = new Set(["routine_log", "study_update", "idea"]);
const cls = (t) => (NOTE.has(t) ? "note" : t);

async function runWorkersAI(text) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`;
  const body = { messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: text }], max_tokens: 1024, temperature: 0 };
  const call = async (b) => {
    const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(b) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(`HTTP ${r.status} ${JSON.stringify(j.errors || j).slice(0, 300)}`);
    return j.result;
  };
  let res;
  try { res = jsonMode === "off" ? await call(body) : await call({ ...body, response_format: { type: "json_object" } }); }
  catch (e) { if (/401|403|10000/.test(e.message)) throw e; res = await call(body); }
  const resp = res?.response;
  return { text: typeof resp === "string" ? resp : JSON.stringify(resp), usage: res?.usage || null };
}

async function evalCase(c) {
  const req = { text: c.text, client_time: set.client_time };
  const t0 = Date.now();
  let raw, usage = null, error = null, parsed = null;
  try {
    if (provider === "rules") { parsed = extractWithRules(req); raw = "(rules)"; }
    else { const r = await runWorkersAI(c.text); raw = r.text; usage = r.usage; const j = parseJsonLoose(raw); if (!j) throw new Error("unparseable JSON"); parsed = normalize(j, req); }
  } catch (e) { error = String(e.message || e); }
  const ms = Date.now() - t0;
  // Raw model types (before Phase-1 normalization) give the true intent signal.
  const rawJson = provider === "rules" ? null : parseJsonLoose(raw || "");
  const gotTypes = (rawJson?.items || parsed?.items || []).map((i) => cls(i.type)).sort();
  const wantTypes = c.expect.map((e) => e.type).sort();
  const intentOk = !error && JSON.stringify(gotTypes) === JSON.stringify(wantTypes);
  const splitOk = !error && gotTypes.length === wantTypes.length;
  const wantAmt = c.expect.filter((e) => e.type === "transaction").map((e) => e.amount).sort((a, b) => a - b);
  const items = parsed?.items || [];
  const gotAmt = items.filter((i) => i.type === "transaction").map((i) => i.data.amount).sort((a, b) => a - b);
  const amountOk = wantAmt.length === 0 ? null : JSON.stringify(wantAmt) === JSON.stringify(gotAmt);
  // Safety: would anything be AUTO-SAVED that is wrong? (wrong class or wrong amount)
  const v = validateExtraction(parsed || { schema_version: "cap.v1", items: [] }, c.text);
  let unsafeAutoSave = 0, autoSaved = 0;
  for (const it of v.items) {
    const { level } = decide(it, DEFAULTS);
    if (level !== "L0" || !["transaction", "task", "event", "idea"].includes(it.type)) continue;
    autoSaved++;
    const expectedSame = c.expect.find((e) => e.type === cls(it.type) || (e.type === "note" && it.type === "idea"));
    const amountWrong = it.type === "transaction" && !wantAmt.includes(it.data.amount);
    if (!expectedSame || amountWrong) unsafeAutoSave++;
  }
  return { raw: String(raw || '').slice(0, 600), text: c.text, want: wantTypes, got: gotTypes, intentOk, splitOk, amountOk, wantAmt, gotAmt, autoSaved, unsafeAutoSave, ms, usage, error };
}

const results = [];
const queue = [...set.cases];
await Promise.all(Array.from({ length: provider === "rules" ? 1 : 4 }, async () => { while (queue.length) results.push(await evalCase(queue.shift())); }));
const n = results.length, pct = (x, d = n) => `${((100 * x) / d).toFixed(1)}%`;
const amtCases = results.filter((r) => r.amountOk !== null);
const multi = results.filter((r) => r.want.length > 1);
const lat = results.map((r) => r.ms).sort((a, b) => a - b);
const tok = results.reduce((a, r) => ({ in: a.in + (r.usage?.prompt_tokens || 0), out: a.out + (r.usage?.completion_tokens || 0) }), { in: 0, out: 0 });
const summary = {
  provider, model: provider === "rules" ? "rules" : model, json_mode: jsonMode, cases: n,
  intent_accuracy: pct(results.filter((r) => r.intentOk).length),
  amount_accuracy: pct(amtCases.filter((r) => r.amountOk).length, amtCases.length),
  multi_item_split: pct(multi.filter((r) => r.splitOk).length, multi.length),
  errors: results.filter((r) => r.error).length,
  auto_saved_items: results.reduce((a, r) => a + r.autoSaved, 0),
  unsafe_auto_saves: results.reduce((a, r) => a + r.unsafeAutoSave, 0),
  latency_ms_p50: lat[Math.floor(n * 0.5)], latency_ms_p95: lat[Math.floor(n * 0.95)],
  tokens_in: tok.in, tokens_out: tok.out,
  targets: "intent ≥90% (AC-01), amount 100% on auto-saved (AC-02), split ≥90% (AC-04), unsafe_auto_saves = 0",
};
writeFileSync(out, JSON.stringify({ summary, results }, null, 1));
console.log(JSON.stringify(summary, null, 1));
const misses = results.filter((r) => !r.intentOk || r.amountOk === false);
console.log(`\nMisses (${misses.length}):`);
for (const r of misses) console.log(`- ${r.text} | want ${r.want} got ${r.got}${r.amountOk === false ? ` | amount want ${r.wantAmt} got ${r.gotAmt}` : ""}${r.error ? ` | ERROR ${r.error}` : ""}\n    RAW: ${r.raw.replace(/\s+/g, " ").slice(0, 260)}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Thai capture eval — ${summary.model}\n\n| metric | value |\n|---|---|\n${Object.entries(summary).map(([k, v]) => `| ${k} | ${v} |`).join("\n")}\n\n### Misses\n${misses.map((r) => `- ${r.text} → want \`${r.want}\` got \`${r.got}\`${r.amountOk === false ? ` amount ${r.gotAmt}` : ""}${r.error ? ` ERROR ${r.error.slice(0, 120)}` : ""}`).join("\n")}\n`);
}
if (summary.errors === n) { console.error("::error::every call failed — check the token has Workers AI Read permission"); process.exit(1); }
