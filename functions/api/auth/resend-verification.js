// functions/api/auth/resend-verification.js
// POST /api/auth/resend-verification (authenticated)
import { getSession, generateToken, json, cors } from '../../_lib/auth.js';
import { sendEmail, verificationEmail } from '../../_lib/email.js';
import { claimEmailSend, refundEmailSend } from '../../_lib/rate-limit.js';

export async function onRequestPost({ request, env }) {
  const session = await getSession(request, env.DB);
  if (!session) return json({ error: 'Not authenticated' }, 401);

  const user = await env.DB.prepare(
    'SELECT id, email, email_verified, verification_token_expires FROM users WHERE id = ?'
  ).bind(session.user_id).first();

  if (!user) return json({ error: 'User not found' }, 404);
  if (user.email_verified) return json({ error: 'Email already verified' }, 400);

  const capKey = `verify-resend:${user.id}`;
  if (!(await claimEmailSend(env.DB, capKey))) {
    return json({ error: 'daily_limit' }, 429);
  }

  // One email per 2 minutes. The conditional update claims the slot, so
  // parallel requests cannot all pass the check and send.
  const token = generateToken();
  const claimed = await env.DB.prepare(
    `UPDATE users SET verification_token = ?, verification_token_expires = datetime('now', '+24 hours')
     WHERE id = ? AND (verification_token_expires IS NULL OR verification_token_expires = ''
       OR datetime(verification_token_expires, '-24 hours', '+2 minutes') <= datetime('now'))`
  ).bind(token, user.id).run();
  if (!claimed.meta.changes) {
    await refundEmailSend(env.DB, capKey);
    return json({ error: 'Please wait a moment before requesting another email.' }, 429);
  }

  const appUrl = env.APP_URL || 'https://cubingclubs.net';
  try {
    await sendEmail({
      to: user.email,
      subject: 'Verify your CubingClubs.net email',
      html: verificationEmail(`${appUrl}/verify-email?token=${token}`)
    }, env);
  } catch (err) {
    // Nothing was sent, so give back the daily slot and end the cooldown.
    await refundEmailSend(env.DB, capKey);
    await env.DB.prepare(
      `UPDATE users SET verification_token_expires = datetime('now', '+24 hours', '-2 minutes')
       WHERE id = ? AND verification_token = ?`
    ).bind(user.id, token).run();
    if (err.status === 429) return json({ error: 'daily_limit' }, 429);
    console.error('Verification email failed:', err);
    return json({ error: 'The email could not be sent. Please try again in a moment.' }, 502);
  }

  return json({ ok: true });
}

export async function onRequestOptions() { return cors(); }
