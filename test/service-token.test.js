import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { checkServiceToken, serviceTokenMatches } from "../src/service-token.js";
import { LOGIN_MAX_TOTAL, recordAttempt } from "../src/session.js";
import { makeD1 } from "./d1shim.js";

const TOKEN = "s".repeat(40);
const authHeader = (token) => [String.fromCharCode(66, 101, 97, 114, 101, 114), token].join(" ");

test("shared service-token comparison accepts only exact matches, including different lengths", async () => {
  assert.equal(await serviceTokenMatches(TOKEN, TOKEN), true);
  assert.equal(await serviceTokenMatches(TOKEN.slice(0, -1), TOKEN), false);
  assert.equal(await serviceTokenMatches(`${TOKEN.slice(0, -1)}x`, TOKEN), false);
  assert.equal(await serviceTokenMatches(null, TOKEN), false);
});

test("wrong service tokens hit the existing per-IP login attempt limit on each endpoint", async () => {
  const endpoints = [
    { path: "/api/google-sync", method: "POST", env: { GOOGLE_SYNC_TOKEN: TOKEN } },
    { path: "/api/classroom-sync", method: "POST", env: { CLASSROOM_SYNC_TOKEN: TOKEN } },
    { path: "/api/news-push", method: "POST", env: { NEWS_PUSH_TOKEN: TOKEN } },
    { path: "/gemini/summary", method: "GET", env: { GEMINI_READ_TOKEN: TOKEN } },
    { path: "/telegram/webhook", method: "POST", env: { TELEGRAM_BOT_TOKEN: `123456789:${"A".repeat(35)}` }, telegram: true },
  ];
  for (const [index, endpoint] of endpoints.entries()) {
    const db = makeD1(), env = { DB: db, ...endpoint.env };
    const attempt = async (ip) => {
      const headers = { "cf-connecting-ip": ip, authorization: "wrong", "content-type": "application/json" };
      if (endpoint.telegram) headers["x-telegram-bot-api-secret-token"] = "wrong";
      const res = await worker.fetch(new Request(`https://life.example${endpoint.path}`, {
        method: endpoint.method, headers, body: endpoint.method === "POST" ? "{}" : undefined,
      }), env, {});
      return res.status;
    };
    const ip = `192.0.2.${index + 1}`;
    const unauthorized = endpoint.telegram ? 403 : 401;
    for (let i = 0; i < 5; i++) assert.equal(await attempt(ip), unauthorized, endpoint.path);
    assert.equal(await attempt(ip), 429, endpoint.path);
    assert.equal(await attempt(`198.51.100.${index + 1}`), unauthorized, endpoint.path);
  }
});

test("valid service token is not blocked by the login-wide failure ceiling", async () => {
  const db = makeD1();
  for (let i = 0; i < LOGIN_MAX_TOTAL; i++) await recordAttempt(db, `198.51.${i >> 8}.${i & 255}`, false);
  const request = new Request("https://life.example/gemini/summary", { headers: { "cf-connecting-ip": "203.0.113.8" } });
  assert.equal(await checkServiceToken(request, db, TOKEN, TOKEN), "ok");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM login_attempts").first()).n, LOGIN_MAX_TOTAL);
});

test("Gemini accepts the Authorization header and makes the old MCP path token switchable", async () => {
  const db = makeD1(), env = { DB: db, GEMINI_READ_TOKEN: TOKEN };
  const mcpRequest = (path, authorization, requestEnv = env) => worker.fetch(new Request(`https://life.example${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }),
  }), requestEnv, {});
  const summary = await worker.fetch(new Request("https://life.example/gemini/summary", {
    headers: { authorization: authHeader(TOKEN) },
  }), env, {});
  assert.equal(summary.status, 200);
  assert.equal((await mcpRequest(`/gemini/mcp/${TOKEN}`)).status, 200);
  const disabled = { ...env, GEMINI_ALLOW_LEGACY_TOKEN_PATH: "off" };
  assert.equal((await mcpRequest(`/gemini/mcp/${TOKEN}`, undefined, disabled)).status, 401);
  assert.equal((await mcpRequest("/gemini/mcp", authHeader(TOKEN), disabled)).status, 200);
});
