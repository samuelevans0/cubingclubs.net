// functions/[slug].js
// Serves club profile pages at /:slug with full server-side SEO injection:
//   - length-budgeted <title>, meta description, Open Graph, Twitter Card
//   - JSON-LD: SportsClub + LocalBusiness with geo and meeting hours, plus a
//     BreadcrumbList tying the club to its location pages
//   - a server-rendered body, so the page's content does not depend on the JS

import { esc, jsonForScriptTag, slugifyRegion, notFound } from './_lib/html.js';
import { LINK_FIELDS, parseWebLink } from './_lib/club-fields.js';

const STATIC_PAGES = new Set([
  'dashboard', 'signup', 'admin', 'verify-email',
  'forgot-password', 'reset-password', 'club', 'privacy-policy', 'clubs', 'offline',
]);

// Slugs that were repaired after the fact. The old URLs went out in the
// sitemap, so they 301 to the corrected ones rather than starting to 404.
const RENAMED_SLUGS = {
  'cubingcorner25gmailcom': 'cubing-corner',
  'https-www-instagram-com-bh-cube-society-igsh-exdqdgxlyjlqd25': 'bahrain-cube-society',
};

// Google shows roughly 60 characters of a title. The old one was a fixed
// template that ran 94-104 characters on every club, so the location — the part
// that earns "<city> cubing club" — was always the bit cut off. Build the
// richest variant that fits instead, and never drop the club's own name.
const TITLE_BUDGET = 60;
const BRAND = ' | CubingClubs.net';

// A club already called "... Cube Club" or "... Cubing Society" does not need
// "Cubing Club" bolted on after it.
const SELF_DESCRIBING = /\b(club|society|cubing|cubers?|cube)\b/i;

// City-states repeat themselves: Riyadh sits in Riyadh, Manama in Capital but
// New York in New York. Joining blindly gives "Riyadh, Riyadh".
function joinPlace(...parts) {
  const seen = new Set();
  return parts
    .map(p => String(p ?? '').trim())
    .filter(p => {
      if (!p) return false;
      const key = p.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(', ');
}

function buildTitle(club) {
  const name = String(club.name || '').trim();
  const cityState = joinPlace(club.city, club.state);
  const region = cityState || club.country || '';
  const descriptor = SELF_DESCRIBING.test(name) ? '' : ' Cubing Club';

  const candidates = [
    region ? `${name}${descriptor} in ${region}${BRAND}` : null,
    region ? `${name}${descriptor} in ${region}` : null,
    club.city ? `${name}${descriptor} in ${club.city}` : null,
    `${name}${descriptor}${BRAND}`,
    `${name}${descriptor}`,
    name,
  ].filter(Boolean);

  return candidates.find(t => t.length <= TITLE_BUDGET) || candidates[candidates.length - 1];
}

// Build a rich, natural-language description hitting all keyword variants
function buildDescription(club, meetings) {
  const loc = joinPlace(club.city, club.state, club.country);
  const cityState = joinPlace(club.city, club.state);

  let desc = '';

  if (club.description && club.description.trim().length > 20) {
    // Prepend location context to club's own description
    const base = club.description.length > 120
      ? club.description.slice(0, 117) + '...'
      : club.description;
    desc = `${base} `;
  }

  desc += `${club.name} is a speedcubing and Rubik's Cube club${loc ? ' in ' + loc : ''}.`;

  if (cityState) {
    desc += ` Find Rubik's cube meetings, cubing competitions, and connect with local cubers in ${cityState}.`;
  }

  return desc.trim().slice(0, 300);
}

// Day-of-week map for JSON-LD openingHours
const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// Mirrors SCHOOL_LABELS in public/club.html
const SCHOOL_LABELS = {
  k12: 'K-12', elementary: 'Elementary School', middle: 'Middle School',
  high: 'High School', college: 'College / University', public: 'Public School',
};

function formatTime12(t) {
  if (!t) return '';
  const [rawH, min] = t.split(':');
  const h = parseInt(rawH, 10);
  if (Number.isNaN(h)) return '';
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${min ?? '00'} ${suffix}`;
}

// A crawlable stand-in for the interactive card client-side render() builds.
// Same classes so it looks the same; the calendar controls are left to the JS.
function ssrMeetingCard(m) {
  const dt = new Date(m.date + 'T12:00:00');
  if (Number.isNaN(dt.getTime())) return '';
  const month = MONTHS[dt.getMonth()];
  const day = dt.getDate();
  const timeStr = formatTime12(m.time);
  const endStr = m.end_time ? ' – ' + formatTime12(m.end_time) : '';
  const where = [m.city, m.state, m.country].filter(Boolean).join(', ');

  return `<div class="meeting-card">
      <div class="meeting-date-box">
        <div class="meeting-month">${esc(month)}</div>
        <div class="meeting-day">${day}</div>
      </div>
      <div class="meeting-info">
        <span class="meeting-type-badge">${esc(m.meeting_type || 'Club Meeting')}</span>
        <div class="meeting-dow">${esc(DAYS[dt.getDay()])}, ${esc(month)} ${day}</div>
        <div class="meeting-meta">
          ${timeStr ? `<span>${esc(timeStr)}${esc(endStr)}</span>` : ''}
          ${where ? `<span>${esc(where)}</span>` : ''}
        </div>
      </div>
    </div>`;
}
function meetingToOpeningHours(m) {
  if (!m.date || !m.time) return null;
  try {
    const day = DAYS[new Date(m.date + 'T12:00:00').getDay()];
    const fmt = t => t ? t.slice(0,5) : null;
    const open = fmt(m.time);
    const close = fmt(m.end_time);
    if (!open) return null;
    return close ? `${day} ${open}-${close}` : `${day} ${open}`;
  } catch { return null; }
}


export async function onRequest({ request, env, params }) {
  const slug = params.slug;

  if (!slug || slug.includes('.') || STATIC_PAGES.has(slug)) {
    return env.ASSETS.fetch(request);
  }

  if (RENAMED_SLUGS[slug]) {
    const target = new URL(request.url);
    target.pathname = `/${RENAMED_SLUGS[slug]}`;
    return Response.redirect(target.toString(), 301);
  }

  // Fetch club + meetings in parallel
  const [club, meetingsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, slug, city, state, country, description, logo_url, photo_url,
              meeting_place_name, address, lat, lng,
              website, youtube, instagram, tiktok, facebook, community_group, school_type
       FROM clubs WHERE slug = ? AND approved = 1 AND visible = 1`
    ).bind(slug).first(),
    env.DB.prepare(
      `SELECT meeting_type, date, time, end_time, city, state, country
       FROM meetings WHERE club_id = (
         SELECT id FROM clubs WHERE slug = ? AND approved = 1 AND visible = 1
       ) AND date >= date('now') ORDER BY date ASC, time ASC LIMIT 10`
    ).bind(slug).all(),
  ]);

  if (!club) return notFound(request, env);

  const meetings = meetingsRes?.results ?? [];

  // ── SEO values ────────────────────────────────────────────────────────────
  const loc      = joinPlace(club.city, club.state, club.country);
  const cityState = joinPlace(club.city, club.state);
  const pageUrl  = `https://cubingclubs.net/${club.slug}`;
  const image    = (club.logo_url  && club.logo_url.startsWith('http'))  ? club.logo_url
                 : (club.photo_url && club.photo_url.startsWith('http')) ? club.photo_url
                 : 'https://cubingclubs.net/logo.png';

  const title = buildTitle(club);

  // Meta description: natural prose covering all keyword variants
  const description = buildDescription(club, meetings);

  // ── JSON-LD ───────────────────────────────────────────────────────────────
  // Stored links are full URLs or bare domains (instagram included; the old
  // handle-to-URL rewrite produced https://instagram.com/https://...).
  // parseWebLink drops anything that is not an http(s) address.
  const sameAs = LINK_FIELDS
    .map(f => parseWebLink(club[f]))
    .filter(Boolean)
    .map(u => u.href);

  const openingHours = meetings
    .map(meetingToOpeningHours)
    .filter(Boolean)
    .slice(0, 10);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': ['SportsClub', 'LocalBusiness'],
    'name': club.name,
    'description': description,
    'url': pageUrl,
    'image': image,
    'sport': 'Speedcubing',
    'keywords': `speedcubing, Rubik's cube, cubing club, cubing competitions${loc ? ', ' + loc : ''}`,
    ...(loc ? { 'address': {
      '@type': 'PostalAddress',
      ...(club.city    ? { 'addressLocality': club.city }   : {}),
      ...(club.state   ? { 'addressRegion':   club.state }  : {}),
      ...(club.country ? { 'addressCountry':  club.country }: {}),
    }} : {}),
    ...(club.lat && club.lng ? { 'geo': {
      '@type': 'GeoCoordinates',
      'latitude':  club.lat,
      'longitude': club.lng,
    }} : {}),
    ...(sameAs.length       ? { 'sameAs': sameAs }                    : {}),
    ...(openingHours.length ? { 'openingHours': openingHours }        : {}),
    'parentOrganization': {
      '@type': 'Organization',
      'name': 'CubingClubs.net',
      'url': 'https://cubingclubs.net',
    },
  };

  // Club pages are the deepest tier, so they are the ones that benefit from
  // breadcrumb rich results. Mirrors the visible "More cubing clubs nearby"
  // links, using the region tiers the club actually has.
  const trail = [{ name: 'Cubing clubs', item: 'https://cubingclubs.net/' },
                 { name: 'By location',  item: 'https://cubingclubs.net/clubs' }];
  for (const tier of [club.country, club.state]) {
    const clean = String(tier ?? '').trim();
    if (clean) trail.push({ name: clean, item: `https://cubingclubs.net/clubs/${slugifyRegion(clean)}` });
  }
  trail.push({ name: club.name, item: pageUrl });

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': trail.map((t, i) => ({
      '@type': 'ListItem', 'position': i + 1, 'name': t.name, 'item': t.item,
    })),
  };

  // ── Head injection ────────────────────────────────────────────────────────
  const headInjection = `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${pageUrl}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${pageUrl}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:site_name" content="CubingClubs.net" />
<meta property="og:locale" content="en_US" />
<meta name="twitter:card" content="summary" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
<meta name="geo.region" content="${esc([club.state, club.country].filter(Boolean).join('-'))}" />
${club.city ? `<meta name="geo.placename" content="${esc(club.city)}" />` : ''}
${club.lat && club.lng ? `<meta name="geo.position" content="${Number(club.lat)};${Number(club.lng)}" />
<meta name="ICBM" content="${Number(club.lat)}, ${Number(club.lng)}" />` : ''}
<script type="application/ld+json">${jsonForScriptTag(jsonLd)}</script>
<script type="application/ld+json">${jsonForScriptTag(breadcrumbs)}</script>`;

  // ── Body injection ────────────────────────────────────────────────────────
  // Without this the page ships "Loading club…" as its only text and every word
  // of real content depends on Googlebot running the JS and waiting on
  // /api/club-page. Render the substance server-side; client render() overwrites
  // it with the interactive version the moment the script runs.
  const schoolLabel = SCHOOL_LABELS[club.school_type];

  // Logos and photos are usually base64 data URIs (12-22KB each). Inlining one
  // here would ship it twice, because /api/club-page sends it again for the
  // interactive render. Server-render only cheap http(s) images; the rest
  // arrive on hydration.
  const inlineable = url => /^https?:\/\//i.test(url || '');

  // Crawl path from a club into its location pages, and a genuinely useful
  // "clubs near me" step for a reader who landed here from a search.
  const regionLinks = [club.state, club.country]
    .map(r => String(r ?? '').trim())
    .filter((r, i, arr) => r && arr.indexOf(r) === i)
    .map(r => `<a class="social-btn" style="width:auto;padding:0 0.85rem;font-size:13px;font-weight:600;text-decoration:none;" href="/clubs/${esc(slugifyRegion(r))}">Clubs in ${esc(r)}</a>`);
  const logoHtml = inlineable(club.logo_url)
    ? `<img class="profile-logo" src="${esc(club.logo_url)}" alt="${esc(club.name)}" />`
    : `<div class="profile-logo-placeholder">${esc((club.name || '?')[0].toUpperCase())}</div>`;

  const bodyInjection = `
    <div class="profile-hero">
      ${logoHtml}
      <h1 class="profile-name">${esc(club.name)}</h1>
      ${club.meeting_place_name ? `<div class="profile-location" style="margin-bottom:3px;">${esc(club.meeting_place_name)}</div>` : ''}
      ${loc ? `<div class="profile-location">${esc(loc)}</div>` : ''}
      ${schoolLabel ? `<div><span class="school-badge">${esc(schoolLabel)}</span></div>` : ''}
    </div>

    ${club.description ? `<p class="description">${esc(club.description)}</p>` : ''}

    ${inlineable(club.photo_url) ? `<div class="club-photo-section"><img class="club-photo-thumb" src="${esc(club.photo_url)}" alt="${esc(club.name)} club photo" /></div>` : ''}

    <h2 class="section-title">Upcoming meetings</h2>
    ${meetings.length
      ? meetings.map(ssrMeetingCard).join('')
      : '<div class="empty-state">No upcoming meetings scheduled yet.</div>'}

    ${regionLinks.length ? `<h2 class="section-title" style="margin-top:2rem;">More cubing clubs nearby</h2>
    <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
      ${regionLinks.join('\n      ')}
    </div>` : ''}
  `;

  // ── Patch club.html ───────────────────────────────────────────────────────
  const assetUrl = new URL('/club.html', request.url);
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl.toString(), { headers: request.headers }));
  let html = await assetResponse.text();

  // Replace generic title + inject all head meta
  html = html.replace('<title>Club | CubingClubs.net</title>', headInjection);

  // Swap the loading placeholder for the rendered club. Kept as two
  // single-line replacements so neither depends on the file's line endings.
  html = html.replace(
    '<div id="loading">Loading club…</div>',
    '<div id="loading" style="display:none;">Loading club…</div>'
  );
  html = html.replace(
    '<div class="page" id="page" style="display:none;"></div>',
    `<div class="page" id="page" data-ssr="1">${bodyInjection}</div>`
  );

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=60',
    },
  });
}
