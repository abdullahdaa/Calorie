-- سُعرة cloud sync — D1 (binding DB, database su3rah-db).
-- Apply:  npx wrangler d1 migrations apply su3rah-db --remote
-- Additive only: CREATE ... IF NOT EXISTS. Nothing is dropped or altered.
-- Rows are always scoped by google_sub (taken from the verified session cookie, never from a request body).
-- Deletions are soft: deleted = 1. Rows are never hard-deleted.

CREATE TABLE IF NOT EXISTS meals (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,            -- JSON
  updated_at  INTEGER NOT NULL,            -- ms since epoch (client clock)
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_meals_sub_updated ON meals (google_sub, updated_at);

CREATE TABLE IF NOT EXISTS chats (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_chats_sub_updated ON chats (google_sub, updated_at);

CREATE TABLE IF NOT EXISTS weights (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_weights_sub_updated ON weights (google_sub, updated_at);

CREATE TABLE IF NOT EXISTS settings (
  google_sub  TEXT    PRIMARY KEY,
  payload     TEXT    NOT NULL,            -- JSON (goal / name / reply length only — never API keys or tokens)
  updated_at  INTEGER NOT NULL
);
