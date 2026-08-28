-- Migration: club draft state + submission reminder tracking.
--
-- Run against production:
--   npx wrangler d1 execute globalcubing --remote --file=migrations/add_draft_state.sql
-- Take a d1 export first. Both backfills below are load-bearing.
--
-- A club is a DRAFT iff submitted_at = ''. Drafts are never public: every
-- public read already filters approved = 1, and approved defaults to 0.

ALTER TABLE clubs ADD COLUMN submitted_at TEXT NOT NULL DEFAULT '';

-- Backfill is load-bearing. Without it every existing club (including
-- admin-created ownerless rows, user_id IS NULL) reads as an unsubmitted draft.
UPDATE clubs SET submitted_at = created_at WHERE submitted_at = '';

ALTER TABLE users ADD COLUMN reminder_stage INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN reminders_opted_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN unsubscribe_token TEXT NOT NULL DEFAULT '';

-- Which sequence the stage counter belongs to: '', 'verify', 'start', 'finish'.
-- Entering the 'finish' track resets the stage so somebody who starts a draft
-- weeks after signing up gets a real 1/3/14 sequence rather than the tail of
-- the one they burned through while they had nothing.
ALTER TABLE users ADD COLUMN reminder_track TEXT NOT NULL DEFAULT '';

-- Also load-bearing. Marks every pre-existing account as having finished its
-- reminder sequence, so the first cron run does not email the entire
-- historical backlog of abandoned accounts at once. Emailing that backlog is a
-- deliberate one-off decision, not a side effect of shipping this.
--
-- reminder_track stays '' on purpose. A dormant account that comes back AFTER
-- this migration and starts a draft is not the backlog, it is a live user, so
-- the finish-track reset lets it back in for that sequence only. An account
-- that never returns stays excluded forever.
UPDATE users SET reminder_stage = 3;
