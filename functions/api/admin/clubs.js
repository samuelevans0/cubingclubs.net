// functions/api/admin/clubs.js
// GET /api/admin/clubs — admin: list all clubs with owner email

import { getSession, json, cors } from "../../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  const session = await getSession(request, env.DB);
  if (!session || !session.is_admin) return json({ error: "Unauthorized" }, 403);

  // Drafts (submitted_at = '') are included on purpose — who is stuck part-way
  // through a listing is exactly the signal this queue should surface. They
  // sort last so they never bury the clubs actually waiting on review.
  const { results } = await env.DB.prepare(
    `SELECT c.*, u.email AS user_email,
            CASE WHEN c.submitted_at = '' THEN 1 ELSE 0 END AS is_draft
     FROM clubs c
     LEFT JOIN users u ON u.id = c.user_id
     ORDER BY is_draft ASC, c.approved ASC, c.created_at DESC`
  ).all();

  return json(results);
}

export async function onRequestOptions() {
  return cors();
}
