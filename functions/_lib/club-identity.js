// functions/_lib/club-identity.js
// Guards and generators for the two fields that end up in front of searchers:
// the club's name (its <title> and <h1>) and its slug (its URL).
//
// Both had already been damaged by unguarded input. One club was named
// "club@example.com", so its title read "club@example.com —
// Speedcubing & Rubik's Cube Club, Ingleby Barwick". Another was given the slug
// "https-www-instagram-com-bh-cube-society-igsh-exdqdgxlyjlqd25" by pasting an
// Instagram URL into the profile-URL box. Neither is recoverable after the fact
// without a human guessing what the club is actually called.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^(https?:\/\/|www\.)/i;
const HAS_URLISH = /(https?:\/\/|\.com|\.net|\.org|\.co\.uk|instagram\.com)/i;

// Returns an error string, or null when the name is usable.
export function validateClubName(rawName) {
  const name = String(rawName ?? '').replace(/\s+/g, ' ').trim();

  if (!name) return 'Club name is required.';
  if (name.length < 3) return 'Club name must be at least 3 characters.';
  if (name.length > 80) return 'Club name must be 80 characters or fewer.';

  if (EMAIL_RE.test(name)) {
    return 'That looks like an email address. Please enter the club\'s name. There is a separate contact field for email.';
  }
  if (URL_RE.test(name) || HAS_URLISH.test(name)) {
    return 'That looks like a link. Please enter the club\'s name. There are separate fields for your website and socials.';
  }
  if (!/[a-z]/i.test(name)) {
    return 'Please enter the club\'s name using letters.';
  }
  return null;
}

// Returns an error string, or null when the slug is usable.
// Accepts an already-normalised slug (see normaliseSlug).
export function validateSlug(slug) {
  if (!slug) return null; // empty means "generate one for me"
  if (slug.length < 3) return 'Profile URL must be at least 3 characters.';
  if (slug.length > 60) return 'Profile URL must be 60 characters or fewer.';
  if (HAS_URLISH.test(slug) || /^https?-/.test(slug)) {
    return 'Profile URL should be a short name, not a link. Try something like your-club-name.';
  }
  return null;
}

// Hyphens, not concatenation. Google treats a hyphen as a word separator and
// reads "abertay-rubiks-cube-society"; it cannot reliably split
// "abertayrubikscubesociety". Apostrophes are dropped rather than hyphenated so
// "Rubik's" becomes "rubiks", not "rubik-s".
export function normaliseSlug(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

// Derives a slug from the club name and makes it unique.
export async function generateSlug(name, db) {
  const base = normaliseSlug(name);
  if (!base) return '';

  let candidate = base;
  let n = 1;
  while (true) {
    const taken = await db.prepare('SELECT id FROM clubs WHERE slug = ?').bind(candidate).first();
    if (!taken) return candidate;
    candidate = `${base}-${n}`;
    n++;
  }
}

// Is `slug` already used by some club other than `excludeClubId`?
//
// Compares on the club's own id, never on user_id. Admin-created clubs have
// user_id NULL, and `user_id != ?` evaluates to NULL — not true — for those
// rows, so a user_id-based check silently skips every ownerless club. A member
// could then claim a slug that is already serving a live club page, and since
// clubs.slug has no UNIQUE constraint the database accepts it: /<slug> then
// resolves to whichever row comes back first and the other club is unreachable.
export async function isSlugTaken(db, slug, excludeClubId = null) {
  if (!slug) return false;
  const row = excludeClubId
    ? await db.prepare('SELECT id FROM clubs WHERE slug = ? AND id != ?').bind(slug, excludeClubId).first()
    : await db.prepare('SELECT id FROM clubs WHERE slug = ?').bind(slug).first();
  return !!row;
}

// For `.run().catch(slugTaken)` on any club write: the unique slug index turns
// two saves racing for one URL into a clean "taken" answer instead of a 500.
export function slugTaken(err) {
  if (/UNIQUE/i.test(String(err?.message))) return { slugTaken: true };
  throw err;
}
