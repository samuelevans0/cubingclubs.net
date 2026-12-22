// functions/api/logo/[id].js
// GET /api/logo/<club id>?v=<hash> — one approved, visible club's logo as an
// image. The URL carries a hash of the stored logo, so a matching request is
// cached for a year; a stale or missing hash gets a short cache instead.

import { decodeLogo, logoVersion } from '../../_lib/logo.js';
import { notFound } from '../../_lib/html.js';

export async function onRequestGet({ params, request, env, waitUntil }) {
  if (!/^\d+$/.test(params.id)) return notFound(request, env);

  const cache = caches.default;
  const cached = await cache.match(request);
  if (cached) return cached;

  const club = await env.DB.prepare(
    'SELECT logo_url FROM clubs WHERE id = ? AND approved = 1 AND visible = 1'
  ).bind(params.id).first();
  const logo = club && decodeLogo(club.logo_url);
  if (!logo) return notFound(request, env);

  const current = new URL(request.url).searchParams.get('v') === await logoVersion(club.logo_url);
  const res = new Response(logo.bytes, {
    headers: {
      'Content-Type': logo.type,
      'Cache-Control': current ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
  // The edge copy expires in a day so a club that is hidden stops serving
  // from the cache; browsers still keep the immutable year.
  if (current) {
    const edge = new Response(logo.bytes, res);
    edge.headers.set('Cache-Control', 'public, max-age=86400');
    waitUntil(cache.put(request, edge));
  }
  return res;
}
