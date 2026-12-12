-- سُعرة reminders by Web Push (v16.5). Additive only. The functions also create these tables on first use
-- (CREATE ... IF NOT EXISTS), so applying this file is optional.
CREATE TABLE IF NOT EXISTS push_config (id TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint    TEXT PRIMARY KEY,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  tz          TEXT NOT NULL DEFAULT 'Asia/Riyadh',
  plan        TEXT NOT NULL DEFAULT '[]',   -- JSON [{ key, day, at, title, body, action }] prepared by the app
  sent        TEXT NOT NULL DEFAULT '{}',   -- JSON { 'YYYY-MM-DD:key': ms } items already sent
  fails       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
