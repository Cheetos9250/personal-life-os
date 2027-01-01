// Turns a Life OS backup (weekly file in Drive, or Settings → Download all data) into SQL for an EMPTY database.
// Offline: it never contacts Cloudflare and never prints what is in a row. Steps: docs/DRIVE_BACKUP.md.
//   node scripts/restore-from-backup.mjs backup.json --check        # try it in memory, write nothing
//   node scripts/restore-from-backup.mjs backup.json restore.sql    # write the SQL
// Both first load the data into an empty in-memory database made from migrations/, so a file that cannot be restored is
// found here. Plain INSERT: loading it into a database that already has these rows stops with an error instead of overwriting them.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { LIFE_TABLES } from "../src/backup.js";

const MAX_STATEMENT = 100_000; // bytes, D1 limit
const PIECE = 60_000;          // long values (photos) are added in pieces of this many bytes
const SHORT = 3_000;           // what stays in the INSERT itself: 18 columns of this size still fit one statement
const bytes = (s) => Buffer.byteLength(s, "utf8");
const quote = (s) => `'${s.replace(/'/g, "''").replace(/\0/g, "'||char(0)||'")}'`; // SQL text cannot hold a NUL itself

function literal(v) {
  if (v === null) return "NULL";
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string") return quote(v);
  throw new Error("a value that SQL cannot hold");
}
/** Cuts on whole characters, by their size in SQL. The first piece is short: it goes into the INSERT. */
function pieces(s) {
  const out = []; let cur = [], size = 0;
  for (const ch of s) {
    const n = bytes(quote(ch)) - 2;
    if (size + n > (out.length ? PIECE : SHORT)) { out.push(cur.join("")); cur = []; size = 0; }
    cur.push(ch); size += n;
  }
  return [...out, cur.join("")];
}

/** @returns {{ sql: string, counts: Record<string, number> }} */
export function buildRestore(text) {
  const data = JSON.parse(text);
  if (data?.format !== "plos-export-v1") throw new Error("this is not a Life OS backup file");
  const counts = {}, out = [];
  for (const t of LIFE_TABLES) {
    if (data[t] === undefined) continue; // made before this table existed
    if (!Array.isArray(data[t])) throw new Error(`table ${t} is not a list`);
    counts[t] = data[t].length;
    data[t].forEach((row, i) => {
      const where = `${t}, row ${i + 1}`;
      if (t === "skin_photos" && !row.image) throw new Error(`${where}: the photo has no picture`);
      const cols = Object.keys(row);
      if (!cols.length || !cols.every((c) => /^[a-z_][a-z0-9_]*$/i.test(c))) throw new Error(`${where}: bad column name`);
      const rest = [];
      const values = cols.map((c) => {
        const v = row[c];
        try {
          if (typeof v !== "string" || bytes(quote(v)) <= SHORT || !row.id) return literal(v);
          const [first, ...more] = pieces(v);
          for (const p of more) rest.push(`UPDATE ${t} SET "${c}"="${c}"||${literal(p)} WHERE id=${literal(row.id)};`);
          return literal(first);
        } catch (e) { throw new Error(`${where}, ${c}: ${e.message}`); }
      });
      const insert = `INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${values.join(",")});`;
      if (bytes(insert) > MAX_STATEMENT) throw new Error(`${where}: too long for one SQL statement`);
      out.push(insert, ...rest);
    });
  }
  return { sql: `${out.join("\n")}\n`, counts };
}
/** Loads the SQL into an empty in-memory database with today's tables and compares the counts. */
export function tryRestore({ sql, counts }) {
  const db = new DatabaseSync(":memory:"), dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  db.exec(sql);
  const got = db.prepare(countQuery(counts)).get();
  for (const t of Object.keys(counts)) if (got[t] !== counts[t]) throw new Error(`${t}: ${counts[t]} rows in the file, ${got[t]} restored`);
}
/** One query that shows the same counts from the restored database. */
export const countQuery = (counts) => `SELECT ${Object.keys(counts).map((t) => `(SELECT count(*) FROM ${t}) AS ${t}`).join(", ")}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, target] = process.argv.slice(2);
  if (!file || !target) { console.error("usage: node scripts/restore-from-backup.mjs backup.json (--check | restore.sql)"); process.exit(2); }
  try {
    const { sql, counts } = buildRestore(readFileSync(file, "utf8"));
    for (const [t, n] of Object.entries(counts)) console.log(`${t}: ${n}`);
    const missing = LIFE_TABLES.filter((t) => !(t in counts));
    if (missing.length) console.log(`WARNING, not in this file: ${missing.join(", ")}. Normal only if the file is older than these tables.`);
    tryRestore({ sql, counts });
    if (target === "--check") console.log("The file can be restored. Nothing was written.");
    else { writeFileSync(target, sql, { flag: "wx" }); console.log(`Wrote ${target}. After loading it, compare the counts above with:\n${countQuery(counts)}`); }
  } catch (e) { console.error(`error: ${e instanceof SyntaxError ? "the file is not complete JSON" : e.message}`); process.exit(1); }
}
