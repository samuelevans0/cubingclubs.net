-- One club per profile URL. Empty slugs (unsaved drafts) are exempt.
CREATE UNIQUE INDEX IF NOT EXISTS idx_clubs_slug_unique ON clubs(slug) WHERE slug IS NOT NULL AND slug != '';
