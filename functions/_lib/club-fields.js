// functions/_lib/club-fields.js
// Field definitions shared by /api/club/autosave and /api/club/update.
//
// These two endpoints write the same row, so the field list, the length caps
// and the submission rules live here rather than being duplicated. They were
// duplicated once before: the contact rule drifted between the browser and the
// server, and a club whose only contact was a Discord link passed the first
// check and was rejected by the second with a message that never mentioned
// community groups.
//
// Slug handling deliberately is NOT here — see _lib/club-identity.js.

export const ALLOWED_FIELDS = [
  "name", "slug", "meeting_place_name", "address", "address_line2", "city", "state", "country", "lat", "lng",
  "postal_code", "school_type",
  "website", "description", "logo_url", "photo_url", "contact",
  "youtube", "instagram", "tiktok", "facebook", "community_group", "phone",
  "def_time", "def_end_time", "def_location_name", "def_address", "def_address_line2", "def_city", "def_state", "def_country"
];

// Length caps — these protect the database, so they are enforced on BOTH
// endpoints. A draft is allowed to be incomplete, never allowed to be huge.
//
// logo_url/photo_url hold base64 data URIs, not URLs. The dashboard resizes a
// logo to 200x200 (8-20KB of base64) and a photo to 1200px (200-550KB). These
// were capped at 500 like a URL, which rejected every logo upload outright.
export const LIMITS = {
  name: 120, slug: 60, meeting_place_name: 200,
  address: 200, address_line2: 200, city: 100, state: 100,
  country: 100, postal_code: 20, school_type: 50,
  website: 500, description: 5000,
  logo_url: 60000, photo_url: 900000,
  contact: 200, youtube: 500, instagram: 500, tiktok: 500,
  facebook: 500, community_group: 500, phone: 30,
  def_time: 10, def_end_time: 10, def_location_name: 200,
  def_address: 200, def_address_line2: 200,
  def_city: 100, def_state: 100, def_country: 100,
};

export const SOCIAL_DOMAINS = {
  youtube:   ["youtube.com", "youtu.be"],
  instagram: ["instagram.com"],
  tiktok:    ["tiktok.com"],
  facebook:  ["facebook.com"],
};

export const MIN_DESCRIPTION = 25;

// Fields that count as "a way to reach this club". YouTube is deliberately
// absent: a channel is a broadcast, not a way to reach anyone.
// Must stay in step with the check in public/dashboard.html.
export const CONTACT_FIELDS = [
  "website", "contact", "phone", "instagram", "facebook", "tiktok", "community_group"
];

export const CONTACT_ERROR =
  "Please provide at least one way to contact your club: a website, email, phone number, or any social link other than YouTube.";

export function checkLimits(body) {
  for (const [field, max] of Object.entries(LIMITS)) {
    if (typeof body[field] === "string" && body[field].length > max) {
      return `${field} exceeds maximum length of ${max} characters`;
    }
  }
  return null;
}

// Every field that is rendered as a link on the public pages.
export const LINK_FIELDS = ["website", "youtube", "instagram", "tiktok", "facebook", "community_group"];

const LINK_LABELS = {
  website: "Website", youtube: "YouTube", instagram: "Instagram",
  tiktok: "TikTok", facebook: "Facebook", community_group: "Community group",
};

// Parse a stored link the way the pages render it: http(s) kept, no scheme
// means https. Returns a URL, or null when the value is not a plain web link
// (javascript:, data:, mailto:, whitespace or control characters, no domain).
export function parseWebLink(value) {
  const s = String(value ?? "").trim();
  if (!s || /[\u0000-\u0020\u007f]/.test(s)) return null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):/i);
  // A scheme with no dot is a real scheme (javascript:, data:); a dotted one
  // is a host with a port (example.com:8080) and gets https:// in front.
  if (scheme && !scheme[1].includes(".") && !/^https?$/i.test(scheme[1])) return null;
  let url;
  try { url = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname.includes(".")) return null;
  return url;
}

// Scheme check only. Applied to every save, drafts included: a draft is
// allowed to be unfinished, never allowed to hold a script link.
// Logo and photo are uploaded as data URIs (resized in the browser); an
// https image is also accepted. Anything else could break out of the src
// attribute or run as a script URL.
const IMAGE_DATA_URI = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
export function validImageUrl(value) {
  if (value === undefined || value === null || value === "") return true;
  const s = String(value);
  if (IMAGE_DATA_URI.test(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !/["'<>\s]/.test(s);
  } catch { return false; }
}

export function validateLinkSchemes(body) {
  for (const field of ["logo_url", "photo_url"]) {
    if (!validImageUrl(body[field])) return `${field === "logo_url" ? "Logo" : "Photo"} must be an uploaded image`;
  }
  for (const field of LINK_FIELDS) {
    const val = body[field];
    if (val === undefined || val === null || val === "") continue;
    if (!parseWebLink(val)) {
      return `${LINK_LABELS[field]} must be a web address starting with https://`;
    }
  }
  return null;
}

// Scheme check plus the right site for each social field, matched on the
// link's real hostname (the old substring test let
// "javascript:alert(1)//youtube.com" through).
export function validateSocials(body) {
  const schemeErr = validateLinkSchemes(body);
  if (schemeErr) return schemeErr;
  for (const [field, domains] of Object.entries(SOCIAL_DOMAINS)) {
    const val = body[field];
    if (!val) continue;
    const host = parseWebLink(val).hostname.toLowerCase();
    if (!domains.some(d => host === d || host.endsWith("." + d))) {
      return `${field} URL must be a ${domains[0]} link`;
    }
  }
  return null;
}

export function hasContact(body) {
  return CONTACT_FIELDS.some(f => typeof body[f] === "string" && body[f].trim() !== "");
}

// What a club still needs before it can be submitted. Returned by the autosave
// endpoint so the dashboard can show a live checklist, and used by the reminder
// Worker so the day-1/3/14 emails can name what is missing.
export function missingForSubmission(club) {
  const missing = [];
  if (!club?.name || !club.name.trim()) missing.push("A club name");
  const desc = (club?.description || "").trim();
  if (desc.length < MIN_DESCRIPTION) missing.push(`A description of at least ${MIN_DESCRIPTION} characters`);
  if (!hasContact(club || {})) missing.push("One way for people to contact your club");
  return missing;
}
