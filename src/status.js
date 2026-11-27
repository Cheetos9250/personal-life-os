// System status: is each part of the ecosystem answering? Read-only checks (GET only, short timeouts).
// Shown on Settings → System status; the 15-minute cron runs it once an hour and sends one Telegram
// message per broken part per day. Nothing here writes anywhere except that once-a-day claim in notify_log.
import { studyConfigured, STUDY_OS_SITE } from "./studyos.js";
import { tgConfigured, linkedChat } from "./telegram.js";

const STUDY_MCP = "https://study-os-gemini-mcp.kasidit09022550.workers.dev";
const TIMEOUT_MS = 6000;
const HOUR = 3600000;
export const STATUS_LABELS = {
  life_os: "Life OS (this app and its database)",
  study_mcp: "Study OS reader (Gemini MCP Worker)",
  study_sync: "Study OS cloud sync (Progress Worker, via /digest)",
  study_site: "Study OS website (GitHub Pages)",
  telegram: "Telegram bot",
  google: "Google Calendar and Gmail sync",
  github_actions: "GitHub Actions (CI and deploy runs, free minutes)",
};
// Optional: secret ACTIONS_STATUS_TOKEN (read-only fine-grained token, see docs/status-github.md) and var STATUS_REPOS ("owner/name,owner/name").
const DEFAULT_REPOS = ["Cheetos9250/personal-life-os", "Cheetos9250/study-os"];
const INSTANT_FAIL_MS = 20000;   // a run that failed this fast never really started (no minutes left, billing lock, bad workflow file)
const RUN_WINDOW_MS = 48 * HOUR;

const ago = (iso, now) => (iso ? now - Date.parse(iso) : null);
const fmtAgo = (ms) => (ms == null ? "never" : ms < HOUR ? `${Math.max(1, Math.round(ms / 60000))} min ago` : ms < 48 * HOUR ? `${Math.round(ms / HOUR)} h ago` : `${Math.round(ms / (24 * HOUR))} days ago`);

/** fetch with a timeout; resolves to { ok, status, ms } and never throws. */
async function probe(doFetch) {
  const t0 = Date.now(), ac = new AbortController(), timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { const res = await doFetch(ac.signal); return { ok: res.ok, status: res.status, ms: Date.now() - t0 }; }
  catch (e) { return { ok: false, status: e?.name === "AbortError" ? "timeout" : "error", ms: Date.now() - t0 }; }
  finally { clearTimeout(timer); }
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ghHeaders = (token) => ({ accept: "application/vnd.github+json", "user-agent": "personal-life-os-status", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) });

/** Pure: how many of the recent finished runs failed instantly. Only counts and times, never run names or commit text. */
export function instantFailures(runs, now) {
  const done = (runs || []).filter((r) => r && r.status === "completed" && Date.parse(r.updated_at) >= now - RUN_WINDOW_MS);
  const instant = done.filter((r) => ["failure", "startup_failure"].includes(r.conclusion)
    && Date.parse(r.updated_at) - Date.parse(r.run_started_at || r.created_at) < INSTANT_FAIL_MS);
  return { checked: done.length, instant: instant.length };
}

/** Pure: Actions minutes used / included from GET /users/{owner}/settings/billing/actions (null when the shape is unknown). */
export function minutesUsage(b) {
  const used = Number(b?.total_minutes_used), inc = Number(b?.included_minutes);
  return Number.isFinite(used) && Number.isFinite(inc) && inc > 0 ? { used, inc, pct: Math.round((used / inc) * 100) } : null;
}

/** GitHub Actions: failed-instantly runs and (when the token may read billing) free minutes used. GET only. */
async function githubActionsItem(env, { now, fetchImpl }) {
  const token = env.ACTIONS_STATUS_TOKEN;
  if (!token) return { state: "off", detail: "Not set up (ACTIONS_STATUS_TOKEN, optional read-only token)." };
  const repos = String(env.STATUS_REPOS || DEFAULT_REPOS.join(",")).split(",").map((x) => x.trim()).filter((x) => REPO_RE.test(x));
  let state = "ok";
  const parts = [], bump = (s) => { if (s === "down" || (s === "warn" && state === "ok")) state = s; };
  let alert = false;
  for (const repo of repos) {
    const r = await probeJson((signal) => fetchImpl(`https://api.github.com/repos/${repo}/actions/runs?per_page=10`, { headers: ghHeaders(token), signal }));
    if (!r.ok) { parts.push(`${repo.split("/")[1]}: can't read runs (${r.status})`); bump("warn"); continue; }
    const f = instantFailures(r.body?.workflow_runs, now);
    if (f.instant >= 2) { parts.push(`${repo.split("/")[1]}: ${f.instant} runs failed instantly (check free minutes / billing)`); bump("down"); }
    else if (f.instant === 1) { parts.push(`${repo.split("/")[1]}: 1 run failed instantly`); bump("warn"); }
  }
  const owner = (repos[0] || DEFAULT_REPOS[0]).split("/")[0];
  const b = await probeJson((signal) => fetchImpl(`https://api.github.com/users/${owner}/settings/billing/actions`, { headers: ghHeaders(token), signal }));
  const u = b.ok ? minutesUsage(b.body) : null;
  if (u) {
    parts.push(`${u.used} of ${u.inc} free minutes used (${u.pct}%)`);
    if (u.pct >= 100) { bump("down"); } else if (u.pct >= 85) { bump("warn"); alert = true; }
  } else parts.push("free minutes: token can't read billing");
  return { state, alert, detail: parts.length ? parts.join(" · ") : "No failed runs in the last 2 days." };
}

/** Like probe, but also returns the parsed JSON body (never throws). */
async function probeJson(doFetch) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try { const res = await doFetch(ac.signal); return { ok: res.ok, status: res.status, body: res.ok ? await res.json().catch(() => null) : null }; }
  catch (e) { return { ok: false, status: e?.name === "AbortError" ? "timeout" : "error", body: null }; }
  finally { clearTimeout(timer); }
}

/**
 * Runs every check. Each item: { id, label, state: "ok" | "warn" | "down" | "off", detail }.
 * "off" = not set up (never alerted), "warn" = works but stale, "down" = not answering.
 */
export async function systemStatus(env, email, { now = Date.now(), fetchImpl = fetch } = {}) {
  const db = env.DB, items = [];
  const add = (id, state, detail) => items.push({ id, label: STATUS_LABELS[id], state, detail });

  try { await db.prepare("SELECT 1 AS x").first(); add("life_os", "ok", `Version ${env.APP_VERSION || "dev"}`); }
  catch { add("life_os", "down", "The database did not answer."); }

  const studyGet = (path, auth, signal) => {
    const headers = auth ? { authorization: `Bearer ${env.STUDY_OS_TOKEN}`, accept: "application/json" } : { accept: "application/json" };
    return env.STUDY_OS && !env.STUDY_OS_URL
      ? env.STUDY_OS.fetch(new Request(`${STUDY_MCP}${path}`, { headers, signal }))
      : fetchImpl(`${/^https:\/\/[a-z0-9.-]+$/i.test(env.STUDY_OS_URL || "") ? env.STUDY_OS_URL : STUDY_MCP}${path}`, { headers, signal });
  };
  if (!studyConfigured(env)) { add("study_mcp", "off", "Not set up (STUDY_OS_TOKEN)."); add("study_sync", "off", "Not set up (STUDY_OS_TOKEN)."); }
  else {
    const h = await probe((signal) => studyGet("/health", false, signal));
    add("study_mcp", h.ok ? "ok" : "down", h.ok ? `Answered in ${h.ms} ms` : `No answer (${h.status})`);
    const feed = await db.prepare("SELECT fetched_at, last_error FROM study_feed WHERE user_email=?").bind(email).first().catch(() => null);
    const last = feed?.fetched_at ? ` · last Study read ${fmtAgo(ago(feed.fetched_at, now))}` : "";
    if (!h.ok) add("study_sync", "down", `Can't check while the reader is down${last}`);
    else {
      const d = await probe((signal) => studyGet("/digest", true, signal));
      add("study_sync", d.ok ? "ok" : "down", d.ok ? `Progress answered in ${d.ms} ms${last}` : `No answer (${d.status})${last}`);
    }
  }

  const s = await probe((signal) => fetchImpl(STUDY_OS_SITE, { method: "GET", signal, headers: { accept: "text/html" } }));
  add("study_site", s.ok ? "ok" : "down", s.ok ? `Answered in ${s.ms} ms` : `No answer (${s.status})`);

  if (!tgConfigured(env)) add("telegram", "off", "Not set up (TELEGRAM_BOT_TOKEN).");
  else if (!(await linkedChat(db, email).catch(() => null))) add("telegram", "off", "Not connected yet.");
  else {
    const row = await db.prepare("SELECT MAX(sent_at) AS at FROM notify_log WHERE user_email=? AND key LIKE 'digest:%'").bind(email).first().catch(() => null);
    const age = ago(row?.at, now);
    // A morning and an evening message go out every day, so more than 26 hours of silence means sending stopped.
    add("telegram", age != null && age > 26 * HOUR ? "warn" : "ok", `Last summary sent ${fmtAgo(age)}`);
  }

  const g = await db.prepare("SELECT pushed_at FROM google_feed WHERE user_email=?").bind(email).first().catch(() => null);
  if (!g) add("google", "off", "Not set up (Apps Script has never sent anything).");
  else {
    const age = ago(g.pushed_at, now);
    // The Apps Script pushes every 15 minutes: 1 hour late is a warning, 6 hours means it stopped.
    add("google", age > 6 * HOUR ? "down" : age > HOUR ? "warn" : "ok", `Last update ${fmtAgo(age)}`);
  }
  { const g2 = await githubActionsItem(env, { now, fetchImpl }); add("github_actions", g2.state, g2.detail); if (g2.alert) items[items.length - 1].alert = true; }
  const worst = items.some((x) => x.state === "down") ? "down" : items.some((x) => x.state === "warn") ? "warn" : "ok";
  return { checked_at: new Date(now).toISOString(), overall: worst, items };
}

/** Telegram text for the parts that are down (or flagged `alert`, e.g. free minutes nearly gone) and were not announced today; [] when all is well. */
export function statusAlertLines(status) {
  return status.items.filter((x) => x.state === "down" || x.alert).map((x) => ({ key: x.id, text: `⚠️ ${x.label}: ${x.detail}` }));
}
