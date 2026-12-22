// cubingclubs-reminders/worker.js
// Daily cron. Nudges accounts that registered but never got a club into the
// directory, at 1, 3 and 14 days. Three audiences get three different messages
// because they are stuck for three different reasons.

import { sendEmail, submissionReminderEmail } from "../functions/_lib/email.js";
import { missingForSubmission } from "../functions/_lib/club-fields.js";

// stage N fires this many days after the account was created
const DAYS_FOR_STAGE = { 1: 1, 2: 3, 3: 14 };
const FINAL_STAGE = 3;

function randomToken() {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2, "0")).join("");
}

function ageInDays(createdAt) {
  // D1 stores datetime('now') as "YYYY-MM-DD HH:MM:SS" in UTC.
  const t = Date.parse(String(createdAt).replace(" ", "T") + "Z");
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / 86400000;
}

// Which message this person needs. Someone with a draft who has not confirmed
// their email is sent to verify first: finishing the draft would not help them,
// because submitting is gated on verification.
function audienceFor(row) {
  const hasDraft = row.club_id != null && !row.submitted_at;
  if (!row.email_verified) return "verify";
  if (hasDraft) return "finish";
  if (row.club_id == null) return "start";
  return null; // has a submitted club — nothing to chase
}

export async function runReminders(env) {
  const cap = parseInt(env.MAX_SENDS_PER_RUN || "200", 10);
  const appUrl = env.APP_URL || "https://cubingclubs.net";

  // The second OR arm readmits someone whose stage is spent but who has since
  // started a draft. Without it, a person who ignores the early nudges and then
  // starts typing on day 20 is filtered out and never hears about it again —
  // which drops the single most likely person on the list to actually finish.
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email, u.email_verified, u.created_at,
            u.reminder_stage, u.reminder_track, u.unsubscribe_token,
            c.id AS club_id, c.name AS club_name, c.submitted_at,
            c.created_at AS club_created_at,
            c.description, c.website, c.contact, c.phone,
            c.instagram, c.facebook, c.tiktok, c.community_group
       FROM users u
       LEFT JOIN clubs c ON c.user_id = u.id
      WHERE u.is_admin = 0
        AND u.reminders_opted_out = 0
        AND (
          u.reminder_stage < ?
          OR (c.id IS NOT NULL AND c.submitted_at = '' AND u.reminder_track != 'finish')
        )
      ORDER BY u.created_at ASC
      LIMIT ?`
  ).bind(FINAL_STAGE, cap * 4).all();

  let sent = 0, skipped = 0, failed = 0;

  for (const row of results) {
    if (sent >= cap) break;

    // One malformed row must never abort the run and silently drop everybody
    // else that day, so each user is isolated.
    try {

    const audience = audienceFor(row);

    // Already submitted. Stop evaluating this account for good.
    if (audience === null) {
      await env.DB.prepare("UPDATE users SET reminder_stage = ?, reminder_track = 'finish' WHERE id = ?")
        .bind(FINAL_STAGE, row.id).run();
      skipped++;
      continue;
    }

    // Starting a draft opens a fresh sequence, clocked from the day the draft
    // appeared. Only the finish track re-clocks, and only once (the only way
    // out of it is submitting), so nobody can receive more than six in total.
    const enteringFinish = audience === "finish" && row.reminder_track !== "finish";
    const stage = enteringFinish ? 0 : row.reminder_stage;
    const clockFrom = audience === "finish"
      ? (row.club_created_at || row.created_at)
      : row.created_at;

    const nextStage = stage + 1;
    // Defensive: a spent stage on a non-finish track is filtered out by the
    // query. If a row ever slips through, skip it rather than letting an
    // undefined threshold fall through to a template lookup that throws.
    if (!DAYS_FOR_STAGE[nextStage]) { skipped++; continue; }

    const age = ageInDays(clockFrom);
    if (age === null || age < DAYS_FOR_STAGE[nextStage]) { skipped++; continue; }

    let unsubToken = row.unsubscribe_token;
    if (!unsubToken) {
      unsubToken = randomToken();
      await env.DB.prepare("UPDATE users SET unsubscribe_token = ? WHERE id = ?")
        .bind(unsubToken, row.id).run();
    }

    // Verification tokens expire after 24 hours, so a day-3 or day-14 reminder
    // cannot reuse the one minted at registration. Mint a fresh one.
    let actionUrl = `${appUrl}/dashboard`;
    if (audience === "verify") {
      const verifyToken = randomToken();
      await env.DB.prepare(
        `UPDATE users SET verification_token = ?,
                          verification_token_expires = datetime('now', '+24 hours')
          WHERE id = ?`
      ).bind(verifyToken, row.id).run();
      actionUrl = `${appUrl}/verify-email?token=${verifyToken}`;
    }

    const unsubscribeUrl = `${appUrl}/api/unsubscribe?token=${unsubToken}`;
    const { subject, html } = submissionReminderEmail({
      audience,
      stage: nextStage,
      clubName: row.club_name,
      // The query aliases c.name to club_name to avoid colliding with the
      // user row, so map it back before asking what's missing.
      missing: audience === "finish"
        ? missingForSubmission({ ...row, name: row.club_name })
        : [],
      actionUrl,
      unsubscribeUrl,
    });

    try {
      await sendEmail({
        to: row.email, subject, html,
        // One-click unsubscribe (RFC 8058): mail apps POST to this URL.
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }, env);
    } catch (err) {
      // Leave reminder_stage alone so this retries tomorrow rather than
      // silently burning a stage the user never received.
      console.error(`reminder send failed for user ${row.id}:`, err.message);
      failed++;
      continue;
    }

    await env.DB.prepare("UPDATE users SET reminder_stage = ?, reminder_track = ? WHERE id = ?")
      .bind(nextStage, audience, row.id).run();
    sent++;

    } catch (err) {
      console.error(`reminder row failed for user ${row.id}:`, err.message);
      failed++;
    }
  }

  const summary = { sent, skipped, failed, candidates: results.length };
  console.log("[reminders]", JSON.stringify(summary));
  // The heartbeat proves the cron started; this records whether the sends
  // worked. /api/status serves it and the monitor alerts when failed > 0.
  try {
    await env.DB.prepare(
      "INSERT INTO site_settings (key, value) VALUES ('reminder_last_result', ?) " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(JSON.stringify({ sent, failed, at: new Date().toISOString() })).run();
  } catch (e) {
    console.log('[reminders] result write failed', String(e && e.message));
  }
  return summary;
}

export default {
  async scheduled(event, env, ctx) {
    // Heartbeat, written before the work so a cron that dies mid-run is still
    // visibly alive. /api/status serves it; the quality monitor alerts when it
    // is more than a day old. A cron that sends nothing and a cron that never
    // ran look identical without it.
    try {
      await env.DB.prepare(
        "INSERT INTO site_settings (key, value) VALUES ('reminder_last_run', ?) " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).bind(new Date().toISOString()).run();
    } catch (e) {
      console.log('[reminders] heartbeat failed', String(e && e.message));
    }
    ctx.waitUntil(runReminders(env));
  },
};
