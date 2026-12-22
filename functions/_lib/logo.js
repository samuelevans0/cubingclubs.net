// functions/_lib/logo.js
// Club logos are stored as base64 data URIs. Sent inline they made up 93% of
// /api/clubs on every homepage visit, so the API now points at
// /api/logo/<id>?v=<hash> instead and the browser caches each logo.
//
// Only raster types whose bytes match the declared type are ever served from
// our origin; anything else (SVG, HTML, junk) stays inline as before.

const SIGNATURES = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/gif': [0x47, 0x49, 0x46, 0x38],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
};

export function decodeLogo(dataUri) {
  const m = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri || '');
  if (!m) return null;
  let bytes;
  try {
    bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const sig = SIGNATURES[m[1]];
  if (!sig.every((b, i) => bytes[i] === b)) return null;
  if (m[1] === 'image/webp' && String.fromCharCode(...bytes.slice(8, 12)) !== 'WEBP') return null;
  return { type: m[1], bytes };
}

export async function logoVersion(dataUri) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataUri));
  return [...new Uint8Array(digest).slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Replaces a servable data URI with its cacheable URL; leaves everything else.
export async function logoUrlFor(club) {
  if (!decodeLogo(club.logo_url)) return club.logo_url;
  return `/api/logo/${club.id}?v=${await logoVersion(club.logo_url)}`;
}
