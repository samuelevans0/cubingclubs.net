-- Current schema for a new database. Run with:
--   wrangler d1 execute cubingclubs --remote --file=schema.sql
-- For an existing database, apply the files in migrations/ instead.

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin    INTEGER DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
, email_verified INTEGER DEFAULT 0, verification_token TEXT DEFAULT '', verification_token_expires TEXT DEFAULT '', reset_token TEXT DEFAULT '', reset_token_expires TEXT DEFAULT '', pending_email TEXT DEFAULT '', email_change_token TEXT DEFAULT '', email_change_token_expires TEXT DEFAULT '', reminder_stage INTEGER NOT NULL DEFAULT 0, reminders_opted_out INTEGER NOT NULL DEFAULT 0, unsubscribe_token TEXT NOT NULL DEFAULT '', reminder_track TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  expires_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS clubs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name              TEXT NOT NULL DEFAULT '',
  city              TEXT NOT NULL DEFAULT '',
  country           TEXT NOT NULL DEFAULT '',
  lat               REAL,
  lng               REAL,
  members           INTEGER DEFAULT 0,
  founded           INTEGER,
  website           TEXT DEFAULT '',
  description       TEXT DEFAULT '',
  logo_url          TEXT DEFAULT '',
  photo_url         TEXT DEFAULT '',
  contact           TEXT DEFAULT '',
  address           TEXT DEFAULT '',
  address_line2     TEXT DEFAULT '',
  state             TEXT DEFAULT '',
  postal_code       TEXT DEFAULT '',
  school_type       TEXT DEFAULT '',
  slug              TEXT DEFAULT '',
  meeting_place_name TEXT DEFAULT '',
  youtube           TEXT DEFAULT '',
  instagram         TEXT DEFAULT '',
  tiktok            TEXT DEFAULT '',
  facebook          TEXT DEFAULT '',
  community_group   TEXT DEFAULT '',
  phone             TEXT DEFAULT '',
  approved          INTEGER DEFAULT 0,
  visible           INTEGER DEFAULT 1,
  denial_message    TEXT DEFAULT '',
  def_time          TEXT DEFAULT '',
  def_end_time      TEXT DEFAULT '',
  def_location_name TEXT DEFAULT '',
  def_address       TEXT DEFAULT '',
  def_address_line2 TEXT DEFAULT '',
  def_city          TEXT DEFAULT '',
  def_state         TEXT DEFAULT '',
  def_country       TEXT DEFAULT '',
  created_at        TEXT DEFAULT (datetime('now')),
  updated_at        TEXT DEFAULT (datetime('now'))
, calendar_url TEXT DEFAULT NULL, submitted_at TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS meetings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id       INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  meeting_type  TEXT DEFAULT '',
  date          TEXT NOT NULL,
  time          TEXT DEFAULT '',
  end_time      TEXT DEFAULT '',
  location_name TEXT NOT NULL DEFAULT '',
  address       TEXT DEFAULT '',
  address_line2 TEXT DEFAULT '',
  city          TEXT DEFAULT '',
  state         TEXT DEFAULT '',
  country       TEXT DEFAULT '',
  notes         TEXT DEFAULT '',
  created_at    TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');

-- Failed sign-in attempts (from migrations/add_auth_attempts.sql)
CREATE TABLE IF NOT EXISTS auth_attempts (
  key        TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_key ON auth_attempts (key, created_at);

-- One club per profile URL; empty slugs (unsaved drafts) are exempt (from migrations/unique_club_slug.sql)
CREATE UNIQUE INDEX IF NOT EXISTS idx_clubs_slug_unique ON clubs(slug) WHERE slug IS NOT NULL AND slug != '';
