// functions/index.js
// Serves the homepage at / with the club directory rendered into the HTML.
//
// index.html builds its list client-side from /api/clubs, which left the page
// with no club names and — worse — no <a href> to any club page at all. Every
// club page's only route into the index was the sitemap. This renders the list
// server-side between the SSR:CLUBS markers so the directory is crawlable and
// each club is linked by name; renderList() in index.html replaces it with the
// interactive, map-linked version as soon as the script runs.

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function clubCard(club) {
  const loc = [club.city, club.state, club.country].filter(Boolean).join(', ');
  const initial = esc((club.name || '?')[0].toUpperCase());

  // Most logos are stored as base64 data URIs (181KB across the directory).
  // Inlining those would quadruple the page and ship every byte twice, since
  // /api/clubs sends them again for the interactive render. The placeholder is
  // the designed fallback and hydration swaps the real logo in; only cheap
  // http(s) logos are worth putting in the server HTML.
  const linkable = /^https?:\/\//i.test(club.logo_url || '');
  const logo = linkable
    ? `<img class="club-logo" src="${esc(club.logo_url)}" alt="${esc(club.name)} logo" width="42" height="42" loading="lazy" />`
    : `<div class="club-logo-placeholder" style="width:42px;height:42px;">${initial}</div>`;

  // The club name carries the link: anchor text that says what the target page
  // is about, rather than seventeen identical "More information" links.
  const name = club.slug
    ? `<a href="/${esc(club.slug)}" style="color:inherit;text-decoration:none;">${esc(club.name)}</a>`
    : esc(club.name);

  return `<div class="club-card">
        <div class="accent-dot"></div>
        <div class="club-card-top">
          ${logo}
          <div class="club-info">
            <div class="club-name">${name}</div>
            ${club.meeting_place_name ? `<div class="club-location" style="color:var(--text-2);">${esc(club.meeting_place_name)}</div>` : ''}
            ${loc ? `<div class="club-location">${esc(loc)}</div>` : ''}
          </div>
        </div>
        ${club.slug ? `<a class="club-more-info" href="/${esc(club.slug)}">More information →</a>` : ''}
      </div>`;
}

export async function onRequestGet({ request, env }) {
  const assetUrl = new URL('/index.html', request.url);
  const assetResponse = await env.ASSETS.fetch(
    new Request(assetUrl.toString(), { headers: request.headers })
  );
  let html = await assetResponse.text();

  const { results } = await env.DB.prepare(
    `SELECT name, slug, meeting_place_name, city, state, country, logo_url
     FROM clubs WHERE approved = 1 AND visible = 1 ORDER BY name ASC`
  ).all();

  const cards = (results || []).map(clubCard).join('\n      ');

  // Only swap when both markers are present and there is something to show;
  // otherwise leave the skeletons alone rather than emptying the list.
  const start = html.indexOf('<!--SSR:CLUBS-->');
  const end = html.indexOf('<!--/SSR:CLUBS-->');
  if (cards && start !== -1 && end > start) {
    html = html.slice(0, start) + cards + html.slice(end + '<!--/SSR:CLUBS-->'.length);
  }

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=60',
    },
  });
}
