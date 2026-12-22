// POST /api/sync/scc
// Called by sodacitycubing.com after any meeting change.
// Replaces all meetings for the SCC club (id=1) with the provided list.
// A bad push (empty, malformed, or one that would drop more than half of the
// upcoming meetings) is refused with 409 and nothing is changed. A real large
// cut can be pushed with "allow_large_change": true.

import { json } from "../../_lib/auth.js";

export async function onRequestPost({ request, env }) {
  const SCC_CLUB_ID = env.SCC_CLUB_ID ? Number(env.SCC_CLUB_ID) : 1;
  // Verify shared secret
  const secret = request.headers.get('X-Sync-Secret');
  if (!secret || secret !== env.SCC_SYNC_SECRET) {
    return json({ error: 'Unauthorized' }, 403);
  }

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }

  if (!body || !Array.isArray(body.meetings)) return json({ error: 'meetings must be a list' }, 400);
  const meetings = body.meetings;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  if (meetings.some(m => !m || typeof m.date !== 'string' || !DATE.test(m.date))) {
    return json({ error: 'Every meeting needs a date as YYYY-MM-DD' }, 400);
  }

  if (body.allow_large_change !== true) {
    const today = new Date().toISOString().slice(0, 10);
    const { results } = await env.DB.prepare(
      "SELECT date, time FROM meetings WHERE club_id = ? AND date >= ?"
    ).bind(SCC_CLUB_ID, today).all();
    const incoming = new Set(meetings.map(m => `${m.date}|${m.start_time || ''}`));
    const dropped = results.filter(r => !incoming.has(`${r.date}|${r.time || ''}`)).length;
    if (results.length && dropped * 2 > results.length) {
      return json({
        error: `Refused: this list drops ${dropped} of ${results.length} upcoming meetings. Send "allow_large_change": true if that is intended.`,
      }, 409);
    }
  }

  // Wipe existing SCC meetings and re-insert the full list from SCC
  const statements = [
    env.DB.prepare("DELETE FROM meetings WHERE club_id = ?").bind(SCC_CLUB_ID),
    ...meetings.map(m =>
      env.DB.prepare(
        `INSERT INTO meetings
           (club_id, meeting_type, date, time, end_time,
            location_name, address, address_line2, city, state, country, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        SCC_CLUB_ID,
        'Club Meeting',
        m.date,
        m.start_time  || '',
        m.end_time    || '',
        m.location_name || '',
        m.address     || '',
        '',
        'Columbia',
        'South Carolina',
        'United States',
        m.notes || ''
      )
    )
  ];

  await env.DB.batch(statements);

  return json({ ok: true, synced: meetings.length });
}
