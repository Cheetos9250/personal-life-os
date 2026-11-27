// System status: GitHub Actions item (instant-failure runs, free minutes). GET only, no secrets or run names in output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { systemStatus, statusAlertLines, instantFailures, minutesUsage } from "../src/status.js";

const ME = "me@example.com", TOKEN = "github_pat_" + "x".repeat(40);
const NOW = Date.parse("2030-01-02T10:00:00Z");
const run = (secsAgo, durSecs, conclusion) => ({ status: "completed", conclusion,
  run_started_at: new Date(NOW - secsAgo * 1000).toISOString(), updated_at: new Date(NOW - (secsAgo - durSecs) * 1000).toISOString(), name: "SECRET-RUN-NAME" });
const env = (extra = {}) => ({ DB: makeD1(), AUTH_MODE: "dev", DEV_EMAIL: ME, ACTIONS_STATUS_TOKEN: TOKEN, ...extra });

function net({ runs = {}, billing = { status: 404 } } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(String(url)); calls.push({ url: u.href, method: init.method || "GET", auth: init.headers?.authorization || null });
    if (u.hostname === "api.github.com") {
      const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/actions\/runs$/);
      if (m) return runs[m[1]] ? new Response(JSON.stringify({ workflow_runs: runs[m[1]] })) : new Response("{}", { status: 404 });
      if (u.pathname.endsWith("/settings/billing/actions")) return billing.status === 404 ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(billing));
    }
    return new Response("<html></html>");
  };
  f.calls = calls; return f;
}
const gh = async (e, f) => (await systemStatus(e, ME, { now: NOW, fetchImpl: f })).items.find((x) => x.id === "github_actions");

test("pure helpers: instant failures need a fast failed finished run inside 48 h; minutes need a sane shape", () => {
  const f = instantFailures([run(600, 3, "failure"), run(900, 120, "failure"), run(1200, 5, "success"), run(5 * 86400, 2, "failure"), { status: "in_progress" }], NOW);
  assert.deepEqual(f, { checked: 3, instant: 1 });
  assert.deepEqual(minutesUsage({ total_minutes_used: 1800, included_minutes: 2000 }), { used: 1800, inc: 2000, pct: 90 });
  assert.equal(minutesUsage({}), null); assert.equal(minutesUsage({ total_minutes_used: 5, included_minutes: 0 }), null);
});

test("no token: item is off and nothing is sent to GitHub", async () => {
  const f = net(), it = await gh(env({ ACTIONS_STATUS_TOKEN: undefined }), f);
  assert.equal(it.state, "off"); assert.ok(!f.calls.some((c) => c.url.includes("api.github.com")));
});

test("healthy runs: ok; token is sent as Bearer, GET only, never in the output", async () => {
  const f = net({ runs: { "Cheetos9250/personal-life-os": [run(600, 90, "success")], "Cheetos9250/study-os": [run(600, 80, "failure")] } });
  const st = await systemStatus(env(), ME, { now: NOW, fetchImpl: f });
  const it = st.items.find((x) => x.id === "github_actions");
  assert.equal(it.state, "ok");
  assert.ok(f.calls.filter((c) => c.url.includes("api.github.com")).every((c) => c.method === "GET" && c.auth === `Bearer ${TOKEN}`));
  const txt = JSON.stringify(st); assert.ok(!txt.includes(TOKEN)); assert.ok(!txt.includes("SECRET-RUN-NAME"));
});

test("two instant failures in one repo = down (alert); one = warn (no alert)", async () => {
  const f = net({ runs: { "Cheetos9250/personal-life-os": [run(300, 2, "failure"), run(900, 3, "failure")], "Cheetos9250/study-os": [run(300, 2, "failure")] } });
  const it = await gh(env(), f);
  assert.equal(it.state, "down"); assert.match(it.detail, /personal-life-os: 2 runs failed instantly/); assert.match(it.detail, /study-os: 1 run failed instantly/);
  const lines = statusAlertLines({ items: [{ ...it, id: "github_actions", label: "GitHub Actions" }] });
  assert.equal(lines.length, 1); assert.match(lines[0].text, /free minutes/);
  const warn = await gh(env(), net({ runs: { "Cheetos9250/personal-life-os": [run(300, 2, "failure")], "Cheetos9250/study-os": [] } }));
  assert.equal(warn.state, "warn"); assert.equal(statusAlertLines({ items: [warn] }).length, 0);
});

test("free minutes: 85% warns and alerts, 100% is down, unreadable billing is explained and not an alert", async () => {
  const ok = { runs: { "Cheetos9250/personal-life-os": [], "Cheetos9250/study-os": [] } };
  let it = await gh(env(), net({ ...ok, billing: { total_minutes_used: 100, included_minutes: 2000 } }));
  assert.equal(it.state, "ok"); assert.match(it.detail, /100 of 2000 free minutes used \(5%\)/);
  it = await gh(env(), net({ ...ok, billing: { total_minutes_used: 1750, included_minutes: 2000 } }));
  assert.equal(it.state, "warn"); assert.equal(statusAlertLines({ items: [{ ...it, id: "x", label: "L" }] }).length, 1);
  it = await gh(env(), net({ ...ok, billing: { total_minutes_used: 2000, included_minutes: 2000 } }));
  assert.equal(it.state, "down");
  it = await gh(env(), net(ok));
  assert.equal(it.state, "ok"); assert.match(it.detail, /can't read billing/); assert.equal(statusAlertLines({ items: [it] }).length, 0);
});

test("unreadable runs (private repo, wrong token) → warn with the status code, no crash; bad STATUS_REPOS entries are ignored", async () => {
  const it = await gh(env({ STATUS_REPOS: "Cheetos9250/personal-life-os, ../evil, a b" }), net());
  assert.equal(it.state, "warn"); assert.match(it.detail, /personal-life-os: can't read runs \(404\)/); assert.ok(!it.detail.includes("evil"));
});
