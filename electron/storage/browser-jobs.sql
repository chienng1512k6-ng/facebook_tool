ALTER TABLE schedules ADD COLUMN post_delay INTEGER NOT NULL DEFAULT 180 CHECK(post_delay BETWEEN 1 AND 86400);
ALTER TABLE runs ADD COLUMN post_delay INTEGER NOT NULL DEFAULT 180 CHECK(post_delay BETWEEN 1 AND 86400);
CREATE TRIGGER immutable_run_post_delay
BEFORE UPDATE OF post_delay ON runs WHEN NEW.post_delay != OLD.post_delay
BEGIN
  SELECT RAISE(ABORT, 'immutable_run_post_delay');
END;

CREATE TABLE browser_job_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  post_after INTEGER NOT NULL DEFAULT 0,
  join_after INTEGER NOT NULL DEFAULT 0,
  post_default INTEGER NOT NULL DEFAULT 180 CHECK(post_default BETWEEN 1 AND 86400),
  blocked_reason TEXT CHECK(blocked_reason IN ('posting_restricted','verification')),
  blocked_at INTEGER
) STRICT;
INSERT INTO browser_job_state(id) VALUES(1);

CREATE TABLE page_join_batches (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  delay_seconds INTEGER NOT NULL CHECK(delay_seconds BETWEEN 1 AND 86400),
  status TEXT NOT NULL CHECK(status IN ('queued','paused','cancelled','done')),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE page_join_targets (
  page_id TEXT NOT NULL,
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES page_join_batches(id),
  position INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','checking','sending','joined','requested','manual','unsupported','failed','unknown','cancelled')),
  reason TEXT,
  PRIMARY KEY(page_id,url)
) STRICT;
CREATE INDEX page_join_work ON page_join_targets(batch_id,status,position);
