// Verifies a D1 SQL export is complete and loadable WITHOUT printing any row data.
// Used by .github/workflows/d1-backup.yml before the dump is encrypted. Read-only: never contacts Cloudflare.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const TABLES_SQL = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name";
const fail = (check) => { throw new Error(check); };

// Keep the schema for restores. Skip quoted strings so a note containing SQL stays intact.
export function withoutChatMessages(sql) {
  return sql.replace(/'(?:''|[^'])*'|INSERT\s+INTO\s+["\x60\[]?chat_messages["\x60\]]?\s*(?:\([^)]*\)\s*)?VALUES\s*(?:'(?:''|[^'])*'|[^';])*;/gi,
    (match) => match.startsWith("'") ? match : "");
}

/** Tables every backup must contain: whatever the repository's migrations create. */
export function expectedTables(migrationsDir) {
  const db = new DatabaseSync(":memory:");
  try {
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith(".sql")).sort())
      db.exec(readFileSync(join(migrationsDir, f), "utf8"));
    return db.prepare(TABLES_SQL).all().map((r) => r.name);
  } finally { db.close(); }
}

/**
 * @returns {{ ok: true, tables: { name: string, rows: number }[] }}
 * @throws Error whose message names the failed check and never contains dump contents.
 */
export function verifyDump(sqlText, migrationsDir) {
  if (typeof sqlText !== "string" || !sqlText.trim()) fail("dump is empty");
  if (!/CREATE TABLE/i.test(sqlText)) fail("dump contains no CREATE TABLE statement");
  const expected = expectedTables(migrationsDir);
  if (!expected.length) fail("no tables defined by migrations");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    // SQLite error text can echo fragments of the offending statement, so it is deliberately discarded.
    try { db.exec(sqlText); } catch { fail("dump could not be loaded into SQLite (truncated or malformed)"); }
    let integrity;
    try { integrity = db.prepare("PRAGMA integrity_check").all(); } catch { fail("integrity_check could not run"); }
    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== "ok") fail("integrity_check did not return ok");
    const present = new Set(db.prepare(TABLES_SQL).all().map((r) => r.name));
    const missing = expected.filter((t) => !present.has(t));
    if (missing.length) fail(`missing table(s): ${missing.join(", ")}`);
    // Table names come from this repository's migrations, not from the dump, so they are safe to interpolate.
    const tables = expected.map((name) => ({ name, rows: Number(db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n) }));
    return { ok: true, tables };
  } finally { db.close(); }
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  const file = process.argv[2];
  try {
    if (!file) fail("usage: node scripts/d1-backup-verify.mjs <dump.sql>");
    let text;
    try { text = readFileSync(file, "utf8"); } catch { fail("dump file could not be read"); }
    const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
    const redact = process.argv[3] === "--omit-chat";
    if (redact) text = withoutChatMessages(text);
    const { tables } = verifyDump(text, migrations);
    if (redact) {
      if (tables.find((t) => t.name === "chat_messages")?.rows) fail("chat messages still present");
      writeFileSync(file, text);
    }
    for (const t of tables) console.log(`${t.name}\t${t.rows}`);
  } catch (e) {
    console.error(`backup verification failed: ${e.message}`);
    process.exit(1);
  }
}
