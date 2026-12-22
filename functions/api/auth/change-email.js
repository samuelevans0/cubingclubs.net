// functions/api/auth/change-email.js
// POST /api/auth/change-email (authenticated) — { new_email, password }
import { getSession, verifyPassword, generateToken, json, cors } from '../../_lib/auth.js';
import { sendEmail, emailChangeEmail } from '../../_lib/email.js';
import { claimPasswordCheck, clearPasswordCheck, PASSWORD_CHECK_BLOCKED, claimEmailSend, refundEmailSend } from '../../_lib/rate-limit.js';

const EMAIL_CHANGE_COOLDOWN_MIN = 5;

export async function onRequestPost({ request, env }) {
  const session = await getSession(request, env.DB);
  if (!session) return json({ error: 'Not authenticated' }, 401);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: 'Invalid JSON' }, 400); }

  const { new_email, password } = body;
  if (!new_email || !password) return json({ error: 'New email and password required' }, 400);

  const normalized = new_email.toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return json({ error: 'Invalid email address' }, 400);
  }

  const user = await env.DB.prepare(
    'SELECT id, password_hash FROM users WHERE id = ?'
  ).bind(session.user_id).first();

  if (!(await claimPasswordCheck(env.DB, session.user_id))) return json({ error: PASSWORD_CHECK_BLOCKED }, 429);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return json({ error: 'Password is incorrect' }, 401);
  }
  await clearPasswordCheck(env.DB, session.user_id);

  const capKey = `email-change:${session.user_id}`;
  if (!(await claimEmailSend(env.DB, capKey))) {
    return json({ error: 'Too many email change requests today. Please try again tomorrow.' }, 429);
  }

  // Check new email not already in use
  const taken = await env.DB.prepare(
    'SELECT id FROM users WHERE email = ? AND id != ?'
  ).bind(normalized, session.user_id).first();
  if (taken) {
    await refundEmailSend(env.DB, capKey);
    return json({ error: 'That email address is already in use' }, 400);
  }

  // One confirmation email per cooldown. The conditional update claims the
  // slot, so parallel requests cannot all pass the check and send.
  const token = generateToken();
  const claimed = await env.DB.prepare(
    `UPDATE users SET pending_email = ?, email_change_token = ?,
     email_change_token_expires = datetime('now', '+24 hours')
     WHERE id = ? AND (email_change_token_expires IS NULL OR email_change_token_expires = ''
       OR datetime(email_change_token_expires, '-24 hours', ?) <= datetime('now'))`
  ).bind(normalized, token, session.user_id, `+${EMAIL_CHANGE_COOLDOWN_MIN} minutes`).run();
  if (!claimed.meta.changes) {
    await refundEmailSend(env.DB, capKey);
    return json({ error: `Please wait ${EMAIL_CHANGE_COOLDOWN_MIN} minutes before requesting another email change.` }, 429);
  }

  const appUrl = env.APP_URL || 'https://cubingclubs.net';
  try {
    await sendEmail({
      to: normalized,
      subject: 'Confirm your new CubingClubs.net email',
      html: emailChangeEmail(`${appUrl}/verify-email?token=${token}&change=1`, normalized)
    }, env);
  } catch (err) {
    // Nothing was sent, so give back the daily slot and end the cooldown.
    console.error('Email change email failed:', err);
    await refundEmailSend(env.DB, capKey);
    await env.DB.prepare(
      `UPDATE users SET email_change_token_expires = datetime('now', '+24 hours', ?)
       WHERE id = ? AND email_change_token = ?`
    ).bind(`-${EMAIL_CHANGE_COOLDOWN_MIN} minutes`, session.user_id, token).run();
    return json({ error: 'The email could not be sent. Please try again in a moment.' }, 502);
  }

  return json({ ok: true });
}

export async function onRequestOptions() { return cors(); }
