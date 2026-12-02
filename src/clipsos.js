// Clips OS bridge (clips-os docs/plan.md steps 6–7). Off until ALL of these are set, then one switch moves clips out:
//   [vars] CLIPS_OS = "on" · service binding CLIPS → Worker "clips-os" · secret CLIPS_SERVICE_TOKEN (same value as in Clips OS)
// When on: Today / summary / digest / Gemini read clips from Clips OS, a video link sent to the Telegram bot is saved
// in Clips OS, and the old /api/clips answers 410 to the browser. The Life OS clips table is left as it is
// (not read, not written, not deleted). Turning the switch off puts everything back.
import { cleanUrl, firstUrl, platformOf } from "./clips.js";

const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const ORIGIN = "https://clips-os.internal"; // service bindings ignore the host; only the path matters
const TIMEOUT_MS = 8000;

export const clipsOn = (env) => env?.CLIPS_OS === "on" && typeof env.CLIPS?.fetch === "function" && TOKEN_RE.test(env.CLIPS_SERVICE_TOKEN || "");
export const clipsUrl = (env) => (/^https:\/\/[a-z0-9.-]+\/?$/i.test(env?.CLIPS_OS_URL || "") ? env.CLIPS_OS_URL : null);

/** One call to Clips OS as the owner. Returns { status, body }; network trouble → status 503. */
export async function clipsCall(env, method, path, body) {
  try {
    const res = await env.CLIPS.fetch(new Request(ORIGIN + path, {
      method, headers: { "content-type": "application/json", "x-clips-service": `Bearer ${env.CLIPS_SERVICE_TOKEN}` },
      ...(method === "GET" || body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(TIMEOUT_MS) }));
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) {
    console.error("clips_os_unreachable", e?.name || e?.message);
    return { status: 503, body: { error: "clips_os_unreachable", message: "Clips OS is not answering right now." } };
  }
}

/** Clip numbers for Today / summary / digest. undefined = switch off (read the Life OS table); { unavailable: true } = Clips OS down. */
export async function clipsSummary(env) {
  if (!clipsOn(env)) return undefined;
  const r = await clipsCall(env, "GET", "/api/summary");
  const ok = r.status === 200 && ["clips_unwatched", "clips_saved_week", "clips_watched_week"].every((k) => Number.isFinite(r.body?.[k]));
  return ok ? r.body : { unavailable: true };
}

/**
 * Clip rows for the Gemini Doc / MCP, same columns and order as the Life OS query (unwatched first, newest first).
 * Reads Clips OS /api/export once per request (its rows have exactly the Life OS columns). Down → [] and unavailable.
 */
export function remoteClipsSource(env) {
  let rows = null;
  const load = () => (rows ||= clipsCall(env, "GET", "/api/export").then((r) => {
    if (r.status !== 200 || !Array.isArray(r.body?.clips)) return null;
    return r.body.clips.filter((c) => !c.deleted_at)
      .sort((a, b) => (a.status === "done") - (b.status === "done") || String(b.created_at).localeCompare(String(a.created_at)));
  }));
  return {
    remote: true,
    async rows() { return (await load()) || []; },
    async unavailable() { return (await load()) === null; },
  };
}

// Browser → 410 (use Clips OS). Telegram bot (trusted) → forwarded to Clips OS.
export const isClipsRoute = (p) => p[1] === "clips";
export function moved(env) {
  const url = clipsUrl(env);
  return new Response(JSON.stringify({ error: "moved_to_clips_os", message: "Clips now live in Clips OS." + (url ? ` Open ${url}` : ""), url }), {
    status: 410, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
export async function forward(env, method, url, body) {
  const r = await clipsCall(env, method, url.pathname + url.search, method === "GET" ? undefined : body);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

/**
 * A Telegram message that is a video link (YouTube / TikTok / Instagram / Facebook), optionally with a few words,
 * becomes a clip. Returns { url, note } or null (then the message goes to the normal capture pipeline).
 */
export function clipFromMessage(text) {
  const raw = firstUrl(text), url = raw && cleanUrl(raw);
  if (!url || platformOf(new URL(url).hostname) === "other") return null;
  const note = String(text).replace(raw, " ").replace(/\s+/g, " ").trim().slice(0, 1000);
  return { url, note: note || null };
}
