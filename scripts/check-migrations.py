#!/usr/bin/env python3
"""Test all sequential migrations against local SQLite; never touch Cloudflare D1."""
from pathlib import Path
import sqlite3

migrations = sorted(Path("migrations").glob("[0-9][0-9][0-9][0-9]_*.sql"))
expected = [f"{i:04d}" for i in range(1, len(migrations) + 1)]
assert [x.name[:4] for x in migrations] == expected, (
    f"Migration sequence is missing/duplicated: {[m.name for m in migrations]}"
)

def connection():
    c = sqlite3.connect(":memory:")
    c.execute("PRAGMA foreign_keys=ON")
    return c

def run(c, file):
    c.executescript(file.read_text(encoding="utf-8"))

def validate(c, seeded=False):
    tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    names = {"captures","capture_items","tasks","events","transactions",
             "sync_state","external_tasks","app_sessions","activity_log","login_attempts",
             "balance_accounts","account_balance_snapshots","routine_entries"}
    assert names <= tables, f"Missing tables: {names - tables}"
    def cols(table):
        return {r[1] for r in c.execute("PRAGMA table_info(" + table + ")")}
    assert {"sid","user_email","mode","expires_at","revoked_at"} <= cols("app_sessions")
    assert {"first_missing_at","last_missing_at","missing_runs"} <= cols("external_tasks")
    assert {"last_import_at","active_run_id","suspicious_runs"} <= cols("sync_state")
    assert {"ai_status","retry_count"} <= cols("captures")
    assert {"user_email","kind","archived_at"} <= cols("balance_accounts")
    assert {"account_id","balance_satang","idempotency_key","deleted_at"} <= cols("account_balance_snapshots")
    assert {"status","entry_date","occurred_at","version","last_action_id","source_capture_id"} <= cols("routine_entries")
    assert c.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert list(c.execute("PRAGMA foreign_key_check")) == []
    if seeded:
        task = c.execute("SELECT title,status,missing_runs,first_missing_at FROM external_tasks WHERE id='ext-pre'").fetchone()
        assert task == ("Keep existing task","open",0,None), task
        state = c.execute("SELECT open_count,suspicious_runs,last_import_at FROM sync_state WHERE user_email='owner'").fetchone()
        assert state == (1,0,None), state
    try:
        c.execute("INSERT INTO app_sessions VALUES ('x','owner','invalid','now','later',NULL)")
        raise AssertionError("Invalid session mode passed CHECK")
    except sqlite3.IntegrityError:
        pass

fresh = connection()
for migration in migrations: run(fresh, migration)
validate(fresh)
print(f"PASS: clean install applies {len(migrations)}/{len(migrations)} migrations")

upgrade = connection()
for migration in migrations[:4]: run(upgrade, migration)
upgrade.execute("""INSERT INTO external_tasks (id,user_email,source,source_id,title,status,synced_at)
VALUES ('ext-pre','owner','notion','task-001','Keep existing task','open','2026-11-01T00:00:00Z')""")
upgrade.execute("""INSERT INTO sync_state (user_email,source,last_ok_at,open_count)
VALUES ('owner','notion','2026-11-01T00:00:00Z',1)""")
upgrade.commit()
for migration in migrations[4:]: run(upgrade, migration)
validate(upgrade, seeded=True)
print(f"PASS: upgrade existing Notion rows from 0004 through {len(migrations):04d}")
print("PASS: all checks offline; no production credentials or data")

