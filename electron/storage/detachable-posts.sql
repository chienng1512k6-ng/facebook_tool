-- Replace only the source-post link. Keeping the schedules table in place
-- preserves its IDs, snapshots, groups, and the immutable runs.schedule_id.
-- Foreign keys stay enabled throughout the surrounding migration transaction.
ALTER TABLE schedules ADD COLUMN detached_post_id TEXT REFERENCES posts ON DELETE SET NULL;
UPDATE schedules SET detached_post_id=post_id;
DROP INDEX schedules_post;
ALTER TABLE schedules DROP COLUMN post_id;
ALTER TABLE schedules RENAME COLUMN detached_post_id TO post_id;
CREATE INDEX schedules_post ON schedules(post_id);
