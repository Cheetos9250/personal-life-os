#!/usr/bin/env python3
"""Test all sequential migrations against local SQLite; never touch Cloudflare D1."""
from pathlib import Path
import sqlite3

migrations = sorted(Path("migrations").glob("[0-9][0-9][0-9][0-9]_*.sql"))
expected = [f"{i:04d}" for i in range(1, len(migrations) + 1)]
assert [x.name[:4] for x in migrations] == expected, (
    f"Migration sequence is missing/duplicated: {[m.name for m in migrations]}"
)

def cols(value):
    return set(value.split())

EXPECTED_ADDITIONS = {
    "0001_init.sql": {
        "captures": cols("id idempotency_key user_email source text client_time timezone result_json model created_at"),
        "capture_items": cols("id user_email capture_id item_index type status reasons proposed_json missing_json record_type record_id created_at updated_at"),
        "transactions": cols("id user_email direction amount_satang currency category description occurred_at reference source_capture_id created_by inferred_fields created_at updated_at deleted_at"),
        "tasks": cols("id user_email title notes due priority status estimated_minutes started_at completed_at source_capture_id created_by inferred_fields created_at updated_at deleted_at"),
        "events": cols("id user_email title start end schedule_type location source_capture_id created_by inferred_fields created_at updated_at deleted_at"),
        "ideas": cols("id user_email text tags source_capture_id created_by inferred_fields created_at updated_at deleted_at"),
        "activity_log": cols("id user_email at actor action entity_type entity_id capture_id detail_json"),
        "settings": cols("user_email json updated_at"),
    },
    "0002_login_attempts.sql": {
        "login_attempts": cols("id ip at ok"),
    },
    "0003_ai_status.sql": {
        "captures": cols("ai_status retry_count reprocessed_at"),
    },
    "0004_external_tasks.sql": {
        "external_tasks": cols("id user_email source source_id title due priority study_type life_area task_source url status last_edited synced_at closed_at"),
        "sync_state": cols("user_email source last_ok_at last_attempt_at last_error open_count"),
    },
    "0005_notion_guard.sql": {
        "external_tasks": cols("missing_runs"),
        "sync_state": cols("active_run_id lease_expires_at"),
    },
    "0006_notion_suspicious.sql": {
        "sync_state": cols("suspicious_hash suspicious_runs"),
    },
    "0007_notion_missing_per_row.sql": {
        "external_tasks": cols("first_missing_at last_missing_at"),
        "sync_state": cols("last_import_at"),
    },
    "0008_app_sessions.sql": {
        "app_sessions": cols("sid user_email mode issued_at expires_at revoked_at"),
    },
    "0009_account_balances.sql": {
        "balance_accounts": cols("id user_email name kind currency created_at updated_at archived_at"),
        "account_balance_snapshots": cols("id user_email account_id balance_satang currency observed_at created_at source idempotency_key deleted_at"),
    },
    "0010_clips.sql": {
        "clips": cols("id user_email url platform title author thumbnail_url caption note summary key_points tags topic ai_status status created_at updated_at deleted_at"),
    },
    "0011_life.sql": {
        "habits": cols("id user_email name created_at updated_at archived_at"),
        "habit_checks": cols("user_email habit_id day created_at"),
        "journal_entries": cols("id user_email day mood text created_at updated_at deleted_at"),
        "goals": cols("id user_email title why target_date status progress steps created_at updated_at deleted_at"),
        "skin_products": cols("id user_email name kind slot opened_at note active created_at updated_at deleted_at"),
        "skin_logs": cols("user_email day am pm rating concerns note created_at updated_at"),
        "skin_photos": cols("id user_email day image note created_at deleted_at"),
    },
    "0012_plan.sql": {
        "inbox_notes": cols("id user_email text created_at processed_at task_id deleted_at"),
        "projects": cols("id user_email name goal_id status created_at updated_at deleted_at"),
        "tasks": cols("project_id goal_id"),
        "bills": cols("id user_email name amount_satang category cycle anchor_day next_due remind_days note active last_paid_at created_at updated_at deleted_at"),
        "checkins": cols("user_email day mood energy energy_am water sleep_hours sleep_quality note created_at updated_at"),
        "study_feed": cols("user_email json fetched_at attempted_at last_error"),
    },
    "0013_telegram.sql": {
        "telegram_link": cols("user_email chat_id linked_at"),
        "notify_log": cols("user_email key sent_at"),
    },
    "0014_google_feed.sql": {
        "google_feed": cols("user_email json pushed_at"),
    },
    "0015_digest_cache.sql": {
        "digest_cache": cols("user_email kind day text created_at"),
    },
    "0016_inbox_stage.sql": {
        "inbox_notes": cols("stage"),
    },
    "0017_ideas_into_inbox.sql": {
        "inbox_notes": cols("created_by updated_at source_capture_id"),
    },
    "0018_chat_messages.sql": {
        "chat_messages": cols("id user_email chat_key role text created_at"),
    },
}

def connection():
    c = sqlite3.connect(":memory:")
    c.execute("PRAGMA foreign_keys=ON")
    return c

def run(c, file):
    c.executescript(file.read_text(encoding="utf-8"))

def schema(c):
    tables = c.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    )
    return {
        table: {row[1] for row in c.execute("PRAGMA table_info(" + table + ")")}
        for (table,) in tables
    }

def assert_migration_additions(c, migration, before):
    expected_additions = EXPECTED_ADDITIONS.get(migration.name)
    assert expected_additions is not None, f"No schema expectations for {migration.name}"
    after = schema(c)
    actual_additions = {
        table: after[table] - before.get(table, set())
        for table in after
        if after[table] - before.get(table, set())
    }
    assert actual_additions == expected_additions, (
        f"{migration.name} schema additions differ: "
        f"expected {expected_additions}, got {actual_additions}"
    )

def validate(c, seeded=False):
    tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    names = {"captures","capture_items","tasks","events","transactions",
             "sync_state","external_tasks","app_sessions","activity_log","login_attempts",
             "balance_accounts","account_balance_snapshots"}
    assert names <= tables, f"Missing tables: {names - tables}"
    def cols(table):
        return {r[1] for r in c.execute("PRAGMA table_info(" + table + ")")}
    assert {"sid","user_email","mode","expires_at","revoked_at"} <= cols("app_sessions")
    assert {"first_missing_at","last_missing_at","missing_runs"} <= cols("external_tasks")
    assert {"last_import_at","active_run_id","suspicious_runs"} <= cols("sync_state")
    assert {"ai_status","retry_count"} <= cols("captures")
    assert {"user_email","kind","archived_at"} <= cols("balance_accounts")
    assert {"account_id","balance_satang","idempotency_key","deleted_at"} <= cols("account_balance_snapshots")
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
for migration in migrations:
    before = schema(fresh)
    run(fresh, migration)
    assert_migration_additions(fresh, migration, before)
validate(fresh)
print(f"PASS: clean install applies {len(migrations)}/{len(migrations)} migrations")
print(f"PASS: schema additions asserted for {len(migrations)} migrations")

upgrade = connection()
for migration in migrations[:4]: run(upgrade, migration)
upgrade.execute("""INSERT INTO external_tasks (id,user_email,source,source_id,title,status,synced_at)
VALUES ('ext-pre','owner','notion','task-001','Keep existing task','open','2026-11-01T00:00:00Z')""")
upgrade.execute("""INSERT INTO sync_state (user_email,source,last_ok_at,open_count)
VALUES ('owner','notion','2026-11-01T00:00:00Z',1)""")
upgrade.commit()
for migration in migrations[4:]:
    before = schema(upgrade)
    run(upgrade, migration)
    assert_migration_additions(upgrade, migration, before)
validate(upgrade, seeded=True)
print(f"PASS: upgrade existing Notion rows from 0004 through {len(migrations):04d}")
print("PASS: all checks offline; no production credentials or data")
