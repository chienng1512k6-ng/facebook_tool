CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY CHECK(version>0),
  name TEXT NOT NULL UNIQUE,
  applied_at INTEGER NOT NULL CHECK(applied_at>=0),
  source_kind TEXT NOT NULL CHECK(source_kind IN ('schema','legacy_json','fresh_install')),
  source_digest TEXT,
  CHECK ((source_kind='legacy_json')=(source_digest IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX single_import ON schema_migrations((1)) WHERE source_kind!='schema';

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY CHECK(key IN ('timezone','appearance')),
  value_json TEXT NOT NULL CHECK(json_valid(value_json)),
  updated_at INTEGER NOT NULL CHECK(updated_at>=0)
) STRICT;

CREATE TABLE facebook_accounts (
  id INTEGER PRIMARY KEY CHECK(id=1),
  label TEXT NOT NULL DEFAULT 'Facebook',
  browser TEXT NOT NULL DEFAULT 'auto' CHECK(browser IN ('auto','chrome','msedge')),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;

CREATE TABLE group_categories (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  name TEXT NOT NULL CHECK(length(trim(name))>0),
  short_name TEXT NOT NULL DEFAULT '',
  color TEXT CHECK(length(color)=7 AND substr(color,1,1)='#' AND substr(color,2) NOT GLOB '*[^a-fA-F0-9]*'),
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE INDEX categories_order ON group_categories(position,id);

CREATE TABLE facebook_groups (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  account_id INTEGER NOT NULL DEFAULT 1 REFERENCES facebook_accounts ON DELETE RESTRICT,
  category_id TEXT REFERENCES group_categories ON DELETE SET NULL,
  name TEXT NOT NULL CHECK(length(trim(name))>0),
  canonical_url TEXT NOT NULL UNIQUE CHECK(canonical_url GLOB 'https://www.facebook.com/groups/?*' AND substr(canonical_url,33) NOT GLOB '*[^a-z0-9._-]*'),
  legacy_gid TEXT,
  members_label TEXT,
  avatar_colors_json TEXT CHECK(avatar_colors_json IS NULL OR (json_valid(avatar_colors_json) AND json_type(avatar_colors_json)='array' AND json_array_length(avatar_colors_json)=2)),
  selected INTEGER NOT NULL DEFAULT 1 CHECK(selected IN (0,1)),
  archived_at INTEGER CHECK(archived_at>=0),
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE INDEX groups_category ON facebook_groups(category_id,position);
CREATE INDEX groups_active ON facebook_groups(account_id,archived_at,position);

CREATE TABLE templates (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  name TEXT NOT NULL CHECK(length(trim(name))>0),
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE INDEX templates_category ON templates(category,name);

CREATE TABLE posts (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  template_id TEXT REFERENCES templates ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','archived')),
  is_current INTEGER NOT NULL DEFAULT 0 CHECK(is_current IN (0,1)),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE UNIQUE INDEX current_post ON posts(is_current) WHERE is_current=1;
CREATE INDEX posts_status ON posts(status,updated_at);
CREATE INDEX posts_template ON posts(template_id);

CREATE TABLE post_images (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  post_id TEXT NOT NULL REFERENCES posts ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  asset_key TEXT NOT NULL CHECK(length(asset_key)=64 AND asset_key NOT GLOB '*[^0-9a-f]*'),
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/gif','image/webp')),
  byte_size INTEGER NOT NULL CHECK(byte_size>0),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  UNIQUE(post_id,position)
) STRICT;
CREATE INDEX image_asset ON post_images(asset_key);

CREATE TABLE schedules (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  post_id TEXT NOT NULL REFERENCES posts ON DELETE RESTRICT,
  due_at INTEGER NOT NULL CHECK(due_at>=0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','missed','cancelled','dispatched')),
  title_snapshot TEXT NOT NULL,
  body_snapshot TEXT NOT NULL,
  images_snapshot_json TEXT NOT NULL CHECK(json_valid(images_snapshot_json) AND json_type(images_snapshot_json)='array'),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE INDEX schedules_due ON schedules(status,due_at);
CREATE INDEX schedules_post ON schedules(post_id);

CREATE TABLE schedule_groups (
  schedule_id TEXT NOT NULL REFERENCES schedules ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES facebook_groups ON DELETE RESTRICT,
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  PRIMARY KEY(schedule_id,group_id),
  UNIQUE(schedule_id,position)
) STRICT;
CREATE INDEX schedule_group_id ON schedule_groups(group_id);
CREATE TRIGGER archive_in_use BEFORE UPDATE OF archived_at ON facebook_groups
WHEN NEW.archived_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM schedule_groups g JOIN schedules s ON s.id=g.schedule_id
  WHERE g.group_id=NEW.id AND s.status IN ('scheduled','missed')
) BEGIN SELECT RAISE(ABORT,'group_has_pending_schedule'); END;

CREATE TABLE runs (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  account_id INTEGER NOT NULL DEFAULT 1 REFERENCES facebook_accounts ON DELETE RESTRICT,
  schedule_id TEXT UNIQUE REFERENCES schedules ON DELETE RESTRICT,
  source_post_id TEXT REFERENCES posts ON DELETE SET NULL,
  title_snapshot TEXT NOT NULL,
  body_snapshot TEXT NOT NULL,
  images_snapshot_json TEXT NOT NULL CHECK(json_valid(images_snapshot_json) AND json_type(images_snapshot_json)='array'),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','paused','completed','partial_failed','failed','cancelled','interrupted')),
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  started_at INTEGER CHECK(started_at>=created_at),
  finished_at INTEGER CHECK(finished_at>=coalesce(started_at,created_at))
) STRICT;
CREATE INDEX runs_status ON runs(status,created_at);
CREATE INDEX runs_source ON runs(source_post_id);
CREATE INDEX runs_account ON runs(account_id);
CREATE TRIGGER immutable_run BEFORE UPDATE OF title_snapshot,body_snapshot,images_snapshot_json,schedule_id ON runs
BEGIN SELECT RAISE(ABORT,'immutable_run_snapshot'); END;

CREATE TABLE run_targets (
  id TEXT PRIMARY KEY CHECK(length(trim(id))>0),
  run_id TEXT NOT NULL REFERENCES runs ON DELETE RESTRICT,
  group_id TEXT REFERENCES facebook_groups ON DELETE SET NULL,
  name_snapshot TEXT NOT NULL,
  url_snapshot TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','prepared','confirmed_posted','failed','cancelled','interrupted')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  error_code TEXT,
  started_at INTEGER CHECK(started_at>=0),
  prepared_at INTEGER CHECK(prepared_at>=coalesce(started_at,0)),
  confirmed_at INTEGER CHECK(prepared_at IS NOT NULL AND confirmed_at>=prepared_at OR confirmed_at IS NULL),
  finished_at INTEGER CHECK(finished_at>=coalesce(started_at,0)),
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
  event_code TEXT NOT NULL CHECK(event_code IN ('created','started','prepared','confirmed_posted','failed','cancelled','interrupted','paused','completed')),
  reason_code TEXT CHECK(reason_code IN ('invalid_group','session_unavailable','fill_failed','user_request')),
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
