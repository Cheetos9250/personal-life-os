// Weekly Drive backup: the token-only export, the Apps Script that saves it, and the way back into an empty database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { LIFE_TABLES, NOT_BACKED_UP } from "../src/backup.js";
import { buildRestore, countQuery, tryRestore } from "../scripts/restore-from-backup.mjs";

const ME = "me@example.com", TOKEN = "b".repeat(40), T = "2027-01-01T00:00:00Z";
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", BACKUP_TOKEN: TOKEN, ...extra });
async function call(env, { query = "", method = "GET", auth = `Bearer ${TOKEN}` } = {}) {
  const res = await worker.fetch(new Request(`http://localhost/api/backup-export${query}`, { method, headers: auth ? { authorization: auth } : {} }), env, { waitUntil() {} });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}
/** One row in every backed-up table (every column filled), plus awkward text, a large photo, a deleted photo and another user's row. */
const AWKWARD = "it's \"quoted\"\nสวัสดี 🐳; DROP TABLE tasks;-- /* BEGIN";
const PHOTO = `data:image/jpeg;base64,${"Ab9/".repeat(80_000)}==`;
const SPECIAL = { direction: "expense", status: { capture_items: "confirmed", tasks: "todo", goals: "active", projects: "active", clips: "new" }, priority: "medium", schedule_type: "fixed", start: "2027-01-01T09:00:00+07:00", end: "2027-01-01T10:00:00+07:00",
  actor: "user", kind: { balance_accounts: "cash" }, currency: "THB", source: { account_balance_snapshots: "manual" }, platform: "youtube", ai_status: { clips: "ok" }, slot: "both", cycle: "monthly", image: PHOTO, capture_id: { capture_items: "captures-1" }, account_id: "balance_accounts-1", deleted_at: null };
function seed(db) {
  for (const t of LIFE_TABLES) {
    const cols = db.raw.prepare(`PRAGMA table_info(${t})`).all();
    const row = cols.map(({ name, type }) => {
      const s = SPECIAL[name], v = s && typeof s === "object" ? s[t] : s;
      if (v !== undefined) return v;
      if (name === "id") return `${t}-1`;
      if (name === "user_email") return ME;
      return /INT|REAL/i.test(type) ? 1 : `${AWKWARD} ${name}`;
    });
    db.raw.prepare(`INSERT INTO ${t} (${cols.map((c) => `"${c.name}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...row);
  }
  const photo = db.raw.prepare("INSERT INTO skin_photos (id,user_email,day,image,created_at,deleted_at) VALUES (?,?,?,?,?,?)");
  photo.run("gone", ME, "2027-01-01", "data:image/png;base64,AA==", T, T);
  photo.run("theirs", "other@example.com", "2027-01-01", "data:image/png;base64,AA==", T, null);
}
const dump = (db, t) => db.raw.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r }));

test("every table in the database is backed up or left out on purpose", () => {
  const all = makeD1().raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name).sort();
  assert.deepEqual([...LIFE_TABLES, ...Object.keys(NOT_BACKED_UP)].sort(), all, "add new tables to LIFE_TABLES or NOT_BACKED_UP in src/backup.js");
});

test("not set up → 503; wrong, short or missing token → 401; POST → 405; the token opens nothing else", async () => {
  const db = makeD1();
  assert.equal((await call(mk(db, { BACKUP_TOKEN: undefined }))).status, 503);
  assert.equal((await call(mk(db, { BACKUP_TOKEN: "short" }), { auth: "Bearer short" })).status, 503);
  for (const auth of ["Bearer nope", `Bearer ${"b".repeat(39)}c`, `Bearer ${TOKEN}b`, null]) assert.equal((await call(mk(db), { auth })).status, 401);
  assert.equal((await call(mk(db), { method: "POST" })).status, 405);
  assert.equal((await call(mk(db), { auth: null, query: "?photo=x" })).status, 401);
  const other = await worker.fetch(new Request("https://life.example/api/export", { headers: { authorization: `Bearer ${TOKEN}` } }), mk(db, { AUTH_MODE: undefined, APP_PASSPHRASE: "p".repeat(20) }), { waitUntil() {} });
  assert.equal(other.status, 401);
});

test("the export has only the owner's rows, no pictures, no sign-in data and no token; a picture is read by id", async () => {
  const db = makeD1(); seed(db);
  const r = await call(mk(db));
  assert.equal(r.status, 200); assert.match(r.cache, /no-store/);
  assert.deepEqual(r.body.skin_photos.map((p) => [p.id, "image" in p]), [["skin_photos-1", false]]);
  for (const t of Object.keys(NOT_BACKED_UP)) assert.ok(!(t in r.body), t);
  assert.ok(!JSON.stringify(r.body).includes(TOKEN));
  assert.equal((await call(mk(db), { query: "?photo=skin_photos-1" })).body.image, PHOTO);
  for (const id of ["gone", "theirs", "nope", ""]) assert.equal((await call(mk(db), { query: `?photo=${id}` })).status, 404, id);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM activity_log WHERE action='backup_export' AND actor='system'").get().n, 1);
});

// ---- tools/google/life-os-backup.gs, run with stand-ins for Google's services ----
const GS = readFileSync(new URL("../tools/google/life-os-backup.gs", import.meta.url), "utf8");
function google(answers, existing = 0) {
  const files = [], props = { LIFE_OS_URL: "https://life.example/", BACKUP_TOKEN: TOKEN }, calls = []; let n = 0;
  const add = (name, text, at) => { const f = { name, text, trashed: false, getName: () => name, getDateCreated: () => new Date(at), setTrashed: (v) => { f.trashed = v; } }; files.push(f); return f; };
  for (let i = 0; i < existing; i++) add(`life-os-backup-old-${i}.json`, "", Date.parse(T) + i * 864e5);
  add("my-notes.txt", "", Date.parse(T));
  const folder = { getId: () => "folder-1", isTrashed: () => false, createFile: (b) => add(b.name, b.text, Date.parse(T) + 1000 * 864e5 + n++),
    getFiles: () => { const live = files.filter((f) => !f.trashed); let i = 0; return { hasNext: () => i < live.length, next: () => live[i++] }; } };
  const made = [];
  const ctx = { Logger: { log() {} }, Utilities: { formatDate: () => "2030-03-01_0300", newBlob: (text, type, name) => ({ text, name, getBytes: () => Buffer.from(text) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: { createFolder: (name) => { made.push(name); return folder; }, getFolderById: () => folder },
    UrlFetchApp: { fetch: (url, opt) => { calls.push({ url, opt }); const a = answers(new URL(url).search); return { getResponseCode: () => a.status, getContentText: () => JSON.stringify(a.body) }; } } };
  vm.createContext(ctx); vm.runInContext(GS, ctx);
  return { ctx, files, calls, made, ours: () => files.filter((f) => f.name.startsWith("life-os-backup-") && !f.trashed) };
}
async function answersFrom(db) {
  const main = await call(mk(db)), photos = {};
  for (const p of main.body.skin_photos) photos[`?photo=${p.id}`] = await call(mk(db), { query: `?photo=${p.id}` });
  return (q) => (q ? photos[q] : { status: 200, body: structuredClone(main.body) });
}

test("round trip: Life OS → Apps Script file → SQL → empty database gives back every row and column", async () => {
  const src = makeD1(); seed(src);
  const g = google(await answersFrom(src), 10);
  g.ctx.backup();
  assert.equal(g.ours().length, 8, "keeps the newest 8");
  assert.equal(g.files.find((f) => f.name === "my-notes.txt").trashed, false, "other files stay");
  assert.ok(g.calls.every((c) => c.url.startsWith("https://life.example/api/backup-export") && c.opt.headers.Authorization === `Bearer ${TOKEN}`));
  const { sql, counts } = buildRestore(g.ours().at(-1).text);
  tryRestore({ sql, counts });
  for (const line of sql.split(/;\n(?=INSERT|UPDATE)/)) assert.ok(Buffer.byteLength(line) < 100_000, "D1 refuses statements over 100 KB");
  const dst = makeD1(); dst.raw.exec(sql);
  for (const t of LIFE_TABLES) assert.deepEqual(dump(dst, t), dump(src, t).filter((r) => r.user_email === ME && r.id !== "gone" && r.action !== "backup_export"), t);
  assert.deepEqual({ ...dst.raw.prepare(countQuery(counts)).get() }, counts);
  assert.throws(() => dst.raw.exec(sql), /UNIQUE/, "a database that already has the rows is not overwritten");
  g.ctx.backup();
  assert.deepEqual(g.made, ["Life OS backups"], "the folder is made once and then found by id");
});

test("a failed, wrong or empty answer saves nothing and deletes nothing", async () => {
  const db = makeD1(); seed(db); const good = await answersFrom(db);
  const empty = (await call(mk(makeD1()))).body;
  for (const [name, answers] of Object.entries({
    down: () => ({ status: 500, body: {} }), other: () => ({ status: 200, body: { hello: 1 } }), empty: () => ({ status: 200, body: structuredClone(empty) }),
    photo: (q) => (q ? { status: 500, body: {} } : good(q)), otherPhoto: (q) => (q ? { status: 200, body: { id: "someone-else", image: PHOTO } } : good(q)),
    noPicture: (q) => (q ? { status: 200, body: { id: "skin_photos-1" } } : good(q)) })) {
    const g = google(answers, 9);
    assert.throws(() => g.ctx.backup(), undefined, name);
    assert.equal(g.ours().length, 9, name);
  }
});

test("a note saved while the backup is being read cannot leave an item without its capture", async () => {
  const db = makeD1(); seed(db); const batch = db.batch; let batches = 0;
  db.batch = async (list) => { batches++; return batch(list); };
  const prepare = db.prepare; const single = [];
  db.prepare = (sql) => { const s = prepare(sql); return { ...s, bind: (...a) => { const b = s.bind(...a); return { ...b, all: async () => { single.push(sql); return b.all(); } }; } }; };
  const r = await call(mk(db));
  assert.equal(r.status, 200); assert.equal(batches, 1, "one transaction");
  assert.ok(single.every((sql) => sql.includes("FROM skin_photos")), "only photos are read on their own");
  const orphan = { ...r.body, captures: [], skin_photos: [] };
  assert.throws(() => tryRestore(buildRestore(JSON.stringify(orphan))), /FOREIGN KEY/, "and the check finds such a file");
});

test("odd but real values come back: NUL characters, several long texts in one row, a long setting", () => {
  const long = "ก'".repeat(30_000), src = makeD1(), dst = makeD1();
  src.raw.prepare("INSERT INTO captures (id,idempotency_key,user_email,source,text,client_time,created_at) VALUES ('c','k',?,?,?,?,?)").run(ME, long, `a\0b\0${long}`, long, T);
  src.raw.prepare("INSERT INTO settings (user_email,json,updated_at) VALUES (?,?,?)").run(ME, JSON.stringify({ x: "y".repeat(70_000) }), T);
  const { sql, counts } = buildRestore(JSON.stringify({ format: "plos-export-v1", captures: dump(src, "captures"), settings: dump(src, "settings") }));
  for (const line of sql.split(/;\n(?=INSERT|UPDATE)/)) assert.ok(Buffer.byteLength(line) < 100_000);
  tryRestore({ sql, counts }); dst.raw.exec(sql);
  for (const t of ["captures", "settings"]) assert.deepEqual(dump(dst, t), dump(src, t));
});

test("restore refuses other files, cut files, unsafe column names and photos without a picture", () => {
  const file = (x) => JSON.stringify({ format: "plos-export-v1", ...x });
  assert.throws(() => buildRestore('{"hello":1}'), /not a Life OS backup/);
  assert.throws(() => buildRestore(file({ tasks: [] }).slice(0, -5)), SyntaxError);
  assert.throws(() => buildRestore(file({ tasks: [{ "id); DROP TABLE tasks;--": 1 }] })), /tasks, row 1: bad column name/);
  assert.throws(() => buildRestore(file({ skin_photos: [{ id: "a" }] })), /no picture/);
  assert.deepEqual(buildRestore(file({ tasks: [] })).counts, { tasks: 0 }, "an older file without newer tables");
});

test("deploy sets BACKUP_TOKEN only when present and checks its format", () => {
  const y = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  assert.match(y, /if \[ -n "\$BACKUP_TOKEN" \]; then\s+printf '%s' "\$BACKUP_TOKEN" \| grep -Eq '\^\[A-Za-z0-9_-\]\{32,200\}\$'[^\n]*\n\s+printf '%s' "\$BACKUP_TOKEN" \| npx wrangler secret put BACKUP_TOKEN/);
});
