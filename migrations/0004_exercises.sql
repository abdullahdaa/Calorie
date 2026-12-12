-- سُعرة — exercise log sync (D1 su3rah-db). Additive only: CREATE ... IF NOT EXISTS. Nothing is dropped or altered.
-- The sync functions also create this table at runtime (functions/_lib/sync.js ensureSyncSchema), so applying it is optional.
-- Apply:  npx wrangler d1 migrations apply su3rah-db --remote
CREATE TABLE IF NOT EXISTS exercises (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_exercises_sub_updated ON exercises (google_sub, updated_at);
