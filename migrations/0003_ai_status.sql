-- Track whether AI actually read each capture, so unread ones can be re-read later (CAP re-read).
ALTER TABLE captures ADD COLUMN ai_status TEXT;          -- ok | fallback | failed | reprocessing | user_handled | gave_up
ALTER TABLE captures ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE captures ADD COLUMN reprocessed_at TEXT;
CREATE INDEX captures_ai_status ON captures(user_email, ai_status);

-- Backfill from stored results.
UPDATE captures SET ai_status = 'fallback' WHERE result_json IS NOT NULL AND json_extract(result_json, '$.fallback') IS NOT NULL;
UPDATE captures SET ai_status = 'failed' WHERE ai_status IS NULL AND result_json IS NOT NULL
  AND json_extract(result_json, '$.overall') = 'failed' AND json_extract(result_json, '$.reason') LIKE 'ai_%';
UPDATE captures SET ai_status = 'ok' WHERE ai_status IS NULL;
