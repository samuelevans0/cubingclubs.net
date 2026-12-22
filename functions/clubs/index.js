// functions/clubs/index.js
// GET /clubs — the index of every location that has a club. This is the hub
// that makes the region pages reachable by crawl rather than by sitemap alone.

import { esc, jsonForScriptTag } from '../_lib/html.js';
import { fetchClubs, buildRegions, sortedRegions } from '../_lib/regions.js';

const BASE = 'https://cubingclubs.net';

function regionLink(region) {
  const n = region.clubs.length;
  return `<a class="region-link" href="/clubs/${esc(region.slug)}">
        <span>${esc(region.kind === 'state' && region.country && region.country !== region.name ? `${region.name}, ${region.country}` : region.name)}</span>
        <span class="region-count">${n} club${n === 1 ? '' : 's'}</span>
      </a>`;
}

export async function onRequestGet({ request, env }) {
  const clubs = await fetchClubs(env);
  const regions = sortedRegions(buildRegions(clubs));
  const countries = regions.filter(r => r.kind === 'country');
  const states = regions.filter(r => r.kind === 'state');

  const title = 'Cubing clubs by location | CubingClubs.net';
  const description =
    `Browse speedcubing and Rubik's Cube clubs by country and region. ` +
    `${clubs.length} clubs listed across ${countries.length} countries.`;

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Cubing clubs', item: `${BASE}/` },
      { '@type': 'ListItem', position: 2, name: 'By location', item: `${BASE}/clubs` },
    ],
  };

  const head = `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${BASE}/clubs" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${BASE}/clubs" />
<meta property="og:image" content="${BASE}/logo.png" />
<meta property="og:site_name" content="CubingClubs.net" />
<meta name="twitter:card" content="summary" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<script type="application/ld+json">${jsonForScriptTag(breadcrumbs)}</script>`;

  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Cubing clubs</a> › By location</nav>
  <h1 class="page-title">Cubing clubs by location</h1>
  <p class="page-intro">Every country and region with a club in the directory. ${clubs.length} clubs are listed across ${countries.length} countries so far, and each one is on the map in the <a href="/" style="color:var(--brand);">main directory</a>.</p>

  <div class="region-group-title">By country</div>
  <div class="region-grid">
      ${countries.map(regionLink).join('\n      ')}
  </div>

  ${states.length ? `<div class="region-group-title">By state or region</div>
  <div class="region-grid">
      ${states.map(regionLink).join('\n      ')}
  </div>` : ''}

  <p class="page-intro" style="margin-top:2rem;">Somewhere missing? <a href="/signup" style="color:var(--brand);">Add your club</a> and it will show up here.</p>`;

  const asset = await env.ASSETS.fetch(
    new URL('/clubs.html', request.url).toString()
  );
  let html = await asset.text();

  html = html.replace('<title>Cubing clubs by location | CubingClubs.net</title>', head);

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
