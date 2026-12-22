// functions/api/status.js
// Public, read-only health for the monitor. The daily reminder Worker records
// `reminder_last_run` when it starts and `reminder_last_result` ({sent,
// failed, at}) when it finishes. The monitor alerts when the run is stale or
// reminder_delivered_ok is false. Exposes only counts and timestamps.
import { cors } from '../_lib/auth.js';

export async function onRequestGet({ env }) {
  const rows = await env.DB.prepare(
    "SELECT key, value FROM site_settings WHERE key IN ('reminder_last_run', 'reminder_last_result')"
  ).all().catch(() => ({ results: [] }));
  const values = Object.fromEntries((rows.results || []).map((r) => [r.key, r.value]));
  let result = null;
  try { result = values.reminder_last_result ? JSON.parse(values.reminder_last_result) : null; } catch {}

  // Approved clubs with no coordinates are missing from the map.
  const missing = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM clubs WHERE approved = 1 AND (lat IS NULL OR lng IS NULL)'
  ).first().catch(() => null);

  return new Response(JSON.stringify({
    ok: true,
    now: new Date().toISOString(),
    reminder_last_run: values.reminder_last_run || null,
    reminder_last_result: result,
    // No recorded result yet (first run pending) is not a failure.
    reminder_delivered_ok: !result || result.failed === 0,
    approved_clubs_without_location: missing ? missing.n : null,
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestOptions() { return cors(); }
