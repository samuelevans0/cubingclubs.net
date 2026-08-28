// functions/api/club/update.js
// POST /api/club/update — SUBMIT the logged-in user's club for review.
//
// This is the submission path. Everything it enforces is a rule about what a
// club must look like to appear in the directory. Work-in-progress is saved by
// /api/club/autosave, which enforces none of it — so a rejection here never
// costs the user their typing.

import { getSession, json, cors } from "../../_lib/auth.js";
import { notifyAdmins } from "../../_lib/webpush.js";
import { normaliseLocationFields } from "../../_lib/location.js";
import { validateClubName, validateSlug, normaliseSlug, generateSlug, isSlugTaken } from "../../_lib/club-identity.js";
import {
  ALLOWED_FIELDS, LIMITS, checkLimits, validateSocials, hasContact,
  MIN_DESCRIPTION, CONTACT_ERROR,
} from "../../_lib/club-fields.js";

async function geocode(body) {
  try {
    const params = new URLSearchParams({ format: "json", limit: "1" });
    const street = [body.address, body.address_line2].filter(Boolean).join(", ");
    if (street) params.set("street", street);
    if (body.city) params.set("city", body.city);
    if (body.state) params.set("state", body.state);
    if (body.postal_code) params.set("postalcode", body.postal_code);
    if (body.country) params.set("country", body.country);
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "User-Agent": "CubingClubs/1.0 (cubingclubs.net)" }
    });
    const data = await res.json();
    if (!data.length) return null;
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch {
    return null;
  }
}

export async function onRequestPost({ request, env, waitUntil }) {
  const session = await getSession(request, env.DB);
  if (!session) return json({ error: "Not authenticated" }, 401);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Invalid JSON" }, 400); }

  if (!session.email_verified) {
    return json({ error: "Please verify your email address before submitting your club. Your changes are saved." }, 403);
  }

  if (!body.name) return json({ error: "Club name is required" }, 400);

  const limitErr = checkLimits(body);
  if (limitErr) return json({ error: limitErr }, 400);

  // Before geocoding and before the write, so the coordinates and the stored
  // text are derived from the same normalised location.
  normaliseLocationFields(body);

  const socialErr = validateSocials(body);
  if (socialErr) return json({ error: socialErr }, 400);

  if (!hasContact(body)) return json({ error: CONTACT_ERROR }, 400);

  if (!body.description || body.description.trim().length < MIN_DESCRIPTION) {
    return json({ error: `Description must be at least ${MIN_DESCRIPTION} characters.` }, 400);
  }

  // The name becomes the page's <title> and <h1>, so an email or a pasted link
  // here is visible in Google's results and cannot be repaired later without
  // guessing what the club is really called.
  if (body.name !== undefined) {
    const nameErr = validateClubName(body.name);
    if (nameErr) return json({ error: nameErr }, 400);
  }

  // Read before the slug check: the uniqueness test excludes this club by its
  // own id, not by user_id (see isSlugTaken).
  const existing = await env.DB.prepare(
    "SELECT id, name, slug, submitted_at FROM clubs WHERE user_id = ?"
  ).bind(session.user_id).first();

  // Validate + uniqueness-check slug
  if (body.slug !== undefined) {
    body.slug = normaliseSlug(body.slug);
    // Empty means "pick one for me". Writing it through would erase the slug
    // this club is already published under — see the note in autosave.js.
    if (!body.slug) {
      delete body.slug;
    } else {
      const slugErr = validateSlug(body.slug);
      if (slugErr) return json({ error: slugErr }, 400);
      if (await isSlugTaken(env.DB, body.slug, existing?.id ?? null)) {
        return json({ error: 'That profile URL is already taken.' }, 409);
      }
    }
  }

  // A submitted club must be reachable, so never let one through without a slug.
  if (existing && !existing.slug && !body.slug) {
    const generated = await generateSlug(body.name || existing.name || "", env.DB);
    if (generated) body.slug = generated;
  }

  if (body.address || body.city || body.postal_code) {
    const geo = await geocode(body);
    if (geo) {
      body.lat = geo.lat;
      body.lng = geo.lng;
    }
  }

  // Admins are notified on the draft -> submitted transition, not on row
  // insert: since autosave landed, the row usually exists long before the user
  // submits, and editing an already-submitted club must not re-notify.
  const isFirstSubmission = !existing || !existing.submitted_at;

  if (existing) {
    const updates = [];
    const values = [];
    for (const field of ALLOWED_FIELDS) {
      if (body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(body[field]);
      }
    }
    if (isFirstSubmission) updates.push("submitted_at = datetime('now')");
    updates.push("updated_at = datetime('now')");
    values.push(session.user_id);
    await env.DB.prepare(
      `UPDATE clubs SET ${updates.join(", ")} WHERE user_id = ?`
    ).bind(...values).run();
  } else {
    const autoSlug = body.slug || await generateSlug(body.name, env.DB);
    await env.DB.prepare(
      `INSERT INTO clubs (user_id, name, slug, meeting_place_name, address, address_line2, city, state, country,
        postal_code, school_type, lat, lng, website, description, logo_url, photo_url, contact,
        youtube, instagram, tiktok, facebook, community_group, phone,
        def_time, def_end_time, def_location_name, def_address, def_address_line2, def_city, def_state, def_country,
        approved, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
    ).bind(
      session.user_id,
      body.name || "", autoSlug, body.meeting_place_name || "",
      body.address || "", body.address_line2 || "", body.city || "", body.state || "", body.country || "",
      body.postal_code || "", body.school_type || "",
      body.lat ?? null, body.lng ?? null,
      body.website || "", body.description || "", body.logo_url || "", body.photo_url || "", body.contact || "",
      body.youtube || "", body.instagram || "", body.tiktok || "", body.facebook || "",
      body.community_group || "", body.phone || "",
      body.def_time || "", body.def_end_time || "", body.def_location_name || "",
      body.def_address || "", body.def_address_line2 || "",
      body.def_city || "", body.def_state || "", body.def_country || ""
    ).run();
  }

  if (isFirstSubmission) {
    // waitUntil so the Worker doesn't terminate before the notification lands
    waitUntil(notifyAdmins({
      title: "New Club Submission",
      body: `${body.name} submitted by ${session.email}`
    }, env).catch(() => {}));
  }

  const club = await env.DB.prepare(
    "SELECT * FROM clubs WHERE user_id = ?"
  ).bind(session.user_id).first();

  return json({ ok: true, club, submitted: true, first_submission: isFirstSubmission });
}

export async function onRequestOptions() {
  return cors();
}
