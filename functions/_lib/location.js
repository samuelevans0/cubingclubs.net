// functions/_lib/location.js
// Normalises club location text on the way into D1.
//
// Location is not just display text any more: /clubs/<region> pages are keyed
// on state and country, so "NC" and "North Carolina" become two separate
// landing pages that split the clubs between them, and a trailing space makes
// a third. Three rows had already drifted that way before this existed.
// Normalise once, at every write path, rather than cleaning up after.

const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina',
  ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee',
  TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia',
};

const COUNTRY_ALIASES = {
  'us': 'United States', 'usa': 'United States', 'u.s.': 'United States',
  'u.s.a.': 'United States', 'united states of america': 'United States',
  'america': 'United States',
  'uk': 'United Kingdom', 'u.k.': 'United Kingdom', 'gb': 'United Kingdom',
  'great britain': 'United Kingdom', 'britain': 'United Kingdom',
  'uae': 'United Arab Emirates',
};

// Collapse runs of whitespace too, so "New  York" and "New York" agree.
function tidy(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value;
}

export function normaliseCountry(value) {
  const clean = tidy(value);
  if (!clean) return clean;
  return COUNTRY_ALIASES[clean.toLowerCase()] || clean;
}

// Two-letter codes are only expanded for the United States, because "CA" is
// California in a state field but Canada in a country field. An empty country
// is treated as US only when the code is a real state abbreviation.
export function normaliseState(value, country) {
  const clean = tidy(value);
  if (!clean) return clean;
  const upper = clean.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || !US_STATES[upper]) return clean;

  const c = normaliseCountry(country);
  if (!c || c === 'United States') return US_STATES[upper];
  return clean;
}

// Mutates the request body in place, ahead of the D1 write. Covers the club's
// own location and the default-meeting location fields, which feed the same
// text into meeting rows.
export function normaliseLocationFields(body) {
  if (!body || typeof body !== 'object') return body;

  for (const field of ['name', 'city', 'meeting_place_name', 'postal_code', 'def_city', 'def_location_name']) {
    if (body[field] !== undefined) body[field] = tidy(body[field]);
  }

  if (body.country !== undefined) body.country = normaliseCountry(body.country);
  if (body.state !== undefined) body.state = normaliseState(body.state, body.country);

  // Coordinates must be numbers in range. They were stored as given, and SQLite
  // keeps a string in a REAL column, so a crafted "lat" reached the club page's
  // <meta> tags as raw HTML.
  for (const [field, max] of [['lat', 90], ['lng', 180]]) {
    if (body[field] === undefined) continue;
    const n = body[field] === null || body[field] === '' ? NaN : Number(body[field]);
    body[field] = Number.isFinite(n) && Math.abs(n) <= max ? n : null;
  }

  if (body.def_country !== undefined) body.def_country = normaliseCountry(body.def_country);
  if (body.def_state !== undefined) body.def_state = normaliseState(body.def_state, body.def_country);

  return body;
}
