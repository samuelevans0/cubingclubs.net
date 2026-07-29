// functions/_lib/html.js
// Escaping helpers shared by the server-rendered pages.

// For HTML text and attribute values.
export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// For JSON embedded in a <script> tag. JSON.stringify escapes quotes but not
// angle brackets, so a value containing "</script>" would close the block early
// and turn the rest of the payload into live HTML. These are valid JSON escapes
// and parse back to the original characters.
//
// Do NOT use esc() for this — HTML entities would corrupt the JSON.
export function jsonForScriptTag(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

// The styled 404 page, so a missing club, a missing region and an unmatched
// path all land somewhere useful instead of on three different dead ends.
// Never give a 404 a canonical tag pointing at a real page — that invites
// Google to treat the error as an alias of the homepage.
export async function notFound(request, env) {
  const asset = await env.ASSETS.fetch(new URL('/404.html', request.url).toString());
  return new Response(await asset.text(), {
    status: 404,
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'Cache-Control': 'no-store',
    },
  });
}

// Region slugs for /clubs/<region>. Shared so the sitemap, the region index and
// the region pages themselves can never disagree about what a URL should be.
export function slugifyRegion(name) {
  return String(name ?? '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
