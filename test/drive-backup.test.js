// Weekly Drive backup: token-only GET export of Life OS + Study OS; the Apps Script keeps the newest 8.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { LIFE_TABLES } from "../src/backup.js";

const ME = "me@example.com", TOKEN = "b".repeat(40), STUDY = "s".repeat(40);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", BACKUP_TOKEN: TOKEN, ...extra });
async function call(env, { method = "GET", auth = `Bearer ${TOKEN}`, fetchImpl } = {}) {
  const req = new Request("http://localhost/api/backup-export", { method, headers: auth ? { authorization: auth } : {} });
  const real = globalThis.fetch; if (fetchImpl) globalThis.fetch = fetchImpl;
  try { const res = await worker.fetch(req, env, { waitUntil() {} }); return { status: res.status, body: await res.json() }; } finally { globalThis.fetch = real; }
}

test("not set up → 503; wrong, short or missing token → 401; POST → 405", async () => {
  const db = makeD1();
  assert.equal((await call(mk(db, { BACKUP_TOKEN: undefined }))).status, 503);
  assert.equal((await call(mk(db, { BACKUP_TOKEN: "short" }))).status, 503);
  assert.equal((await call(mk(db), { auth: "Bearer nope" })).status, 401);
  assert.equal((await call(mk(db), { auth: null })).status, 401);
  assert.equal((await call(mk(db), { method: "POST" })).status, 405);
});

test("export has every Life OS table and the Study OS /export (GET with the Study token)", async () => {
  const db = makeD1();
  await db.prepare("INSERT INTO journal_entries (id,user_email,day,mood,text,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").bind("j1", ME, "2030-01-01", null, "hello", "x", "x").run();
  const seen = [];
  const f = async (url, init = {}) => { seen.push({ url: String(url), method: init.method || "GET", auth: init.headers?.authorization }); return new Response(JSON.stringify({ sheets: { Tasks: [["Title"]] } })); };
  const r = await call(mk(db, { STUDY_OS_TOKEN: STUDY, STUDY_OS_URL: "https://study.example" }), { fetchImpl: f });
  assert.equal(r.status, 200);
  assert.equal(r.body.format, "ecosystem-backup-v1");
  for (const t of LIFE_TABLES) assert.ok(Array.isArray(r.body.life[t]), t);
  assert.equal(r.body.life.journal_entries[0].text, "hello");
  assert.deepEqual(r.body.study, { sheets: { Tasks: [["Title"]] } }); assert.equal(r.body.study_error, null);
  assert.deepEqual(seen, [{ url: "https://study.example/export", method: "GET", auth: `Bearer ${STUDY}` }]);
  assert.ok(!JSON.stringify(r.body).includes(TOKEN) && !JSON.stringify(r.body).includes(STUDY));
  const log = await db.prepare("SELECT actor, action FROM activity_log WHERE action='backup_export'").first();
  assert.deepEqual({ ...log }, { actor: "system", action: "backup_export" });
});

test("Study OS down or not set up: Life OS data is still exported", async () => {
  const db = makeD1();
  const down = async () => { throw new TypeError("down"); };
  let r = await call(mk(db, { STUDY_OS_TOKEN: STUDY, STUDY_OS_URL: "https://study.example" }), { fetchImpl: down });
  assert.equal(r.status, 200); assert.equal(r.body.study, null); assert.equal(r.body.study_error, "unreachable"); assert.ok(r.body.life);
  r = await call(mk(db));
  assert.equal(r.body.study_error, "not_configured");
});

test("Settings → Download all data still has the same tables", async () => {
  const db = makeD1(), url = new URL("http://localhost/api/export");
  const { handleApi } = await import("../src/worker.js");
  const res = await handleApi(new Request(url), mk(db), url, {});
  const body = JSON.parse(await res.text());
  assert.equal(body.format, "plos-export-v1");
  for (const t of LIFE_TABLES) assert.ok(Array.isArray(body[t]), t);
});

test("deploy sets BACKUP_TOKEN only when present and checks its format", () => {
  const y = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  assert.match(y, /BACKUP_TOKEN: \$\{\{ secrets\.BACKUP_TOKEN \}\}/);
  assert.match(y, /if \[ -n "\$BACKUP_TOKEN" \]; then[\s\S]*grep -Eq '\^\[A-Za-z0-9_-\]\{32,200\}\$'[\s\S]*wrangler secret put BACKUP_TOKEN/);
});

// ---- Apps Script backup(), run against fake Drive/UrlFetch ----
const GS = readFileSync(new URL("../tools/google/life-os-google-sync.gs", import.meta.url), "utf8");
function fakeDrive(existing = 0, answer = { format: "ecosystem-backup-v1", life: {}, study: {} }) {
  const files = [], t0 = Date.parse("2030-01-01T00:00:00Z");
  const mkFile = (name, created) => { const f = { name, created, trashed: false, getName: () => name, getDateCreated: () => new Date(created), setTrashed: (v) => { f.trashed = v; } }; files.push(f); return f; };
  for (let i = 0; i < existing; i++) mkFile(`ecosystem-backup-old-${i}.json`, t0 + i * 864e5);
  mkFile("my-own-notes.txt", t0); // not ours: never trashed
  let n = 0;
  const folder = { createFile: (name) => mkFile(name, t0 + 1000 * 864e5 + n++), getFiles: () => { const live = files.filter((f) => !f.trashed); let i = 0; return { hasNext: () => i < live.length, next: () => live[i++] }; } };
  const calls = [];
  const ctx = {
    console: { log() {} },
    Utilities: { formatDate: () => "2030-03-01_0300" },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === "BACKUP_TOKEN" ? TOKEN : null) }) },
    DriveApp: { getFoldersByName: () => ({ hasNext: () => true, next: () => folder }) },
    UrlFetchApp: { fetch: (url, opt) => { calls.push({ url, opt }); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(answer) }; } },
  };
  vm.createContext(ctx); vm.runInContext(GS, ctx);
  return { ctx, files, calls };
}

test("Apps Script backup(): GET with the token, saves one file, keeps the newest 8 of its own files", () => {
  const g = fakeDrive(10);
  g.ctx.backup();
  assert.equal(g.calls.length, 1);
  assert.match(g.calls[0].url, /\/api\/backup-export$/); assert.equal(g.calls[0].opt.method, "get");
  assert.equal(g.calls[0].opt.headers.Authorization, `Bearer ${TOKEN}`);
  const ours = g.files.filter((f) => f.name.startsWith("ecosystem-backup-"));
  assert.equal(ours.filter((f) => !f.trashed).length, 8);
  assert.ok(ours.some((f) => f.name === "ecosystem-backup-2030-03-01_0300.json" && !f.trashed));
  assert.equal(g.files.find((f) => f.name === "my-own-notes.txt").trashed, false);
});

test("Apps Script backup(): refuses to save an unexpected answer", () => {
  const g = fakeDrive(2, { error: "nope" });
  assert.throws(() => g.ctx.backup(), /Unexpected backup format/);
  assert.equal(g.files.length, 3);
});
