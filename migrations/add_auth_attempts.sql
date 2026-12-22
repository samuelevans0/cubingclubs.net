-- Failed sign-in attempts, for the per-account and per-IP login limit.
-- See functions/_lib/rate-limit.js.
CREATE TABLE IF NOT EXISTS auth_attempts (
  key        TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_key ON auth_attempts (key, created_at);
