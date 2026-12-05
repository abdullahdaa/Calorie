-- سُعرة — sync step 2 (D1 su3rah-db). Additive only: CREATE ... IF NOT EXISTS. Nothing is dropped or altered.
-- Apply:  npx wrangler d1 migrations apply su3rah-db --remote
-- Rows are always scoped by google_sub taken from the verified session cookie, never from a request body.
-- Deletions are soft (deleted = 1); rows are never hard-deleted.

-- My Products / Recipes: same shape as meals. A product payload keeps only its photo id (thumbId), never image bytes.
CREATE TABLE IF NOT EXISTS products (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_products_sub_updated ON products (google_sub, updated_at);

CREATE TABLE IF NOT EXISTS recipes (
  id          TEXT    NOT NULL,
  google_sub  TEXT    NOT NULL,
  payload     TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_recipes_sub_updated ON recipes (google_sub, updated_at);

-- Photos: one compressed image per row (data URL, WebP/JPEG, <= 300 KB per request). Meals / products reference them by id.
CREATE TABLE IF NOT EXISTS photos (
  google_sub  TEXT    NOT NULL,
  id          TEXT    NOT NULL,
  data        TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (google_sub, id)
);
CREATE INDEX IF NOT EXISTS idx_photos_sub_updated ON photos (google_sub, updated_at);

-- Per-user secrets. gemini_key_enc is AES-GCM ciphertext ("v1.<iv>.<ct>", key = env ENCRYPTION_KEY). Never plaintext.
CREATE TABLE IF NOT EXISTS user_secrets (
  google_sub      TEXT    PRIMARY KEY,
  gemini_key_enc  TEXT    NOT NULL,
  updated_at      INTEGER NOT NULL
);
