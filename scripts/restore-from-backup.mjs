// Turns a Drive backup (ecosystem-backup-v1, or Settings → Download all data = plos-export-v1) into SQL
// that puts the Life OS rows back. Offline: never contacts Cloudflare, never prints row contents.
//   node scripts/restore-from-backup.mjs backup.json --check            # count rows only
//   node scripts/restore-from-backup.mjs backup.json restore.sql        # write SQL (INSERT OR REPLACE)
//   node scripts/restore-from-backup.mjs backup.json restore.sql --study study.json   # also save the Study OS part
// Then load into a NEW or the real database with: wrangler d1 execute plos-db --remote --file restore.sql
// INSERT OR REPLACE only adds or overwrites rows by id; it never deletes rows that are not in the file.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { LIFE_TABLES } from "../src/backup.js";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("bad number"); return String(v); }
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "string") return `'${v.replace(/'/g, "''")}'`;
  throw new Error("unsupported value type");
};

/** @returns {{ sql: string, counts: Record<string, number>, study: any }} */
export function buildRestore(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  let life, study = null;
  if (data && data.format === "ecosystem-backup-v1") { life = data.life; study = data.study ?? null; }
  else if (data && data.format === "plos-export-v1") life = data;
  else throw new Error("not a Life OS / ecosystem backup file");
  if (!life || life.format !== "plos-export-v1") throw new Error("backup has no Life OS data");
  const counts = {}, out = ["PRAGMA foreign_keys=OFF;"];
  for (const t of LIFE_TABLES) {
    const rows = life[t];
    if (rows === undefined) continue; // an older backup may lack newer tables
    if (!Array.isArray(rows)) throw new Error(`table ${t} is not a list`);
    counts[t] = rows.length;
    for (const r of rows) {
      const cols = Object.keys(r);
      if (!cols.length || !cols.every((c) => IDENT.test(c))) throw new Error(`bad column name in ${t}`);
      out.push(`INSERT OR REPLACE INTO ${t} (${cols.join(",")}) VALUES (${cols.map((c) => lit(r[c])).join(",")});`);
    }
  }
  return { sql: out.join("\n") + "\n", counts, study };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, outFile, ...rest] = process.argv.slice(2);
  if (!file) { console.error("usage: restore-from-backup.mjs backup.json (--check | restore.sql [--study study.json])"); process.exit(2); }
  try {
    const { sql, counts, study } = buildRestore(readFileSync(file, "utf8"));
    if (outFile && outFile !== "--check") writeFileSync(outFile, sql);
    const i = rest.indexOf("--study");
    if (i >= 0 && rest[i + 1]) { if (!study) throw new Error("this backup has no Study OS part"); writeFileSync(rest[i + 1], JSON.stringify(study, null, 1)); }
    for (const [t, n] of Object.entries(counts)) console.log(`${t}: ${n}`);
    console.log(outFile && outFile !== "--check" ? `wrote ${outFile}` : "checked only, nothing written");
  } catch (e) { console.error("error: " + e.message); process.exit(1); }
}
