CREATE TABLE chrome_joined_groups (
  group_id TEXT PRIMARY KEY REFERENCES facebook_groups(id) ON DELETE CASCADE,
  confirmed_source TEXT NOT NULL,
  observed_at INTEGER NOT NULL
) STRICT;
