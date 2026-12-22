// functions/_middleware.js
// Canonical host. www.cubingclubs.net is a custom domain on the same Pages
// project, so without this it serves the whole site a second time on a second
// hostname. Only the canonical tags were keeping that out of Google's index.
// Runs ahead of every asset and every other Function; everything that is not
// the www host falls straight through, so previews and localhost are untouched.
//
// Security headers: `public/_headers` only decorates static assets, so every
// server-rendered page (home, directory, region and club pages, sitemap) was
// coming back without a CSP or framing protection while the static pages had
// them. Add whatever the response is missing; static assets already carry the
// full set from `_headers`, so they pass through unchanged. Keep the values in
// step with `public/_headers`.
//
// Turnstile on previews: the production site key only works on cubingclubs.net,
// so sign-in and sign-up could not be tested on a preview. The preview
// environment sets TURNSTILE_SITEKEY (and TURNSTILE_SECRET) to Cloudflare's
// always-pass test keys in wrangler.toml; production sets neither, so its pages
// pass through untouched.
const WWW_HOST = 'www.cubingclubs.net';
const PROD_SITEKEY = '0x4AAAAAADkqbfSQTQ0zY-QO';
const APEX_HOST = 'cubingclubs.net';

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com; " +
    "style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https: blob:; " +
    "connect-src 'self' https://nominatim.openstreetmap.org https://photon.komoot.io https://challenges.cloudflare.com https://static.cloudflareinsights.com; " +
    "frame-src https://challenges.cloudflare.com; worker-src 'self'",
  'x-frame-options': 'SAMEORIGIN',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export async function onRequest(context) {
  const url = new URL(context.request.url);

  if (url.hostname === WWW_HOST) {
    url.hostname = APEX_HOST;
    return Response.redirect(url.toString(), 301);
  }

  let response = await context.next();
  const sitekey = context.env && context.env.TURNSTILE_SITEKEY;
  if (sitekey && (response.headers.get('content-type') || '').includes('text/html')) {
    const html = (await response.text()).replaceAll(PROD_SITEKEY, sitekey);
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    response = new Response(html, { status: response.status, statusText: response.statusText, headers });
  }
  const missing = Object.entries(SECURITY_HEADERS).filter(([name]) => !response.headers.has(name));
  if (!missing.length) return response;

  const out = new Response(response.body, response);
  for (const [name, value] of missing) out.headers.set(name, value);
  // Cloudflare marks preview deployments noindex itself, but only on static
  // assets: a server-rendered page on a *.pages.dev host comes back indexable,
  // so a preview link that leaks can be indexed. Production is a custom domain,
  // so it never gets this header.
  if (/\.pages\.dev$/.test(url.hostname) && !out.headers.has('x-robots-tag')) {
    out.headers.set('x-robots-tag', 'noindex');
  }
  return out;
}
