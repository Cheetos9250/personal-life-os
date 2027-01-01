import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { verifyDump, expectedTables, withoutChatMessages } from "../scripts/d1-backup-verify.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = join(root, "migrations");
const MARKER = "ZZ-SECRET-MARKER-ข้าวมันไก่-4242";
const q = (v) => (v === null ? "NULL" : typeof v === "number" || typeof v === "bigint" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

// Builds a dump shaped like `wrangler d1 export`: pragma, schema, then INSERTs. Synthetic rows only.
function buildDump({ drop, extra } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  const now = "2026-11-13T00:00:00.000Z";
  db.prepare("INSERT INTO captures (id,idempotency_key,user_email,source,text,client_time,timezone,model,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("cap_1", "key-00000001", "owner", "quick_capture", MARKER, now, "Asia/Bangkok", "rules", now);
  db.prepare("INSERT INTO login_attempts (id,ip,at,ok) VALUES (?,?,?,?)").run("a1", "203.0.113.9", now, 0);
  db.prepare("INSERT INTO login_attempts (id,ip,at,ok) VALUES (?,?,?,?)").run("a2", "203.0.113.9", now, 1);
  if (extra) db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO d1_migrations (name) VALUES ('0001_init.sql')");
  const out = ["PRAGMA defer_foreign_keys=TRUE;"];
  const objects = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type='table' DESC, rowid").all();
  for (const o of objects) {
    if (o.name === drop || (o.type === "index" && drop && o.sql.includes(` ${drop}(`))) continue;
    out.push(`${o.sql};`);
    if (o.type !== "table") continue;
    for (const row of db.prepare(`SELECT * FROM "${o.name}"`).all())
      out.push(`INSERT INTO "${o.name}" (${Object.keys(row).map((k) => `"${k}"`).join(",")}) VALUES (${Object.values(row).map(q).join(",")});`);
  }
  db.close();
  return out.join("\n") + "\n";
}

test("backup drops chat rows but keeps the schema and quoted SQL in other notes", () => {
  const dump = buildDump() + "INSERT INTO captures (id,idempotency_key,user_email,source,text,client_time,timezone,model,created_at) VALUES ('x','x','x','x','INSERT INTO chat_messages VALUES (1);','x','x','x','x');\n";
  const chat = "INSERT INTO \"chat_messages\" VALUES (1,'x','42:0','user','private; it''s\nmultiline','x');\n";
  const clean = withoutChatMessages(dump + chat);
  assert.equal(clean, dump + "\n");
  assert.equal(verifyDump(clean, MIGRATIONS).tables.find((t) => t.name === "chat_messages").rows, 0);
});

test("backup verify: complete dump passes and reports counts only", () => {
  const r = verifyDump(buildDump(), MIGRATIONS);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tables.map((t) => t.name), expectedTables(MIGRATIONS));
  const count = Object.fromEntries(r.tables.map((t) => [t.name, t.rows]));
  assert.equal(count.captures, 1);
  assert.equal(count.login_attempts, 2);
  assert.equal(count.transactions, 0);
  assert.doesNotMatch(JSON.stringify(r), /ZZ-SECRET-MARKER/);
});

test("backup verify: a missing migration table fails and is named", () => {
  assert.throws(() => verifyDump(buildDump({ drop: "transactions" }), MIGRATIONS), (e) => {
    assert.match(e.message, /missing table\(s\): .*transactions/);
    assert.doesNotMatch(e.message, /ZZ-SECRET-MARKER/);
    return true;
  });
});

test("backup verify: truncated dump fails without echoing data", () => {
  const full = buildDump();
  const cut = full.slice(0, full.indexOf(MARKER) + 12); // stops inside the INSERT that holds the marker
  assert.throws(() => verifyDump(cut, MIGRATIONS), (e) => {
    assert.match(e.message, /could not be loaded/);
    assert.doesNotMatch(e.message, /ZZ-SECRET|ข้าว/);
    return true;
  });
});

test("backup verify: empty and schema-less input fail", () => {
  assert.throws(() => verifyDump("", MIGRATIONS), /dump is empty/);
  assert.throws(() => verifyDump("   \n", MIGRATIONS), /dump is empty/);
  assert.throws(() => verifyDump("SELECT 1;", MIGRATIONS), /no CREATE TABLE/);
  assert.throws(() => verifyDump(undefined, MIGRATIONS), /dump is empty/);
});

test("backup verify: extra tables (e.g. Cloudflare's d1_migrations) are allowed", () => {
  const r = verifyDump(buildDump({ extra: true }), MIGRATIONS);
  assert.equal(r.ok, true);
  assert.ok(!r.tables.some((t) => t.name === "d1_migrations"));
});

test("backup verify CLI: prints name<TAB>rows, exit 0; failure prints no data, exit 1", () => {
  const dir = mkdtempSync(join(tmpdir(), "plos-backup-"));
  const good = join(dir, "good.sql"), bad = join(dir, "bad.sql");
  writeFileSync(good, buildDump());
  writeFileSync(bad, buildDump({ drop: "tasks" }));
  const script = join(root, "scripts", "d1-backup-verify.mjs");
  const ok = spawnSync(process.execPath, ["--no-warnings", script, good], { encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^captures\t1$/m);
  for (const line of ok.stdout.trim().split("\n")) assert.match(line, /^[a-z0-9_]+\t\d+$/);
  assert.doesNotMatch(ok.stdout + ok.stderr, /ZZ-SECRET-MARKER/);
  const no = spawnSync(process.execPath, ["--no-warnings", script, bad], { encoding: "utf8" });
  assert.equal(no.status, 1);
  assert.match(no.stderr, /backup verification failed: missing table\(s\): tasks/);
  assert.doesNotMatch(no.stdout + no.stderr, /ZZ-SECRET-MARKER/);
  const none = spawnSync(process.execPath, ["--no-warnings", script, join(dir, "absent.sql")], { encoding: "utf8" });
  assert.equal(none.status, 1);
});
