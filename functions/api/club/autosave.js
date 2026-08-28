// functions/api/club/autosave.js
// POST /api/club/autosave — persist the logged-in user's club as a DRAFT.
//
// This is the endpoint that stops people losing their work. It deliberately
// does NOT do what /api/club/update does:
//   - no email_verified gate       (unverified users still keep their typing)
//   - no completeness validation   (a draft is allowed to be half-finished)
//   - no admin notification        (nothing has been submitted yet)
//   - no geocoding                 (Nominatim is too slow for a typing path)
// It DOES keep the length caps and slug normalisation, because those protect
// the database rather than the user.

import { getSession, json, cors } from "../../_lib/auth.js";
import { normaliseLocationFields } from "../../_lib/location.js";
import { normaliseSlug, generateSlug, isSlugTaken } from "../../_lib/club-identity.js";
import { ALLOWED_FIELDS, checkLimits, missingForSubmission } from "../../_lib/club-fields.js";

export async function onRequestPost({ request, env }) {
  const session = await getSession(request, env.DB);
  if (!session) return json({ error: "Not authenticated" }, 401);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Invalid JSON" }, 400); }

  const limitErr = checkLimits(body);
  if (limitErr) return json({ error: limitErr }, 400);

  normaliseLocationFields(body);

  const existing = await env.DB.prepare(
    "SELECT id, name, slug, submitted_at FROM clubs WHERE user_id = ?"
  ).bind(session.user_id).first();

  let slugWarning = null;
  if (body.slug !== undefined) {
    body.slug = normaliseSlug(body.slug);
    // An empty profile URL means "pick one for me", never "erase the one I
    // have". The dashboard posts every field on every autosave, so an untouched
    // URL box sent slug:"" and the update below wrote it straight over the slug
    // generated at insert — leaving the club with no page, no directory link
    // and no sitemap entry.
    if (!body.slug) delete body.slug;
    // A draft may hold a slug that is not yet claimable. Warn, don't reject —
    // rejecting here would mean losing the keystroke that caused it.
    else if (await isSlugTaken(env.DB, body.slug, existing?.id ?? null)) {
      slugWarning = "That profile URL is already taken. You'll need a different one before submitting.";
    }
  }

  // Repair a row that has already lost its slug. Without a slug a club has no
  // URL at all, so it cannot be linked from the directory or reach the sitemap.
  if (existing && !existing.slug && !body.slug) {
    const generated = await generateSlug(body.name || existing.name || "", env.DB);
    if (generated) body.slug = generated;
  }

  if (existing) {
    const updates = [];
    const values = [];
    for (const field of ALLOWED_FIELDS) {
      if (body[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(body[field]);
      }
    }
    if (updates.length) {
      updates.push("updated_at = datetime('now')");
      values.push(session.user_id);
      // submitted_at is never touched here: autosaving an already-submitted
      // club must not silently pull it back out of the review queue.
      await env.DB.prepare(
        `UPDATE clubs SET ${updates.join(", ")} WHERE user_id = ?`
      ).bind(...values).run();
    }
  } else {
    // Don't create a row for someone who clicked one field and left.
    if (!body.name || !body.name.trim()) {
      return json({ ok: true, club: null, saved: false, missing: missingForSubmission(body) });
    }
    const autoSlug = body.slug || await generateSlug(body.name, env.DB);
    await env.DB.prepare(
      `INSERT INTO clubs (user_id, name, slug, meeting_place_name, address, address_line2, city, state, country,
        postal_code, school_type, lat, lng, website, description, logo_url, photo_url, contact,
        youtube, instagram, tiktok, facebook, community_group, phone,
        def_time, def_end_time, def_location_name, def_address, def_address_line2, def_city, def_state, def_country,
        approved, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '')`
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

  const club = await env.DB.prepare(
    "SELECT * FROM clubs WHERE user_id = ?"
  ).bind(session.user_id).first();

  return json({
    ok: true,
    saved: true,
    club,
    is_draft: !club?.submitted_at,
    missing: missingForSubmission(club),
    slug_warning: slugWarning,
  });
}

export async function onRequestOptions() {
  return cors();
}
