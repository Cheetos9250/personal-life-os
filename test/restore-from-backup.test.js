// Restore from a Drive backup: generated SQL rebuilds the same rows in a real SQLite schema (the migrations).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { buildRestore } from "../scripts/restore-from-backup.mjs";
import { lifeExport, LIFE_TABLES } from "../src/backup.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const schema = () => { const db = new DatabaseSync(":memory:"); const d = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(d).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, d), "utf8")); return db; };

test("backup → SQL → empty database gives back the same rows (quotes, newlines, NULL, unicode)", async () => {
  const src = makeD1();
  const text = "it's \"quoted\"\nสวัสดี 🐳; DROP TABLE tasks;--";
  await src.prepare("INSERT INTO journal_entries (id,user_email,day,mood,text,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").bind("j1", ME, "2030-01-01", null, text, "x", "x").run();
  const life = await lifeExport(src, ME);
  const { sql, counts, study } = buildRestore(JSON.stringify({ format: "ecosystem-backup-v1", life, study: { sheets: {} }, study_error: null }));
  assert.equal(counts.journal_entries, 1); assert.deepEqual(study, { sheets: {} });
  const dst = schema(); dst.exec(sql);
  const row = dst.prepare("SELECT * FROM journal_entries").get();
  assert.equal(row.text, text); assert.equal(row.mood, null); assert.equal(row.id, "j1");
  assert.equal(dst.prepare("SELECT count(*) c FROM tasks").get().c, 0); // table still there
});

test("restoring twice, or over existing rows, never duplicates (INSERT OR REPLACE by id)", async () => {
  const src = makeD1();
  await src.prepare("INSERT INTO journal_entries (id,user_email,day,mood,text,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").bind("j1", ME, "2030-01-01", null, "backup text", "x", "x").run();
  const { sql } = buildRestore(JSON.stringify({ format: "plos-export-v1", ...(await lifeExport(src, ME)) }));
  const dst = schema();
  dst.exec("INSERT INTO journal_entries (id,user_email,day,mood,text,created_at,updated_at) VALUES ('j1','me@example.com','2030-01-01',NULL,'edited later','x','x')");
  dst.exec(sql); dst.exec(sql);
  assert.equal(dst.prepare("SELECT count(*) c FROM journal_entries").get().c, 1);
  assert.equal(dst.prepare("SELECT text FROM journal_entries").get().text, "backup text");
});

test("every Life OS table in the backup list exists in the schema", () => {
  const db = schema(); for (const t of LIFE_TABLES) assert.doesNotThrow(() => db.prepare(`SELECT * FROM ${t} LIMIT 0`).all(), t);
});

test("rejects other files and unsafe column names", () => {
  assert.throws(() => buildRestore("{\"hello\":1}"), /not a Life OS/);
  assert.throws(() => buildRestore("nope"));
  const life = { format: "plos-export-v1", tasks: [{ "id); DROP TABLE tasks;--": 1 }] };
  assert.throws(() => buildRestore({ format: "ecosystem-backup-v1", life }), /bad column/);
});

test("older backup without newer tables still restores what it has", () => {
  const { counts } = buildRestore({ format: "ecosystem-backup-v1", life: { format: "plos-export-v1", tasks: [] } });
  assert.deepEqual(counts, { tasks: 0 });
});
