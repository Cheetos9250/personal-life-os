// Minimal Cloudflare D1 API over node:sqlite, for integration tests (same SQL dialect: SQLite).
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const clean = (a) => a.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));

export function makeD1({ failOn } = {}) {
  const db = new DatabaseSync(":memory:");
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => { guard(sql); return db.prepare(sql).get(...clean(args)) ?? null; },
    all: async () => { guard(sql); return { results: db.prepare(sql).all(...clean(args)) }; },
    run: async () => { guard(sql); const r = db.prepare(sql).run(...clean(args)); return { meta: { changes: r.changes } }; },
    runSync: () => { guard(sql); if (/^\s*SELECT/i.test(sql)) return { results: db.prepare(sql).all(...clean(args)), meta: { changes: 0 } }; const r = db.prepare(sql).run(...clean(args)); return { meta: { changes: r.changes } }; },
  });
  const guard = (sql) => { if (failOn && failOn.test(sql)) throw new Error("D1_ERROR: simulated outage"); };
  return {
    prepare: (sql) => stmt(sql),
    // Mirrors Cloudflare D1 batch semantics: all statements commit or all roll back.
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const st of statements) results.push({ success: true, ...st.runSync() });
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    raw: db,
  };
}
