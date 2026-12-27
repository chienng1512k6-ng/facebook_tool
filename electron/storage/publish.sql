ALTER TABLE schedules ADD COLUMN mode TEXT NOT NULL DEFAULT 'prepare' CHECK(mode IN ('prepare','publish'));
ALTER TABLE runs ADD COLUMN mode TEXT NOT NULL DEFAULT 'prepare' CHECK(mode IN ('prepare','publish'));
CREATE TRIGGER immutable_run_mode BEFORE UPDATE OF mode ON runs
BEGIN SELECT RAISE(ABORT,'immutable_run_mode'); END;

ALTER TABLE activity_logs RENAME TO activity_logs_v4;
ALTER TABLE run_targets RENAME TO run_targets_v4;
DROP TRIGGER record_confirmation;
DROP TRIGGER immutable_target;
DROP INDEX target_group;
DROP INDEX target_status;
DROP INDEX target_confirmed;
DROP INDEX logs_run;
DROP INDEX logs_target;
DROP INDEX logs_time;

CREATE TABLE run_targets (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  run_id TEXT NOT NULL REFERENCES runs ON DELETE RESTRICT,
  group_id TEXT REFERENCES facebook_groups ON DELETE SET NULL,
  name_snapshot TEXT NOT NULL,
  url_snapshot TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','prepared','confirmed_posted','failed','cancelled','interrupted','sending','published','pending_review','unknown')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  error_code TEXT,
  started_at INTEGER CHECK(started_at>=0),
  prepared_at INTEGER CHECK(prepared_at>=coalesce(started_at,0)),
  confirmed_at INTEGER CHECK(prepared_at IS NOT NULL AND confirmed_at>=prepared_at OR confirmed_at IS NULL),
  finished_at INTEGER CHECK(finished_at>=coalesce(started_at,0)),
  submitted_at INTEGER CHECK(submitted_at>=started_at),
  post_url TEXT CHECK(post_url IS NULL OR status IN ('published','pending_review')),
  CHECK(status NOT IN ('sending','published','pending_review','unknown') OR submitted_at IS NOT NULL),
  CHECK(status!='prepared' OR prepared_at IS NOT NULL),
  CHECK((status='confirmed_posted')=(confirmed_at IS NOT NULL)),
  UNIQUE(run_id,id), UNIQUE(run_id,position), UNIQUE(run_id,url_snapshot)
) STRICT;
CREATE INDEX target_group ON run_targets(group_id);
CREATE INDEX target_status ON run_targets(status,finished_at);
CREATE INDEX target_confirmed ON run_targets(confirmed_at);
CREATE TRIGGER immutable_target BEFORE UPDATE OF run_id,name_snapshot,url_snapshot,position ON run_targets
BEGIN SELECT RAISE(ABORT,'immutable_target_snapshot'); END;

CREATE TABLE activity_logs (
  id INTEGER PRIMARY KEY,
  run_id TEXT REFERENCES runs ON DELETE RESTRICT,
  target_id TEXT,
  event_code TEXT NOT NULL CHECK(event_code IN ('created','started','prepared','confirmed_posted','failed','cancelled','interrupted','paused','completed','sending','published','pending_review','unknown')),
  reason_code TEXT CHECK(reason_code IN ('invalid_group','session_unavailable','fill_failed','user_request','submit_rejected','submit_unknown','upload_unverified','posting_restricted')),
  actor TEXT NOT NULL CHECK(actor IN ('system','user')),
  occurred_at INTEGER NOT NULL CHECK(occurred_at>=0),
  CHECK(target_id IS NULL OR run_id IS NOT NULL),
  CHECK(event_code!='confirmed_posted' OR (actor='user' AND target_id IS NOT NULL)),
  FOREIGN KEY(run_id,target_id) REFERENCES run_targets(run_id,id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX logs_run ON activity_logs(run_id,occurred_at);
CREATE INDEX logs_target ON activity_logs(target_id,occurred_at);
CREATE INDEX logs_time ON activity_logs(occurred_at);
CREATE TRIGGER record_confirmation AFTER UPDATE OF status ON run_targets
WHEN NEW.status='confirmed_posted' AND OLD.status!='confirmed_posted'
BEGIN INSERT INTO activity_logs(run_id,target_id,event_code,actor,occurred_at)
VALUES(NEW.run_id,NEW.id,'confirmed_posted','user',NEW.confirmed_at); END;

INSERT INTO run_targets(id,run_id,group_id,name_snapshot,url_snapshot,position,status,attempt_count,error_code,started_at,prepared_at,confirmed_at,finished_at)
SELECT id,run_id,group_id,name_snapshot,url_snapshot,position,status,attempt_count,error_code,started_at,prepared_at,confirmed_at,finished_at FROM run_targets_v4;
INSERT INTO activity_logs SELECT * FROM activity_logs_v4;
DROP TABLE activity_logs_v4;
DROP TABLE run_targets_v4;
