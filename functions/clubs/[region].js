// functions/clubs/[region].js
// GET /clubs/<region> — a landing page for every state and country that has a
// club, which is what the "<location> cubing clubs" searches actually want.
// Nothing else on the site aims at those queries: the homepage targets the
// generic term and a club page targets its own name.

import { esc, jsonForScriptTag, slugifyRegion } from '../_lib/html.js';
import { fetchClubs, buildRegions, withArticle } from '../_lib/regions.js';

const BASE = 'https://cubingclubs.net';

function listSentence(items) {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function clubCard(club, region) {
  // On a state page the state is the page's subject, so repeating it on every
  // row is noise; show what actually varies.
  const parts = region.kind === 'state'
    ? [club.city, club.country]
    : [club.city, club.state];
  const loc = parts.filter(Boolean).join(', ');

  const initial = esc((club.name || '?')[0].toUpperCase());
  const linkable = /^https?:\/\//i.test(club.logo_url || '');
  const logo = linkable
    ? `<img class="club-logo" src="${esc(club.logo_url)}" alt="${esc(club.name)} logo" width="42" height="42" loading="lazy" />`
    : `<div class="club-logo-placeholder">${initial}</div>`;

  const blurb = (club.description || '').trim();
  const snippet = blurb.length > 190 ? blurb.slice(0, 187).trimEnd() + '…' : blurb;

  return `<div class="club-card">
        <div class="accent-dot"></div>
        <div class="club-card-top">
          ${logo}
          <div class="club-info">
            <div class="club-name"><a href="/${esc(club.slug)}">${esc(club.name)}</a></div>
            ${loc ? `<div class="club-location">${esc(loc)}</div>` : ''}
          </div>
        </div>
        ${snippet ? `<p class="club-desc">${esc(snippet)}</p>` : ''}
        <a class="club-more-info" href="/${esc(club.slug)}">Club details and meeting times →</a>
      </div>`;
}

export async function onRequestGet({ request, params, env }) {
  const wanted = slugifyRegion(params.region);
  const clubs = await fetchClubs(env);
  const region = buildRegions(clubs).get(wanted);

  if (!region) {
    return new Response(
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>No clubs listed there yet — CubingClubs.net</title><link rel="canonical" href="${BASE}/clubs" /></head><body style="font-family:sans-serif;text-align:center;padding:4rem"><h1>No clubs listed there yet</h1><p><a href="/clubs">Browse clubs by location</a> or <a href="/">see the whole directory</a>.</p></body></html>`,
      { status: 404, headers: { 'Content-Type': 'text/html;charset=UTF-8' } }
    );
  }

  const { name, kind } = region;
  const list = region.clubs;
  const count = list.length;
  const pageUrl = `${BASE}/clubs/${region.slug}`;
  const cities = [...new Set(list.map(c => (c.city || '').trim()).filter(Boolean))];

  const inName = withArticle(name);

  const title = `Cubing Clubs in ${inName} | CubingClubs.net`;
  const description =
    `Find speedcubing and Rubik's Cube clubs in ${inName}. ` +
    `${count === 1 ? 'One club is' : `${count} clubs are`} listed with meeting times, locations and contact details.`;

  const intro =
    `${count === 1 ? 'One cubing club is' : `${count} cubing clubs are`} listed in ${esc(inName)}` +
    `${cities.length ? `, in ${esc(listSentence(cities))}` : ''}. ` +
    `Every listing has meeting times, locations and a way to get in touch, whether you are after a weekly ` +
    `speedcubing meetup, a Rubik's Cube group at a school or university, or people to practise with before a competition.`;

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Cubing clubs', item: `${BASE}/` },
      { '@type': 'ListItem', position: 2, name: 'By location', item: `${BASE}/clubs` },
      { '@type': 'ListItem', position: 3, name, item: pageUrl },
    ],
  };

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `Cubing clubs in ${inName}`,
    description,
    url: pageUrl,
    about: { '@type': kind === 'country' ? 'Country' : 'AdministrativeArea', name },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: count,
      itemListElement: list.map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${BASE}/${c.slug}`,
        name: c.name,
      })),
    },
  };

  const head = `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${pageUrl}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${pageUrl}" />
<meta property="og:image" content="${BASE}/logo.png" />
<meta property="og:site_name" content="CubingClubs.net" />
<meta name="twitter:card" content="summary" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<script type="application/ld+json">${jsonForScriptTag(breadcrumbs)}</script>
<script type="application/ld+json">${jsonForScriptTag(collection)}</script>`;

  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Cubing clubs</a> › <a href="/clubs">By location</a> › ${esc(name)}</nav>
  <h1 class="page-title">Cubing clubs in ${esc(inName)}</h1>
  <p class="page-intro">${intro}</p>
  ${list.map(c => clubCard(c, region)).join('\n      ')}
  <p class="page-intro" style="margin-top:2rem;">Not seeing your club? <a href="/signup" style="color:var(--brand);">Add it to the directory</a>, free.</p>
  <a class="back-all" href="/clubs">← Cubing clubs in every location</a>`;

  const asset = await env.ASSETS.fetch(
    new URL('/clubs.html', request.url).toString()
  );
  let html = await asset.text();

  html = html.replace('<title>Cubing Clubs by Location — CubingClubs.net</title>', head);

  const start = html.indexOf('<!--SSR:REGION-->');
  const end = html.indexOf('<!--/SSR:REGION-->');
  if (start !== -1 && end > start) {
    html = html.slice(0, start) + body + html.slice(end + '<!--/SSR:REGION-->'.length);
  }

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=60',
    },
  });
}
