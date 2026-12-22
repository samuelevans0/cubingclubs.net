-- Add club photo column

ALTER TABLE clubs ADD COLUMN photo_url TEXT NOT NULL DEFAULT '';
