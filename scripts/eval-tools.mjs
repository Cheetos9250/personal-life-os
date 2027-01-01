#!/usr/bin/env node
// Usage: node scripts/eval-tools.mjs [--set=a|b|c] [--model=@cf/...] [--out=eval-result.json]
// Workers AI needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { NOT_A_QUESTION, ROUTER_TOOLS, agentPrompt, fixArgs, mayBeNote, parseToolCalls } from "../src/agent.js";
import { DEFAULT_WORKERS_AI_MODEL } from "../src/extract.js";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || d;
const set = arg("set", "a");
const model = arg("model", DEFAULT_WORKERS_AI_MODEL);
const out = arg("out", "eval-result.json");
const { today, sets } = JSON.parse(readFileSync(new URL("../eval/thai-tools.json", import.meta.url)));
if (!["a", "b", "c"].includes(set)) throw new Error("Use --set=a, --set=b or --set=c");
const cases = sets[set];

async function runCase(c) {
  const messages = [
    { role: "system", content: agentPrompt(today) },
    ...(c.history || []).map(([role, content]) => ({ role, content })),
    { role: "user", content: c.text },
  ];
  const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${model}`;
  const start = Date.now();
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ messages, tools: ROUTER_TOOLS, temperature: 0, max_tokens: 256 }),
    });
    const raw = await r.json();
    if (!r.ok || raw.success === false) throw new Error(`HTTP ${r.status} ${JSON.stringify(raw.errors || raw).slice(0, 300)}`);
    return { raw, ms: Date.now() - start };
  } catch (e) {
    return { error: String(e.message || e), ms: Date.now() - start };
  }
}

function matchesArgs(actual, expected) {
  return Object.entries(expected).every(([key, value]) => {
    const got = String(actual[key] ?? "").toLowerCase();
    const want = String(value).toLowerCase();
    return key === "q" ? got.includes(want) : got === want;
  });
}

const runs = [];
const queue = cases.map((c, index) => ({ c, index }));
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const { c, index } = queue.shift();
    runs[index] = await runCase(c);
  }
}));
console.log("First raw result:", JSON.stringify(runs.find((r) => !r.error)?.raw ?? runs[0].error));

// Same steps as the bot: some messages never reach the model, and the arguments are corrected in code.
const model_only = runs.map(({ raw }) => parseToolCalls(raw));
const calls = cases.map((c, i) => mayBeNote(c.text) ? [] : model_only[i].map(({ name, args }) =>
  ({ name, args: fixArgs(name, args, [...(c.history || []).filter(([role]) => role === "user").map(([, t]) => t), c.text].join("\n"), today) })));
// One not_a_question in the list and the bot looks nothing up.
const used = (list) => list.some((x) => x.name === NOT_A_QUESTION) ? [] : list;
const isRight = (c, list) => { const got = used(list); return c.accept.length ? got.length > 0 && got.every((x) => c.accept.includes(x.name)) : !got.length; };
const results = cases.map((c, index) => {
  const { raw, error, ms } = runs[index];
  const got = used(calls[index]);
  const correct = !error && isRight(c, calls[index]);
  const argsOk = correct && c.args ? got.some((call) => matchesArgs(call.args, c.args)) : null;
  return { ...c, got, correct, argsOk, error, ms, usage: raw?.result?.usage ?? raw?.usage };
});
const n = results.length;
const argsCases = results.filter((r) => r.argsOk !== null);
const lat = results.map((r) => r.ms).sort((a, b) => a - b);
const correct = results.filter((r) => r.correct).length;
const sent = results.filter((r) => !r.accept.length && r.got.length).length;
const summary = {
  model, set, cases: n, correct, model_only_correct: cases.filter((c, i) => !runs[i].error && isRight(c, model_only[i])).length, no_tool_cases_sent_to_a_tool: sent,
  args_correct: `${argsCases.filter((r) => r.argsOk).length}/${argsCases.length}`,
  errors: results.filter((r) => r.error).length,
  latency_ms_p50: lat[Math.floor(n * 0.5)], latency_ms_p95: lat[Math.floor(n * 0.95)],
  tokens_in: results.reduce((sum, r) => sum + (r.usage?.prompt_tokens || 0), 0),
  tokens_out: results.reduce((sum, r) => sum + (r.usage?.completion_tokens || 0), 0),
  PASS: correct / n >= 0.9 && sent === 0,
};
writeFileSync(out, JSON.stringify({ summary, results }, null, 1));
console.log(JSON.stringify(summary, null, 1));
const lines = results.map((r, index) => {
  const wanted = (r.accept.join(", ") || NOT_A_QUESTION) + (r.args ? ` ${JSON.stringify(r.args)}` : "");
  const selected = calls[index].map(({ name, args }) =>
    name === NOT_A_QUESTION ? name : `${name} ${JSON.stringify(args)}`);
  const got = r.error ? `ERROR ${r.error}` : selected.join(", ") || "no tool";
  return `${r.correct ? "OK" : "MISS"} ${r.text} | wanted ${wanted} | got ${got}${r.argsOk === false ? " (args mismatch)" : ""}`.replace(/[\r\n]+/g, " ");
});
for (const line of lines) console.log(line);
if (process.env.GITHUB_STEP_SUMMARY) {
  const metrics = Object.entries(summary).map(([k, v]) => `| ${k} | ${v} |`).join("\n");
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Thai tool eval — set ${set}\n\n| metric | value |\n|---|---|\n${metrics}\n\n${lines.map((line) => `- ${line}`).join("\n")}\n`);
}
if (summary.errors === n) process.exitCode = 1;
