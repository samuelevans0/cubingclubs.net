// functions/_lib/regions.js
// One source of truth for what a "region" is, so /clubs, /clubs/<region> and
// the sitemap can never disagree.
//
// A region is any state or country that has at least one approved, visible
// club. Both tiers live in one flat /clubs/<slug> namespace. A club in
// Columbia, South Carolina therefore appears on /clubs/south-carolina and on
// /clubs/united-states, which is the ordinary shape of a directory hierarchy
// rather than duplicate content: different titles, headings and breadcrumbs.

import { slugifyRegion } from './html.js';

export const CLUB_FIELDS =
  'name, slug, city, state, country, description, logo_url, meeting_place_name';

export async function fetchClubs(env) {
  const { results } = await env.DB.prepare(
    `SELECT ${CLUB_FIELDS} FROM clubs
     WHERE approved = 1 AND visible = 1
     ORDER BY name ASC`
  ).all();
  return results || [];
}

// -> Map<slug, { name, kind: 'state'|'country', country, clubs: [] }>
export function buildRegions(clubs) {
  const regions = new Map();

  const add = (name, kind, country, club) => {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return;
    const slug = slugifyRegion(trimmed);
    if (!slug) return;
    if (!regions.has(slug)) {
      regions.set(slug, { slug, name: trimmed, kind, country, clubs: [] });
    }
    const region = regions.get(slug);
    // A state and a country can slugify the same (Georgia the US state versus
    // Georgia the country). First writer wins and the other tier folds into it
    // rather than one silently replacing the other's club list.
    if (!region.clubs.some(c => c.slug === club.slug)) region.clubs.push(club);
  };

  for (const club of clubs) {
    add(club.state, 'state', club.country, club);
    add(club.country, 'country', club.country, club);
  }

  return regions;
}

// "Cubing clubs in United States" reads like a machine wrote it. Country names
// that take a definite article get one in prose and headings.
const NEEDS_ARTICLE = /^(United\s|Netherlands|Philippines|Bahamas|Maldives|Gambia|Czech Republic|Dominican Republic|Ivory Coast|Isle of Man)/i;

export function withArticle(name) {
  return NEEDS_ARTICLE.test(String(name ?? '').trim()) ? `the ${name}` : name;
}

export function sortedRegions(regions) {
  return [...regions.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'country' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
