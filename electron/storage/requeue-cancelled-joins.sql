CREATE TABLE page_join_targets_next (
  page_id TEXT NOT NULL,
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES page_join_batches(id),
  position INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','checking','sending','joined','requested','manual','unsupported','failed','unknown','cancelled')),
  reason TEXT,
  PRIMARY KEY(batch_id,url)
) STRICT;
INSERT INTO page_join_targets_next SELECT * FROM page_join_targets;
DROP TABLE page_join_targets;
ALTER TABLE page_join_targets_next RENAME TO page_join_targets;
CREATE INDEX page_join_work ON page_join_targets(batch_id,status,position);
CREATE UNIQUE INDEX page_join_live_target ON page_join_targets(page_id,url) WHERE status<>'cancelled';
