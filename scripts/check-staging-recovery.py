#!/usr/bin/env python3
"""Offline SQLite backup and restore rehearsal with SYNTHETIC data only.

This is not a claim to have exercised Cloudflare D1 Time Travel.
"""
import sqlite3
from pathlib import Path

MIGRATIONS = sorted(Path("migrations").glob("[0-9][0-9][0-9][0-9]_*.sql"))
assert [x.name[:4] for x in MIGRATIONS] == [f"{i:04d}" for i in range(1,len(MIGRATIONS)+1)]
NOW = "2026-11-12T09:00:00Z"

def db():
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn

original = db()
for file in MIGRATIONS:
    original.executescript(file.read_text(encoding="utf-8"))

original.execute("""INSERT INTO external_tasks
  (id,user_email,source,source_id,title,status,synced_at)
  VALUES ('ext-001','owner','notion','synthetic-001','Synthetic exercise','open',?)""", (NOW,))
original.execute("""INSERT INTO sync_state
  (user_email,source,last_ok_at,open_count)
  VALUES ('owner','notion',?,1)""", (NOW,))
original.execute("""INSERT INTO captures
  (id,idempotency_key,user_email,source,text,created_at)
  VALUES ('capture-001','idem-synthetic-001','owner','quick_capture','Synthetic note only',?)""", (NOW,))
original.execute("""INSERT INTO app_sessions
  (sid,user_email,mode,issued_at,expires_at)
  VALUES ('session-synthetic','owner','public',?,'2026-11-12T11:00:00Z')""", (NOW,))
original.execute("""INSERT INTO activity_log
  (id,user_email,at,actor,action)
  VALUES ('audit-001','owner',?,'system','synthetic_backup')""", (NOW,))
original.execute("""INSERT INTO balance_accounts
 (id,user_email,name,kind,currency,created_at,updated_at)
 VALUES ('acc-synthetic','owner','Synthetic savings','bank','THB',?,?)""",(NOW,NOW))
original.execute("""INSERT INTO account_balance_snapshots
 (id,user_email,account_id,balance_satang,currency,observed_at,created_at,source,idempotency_key)
 VALUES ('bal-synthetic','owner','acc-synthetic',74911,'THB',?,?,'manual','synthetic-balance-key')""",(NOW,NOW))
original.execute("""INSERT INTO routine_entries
 (id,user_email,activity,category,status,entry_date,notes,source_capture_id,idempotency_key,request_json,last_action_id,created_at,updated_at)
 VALUES ('rtn-synthetic','owner','Synthetic reading','study','planned','2026-11-12','','capture-001','synthetic-routine-key','{}','routine-op',?,?)""",(NOW,NOW))
original.commit()

def verify(snapshot):
    assert snapshot.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    assert list(snapshot.execute("PRAGMA foreign_key_check")) == []
    assert snapshot.execute("SELECT title FROM external_tasks WHERE id='ext-001'").fetchone() == ("Synthetic exercise",)
    assert snapshot.execute("SELECT open_count FROM sync_state WHERE user_email='owner'").fetchone() == (1,)
    assert snapshot.execute("SELECT text FROM captures WHERE id='capture-001'").fetchone() == ("Synthetic note only",)
    assert snapshot.execute("SELECT mode FROM app_sessions WHERE sid='session-synthetic'").fetchone() == ("public",)
    assert snapshot.execute("SELECT action FROM activity_log WHERE id='audit-001'").fetchone() == ("synthetic_backup",)
    assert snapshot.execute("SELECT name,kind FROM balance_accounts WHERE id='acc-synthetic'").fetchone() == ("Synthetic savings","bank")
    assert snapshot.execute("SELECT balance_satang FROM account_balance_snapshots WHERE id='bal-synthetic'").fetchone() == (74911,)

    assert snapshot.execute("SELECT activity,status,source_capture_id FROM routine_entries WHERE id='rtn-synthetic'").fetchone() == ("Synthetic reading","planned","capture-001")

verify(original)

# Snapshot BEFORE a simulated destructive mistake.
snapshot = db()
original.backup(snapshot)
verify(snapshot)

# Simulate unintended deletions/corruption in a running instance.
original.execute("DELETE FROM account_balance_snapshots WHERE id='bal-synthetic'")
original.execute("DELETE FROM balance_accounts WHERE id='acc-synthetic'")
original.execute("DELETE FROM activity_log WHERE id='audit-001'")
original.execute("DELETE FROM routine_entries WHERE id='rtn-synthetic'")
original.execute("DELETE FROM captures WHERE id='capture-001'")
original.execute("DELETE FROM external_tasks WHERE id='ext-001'")
original.execute("UPDATE app_sessions SET revoked_at=? WHERE sid='session-synthetic'", (NOW,))
original.commit()
assert original.execute("SELECT COUNT(*) FROM external_tasks WHERE id='ext-001'").fetchone()[0] == 0

# Restore to a NEW, independent database rather than modifying production.
recovered = db()
snapshot.backup(recovered)
verify(recovered)
assert original.execute("SELECT COUNT(*) FROM external_tasks WHERE id='ext-001'").fetchone()[0] == 0

# Also confirm a portable SQL export is internally consistent.
exported = "\n".join(snapshot.iterdump())
from_export = db()
# sqlite iterdump may INSERT child rows before parent tables exist. Disable FK
# ONLY during the synthetic import; validate all links after it completes.
from_export.execute("PRAGMA foreign_keys=OFF")
from_export.executescript(exported)
from_export.execute("PRAGMA foreign_keys=ON")
verify(from_export)

print("PASS: synthetic SQLite backup captured consistent app, auth and Notion state")
print("PASS: restore to a separate database recovered all seeded records and audit history")
print("PASS: SQL dump re-import verified integrity and foreign keys")
print("NOTE: D1 Time Travel must still be rehearsed on real isolated Staging")

