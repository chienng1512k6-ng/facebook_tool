CREATE TABLE post_groups (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES facebook_groups(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(post_id,group_id),
  UNIQUE(post_id,position)
) STRICT;
CREATE INDEX post_groups_group ON post_groups(group_id);
INSERT INTO post_groups(post_id,group_id,position)
SELECT p.id,g.id,row_number() OVER (ORDER BY g.position,g.id)-1
FROM posts p CROSS JOIN facebook_groups g
WHERE p.is_current=1 AND g.selected=1 AND g.archived_at IS NULL;
