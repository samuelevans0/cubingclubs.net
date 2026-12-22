// functions/api/auth/forgot-password.js
// POST /api/auth/forgot-password — { email, turnstile_token }
import { generateToken, getSession, json, cors } from '../../_lib/auth.js';
import { verifyTurnstile } from '../../_lib/turnstile.js';
import { sendEmail, passwordResetEmail } from '../../_lib/email.js';
import { claimEmailSend, refundEmailSend } from '../../_lib/rate-limit.js';

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = await request.json(); }
  catch { return json({ error: 'Invalid JSON' }, 400); }

  const { email, turnstile_token } = body;
  if (!email) return json({ error: 'Email required' }, 400);

  // A signed-in user asking for their own reset (the admin panel's "send me a
  // reset email" button) already passed the captcha at sign-in, and the panel
  // has no widget there, so it sent an empty token and always failed. Anyone
  // else, including a signed-in user naming another address, needs the captcha.
  const session = await getSession(request, env.DB);
  // Only for a verified address, so an account registered with someone else's
  // email cannot use this to mail them without a captcha.
  const ownReset = !!session && !!session.email_verified && session.email === String(email).toLowerCase().trim();
  if (!ownReset) {
    const ok = await verifyTurnstile(turnstile_token, env);
    if (!ok) return json({ error: 'Human verification failed. Please try again.' }, 400);
  }

  // Always return success to avoid revealing whether an account exists
  const user = await env.DB.prepare(
    'SELECT id, email, reset_token_expires FROM users WHERE email = ?'
  ).bind(email.toLowerCase().trim()).first();

  if (user) {
    // Anonymous requests stay silent when limited, so they cannot probe for
    // accounts; a signed-in user asking for their own reset is told the truth.
    const capKey = `reset:${user.id}`;
    if (!(await claimEmailSend(env.DB, capKey))) {
      if (ownReset) return json({ error: 'Too many reset emails today. Please try again tomorrow.' }, 429);
      return json({ ok: true });
    }

    // One reset email per 5 minutes. The conditional update claims the slot,
    // so parallel requests cannot all pass the check and send.
    const token = generateToken();
    const claimed = await env.DB.prepare(
      `UPDATE users SET reset_token = ?, reset_token_expires = datetime('now', '+1 hour')
       WHERE id = ? AND (reset_token_expires IS NULL OR reset_token_expires = ''
         OR datetime(reset_token_expires, '-1 hour', '+5 minutes') <= datetime('now'))`
    ).bind(token, user.id).run();
    if (!claimed.meta.changes) {
      await refundEmailSend(env.DB, capKey);
      if (ownReset) return json({ error: 'A reset email was sent less than 5 minutes ago. Check your inbox.' }, 429);
      return json({ ok: true });
    }

    const appUrl = env.APP_URL || 'https://cubingclubs.net';
    // waitUntil, not a bare call: the handler returns immediately below, and a
    // dangling promise is cancelled when the request context tears down — the
    // send was being killed mid-flight, so no reset email ever arrived.
    waitUntil(sendEmail({
      to: user.email,
      subject: 'Reset your CubingClubs.net password',
      html: passwordResetEmail(`${appUrl}/reset-password?token=${token}`)
    }, env).catch(async err => {
      console.error('Reset email failed:', err);
      // Nothing was sent, so give back the daily slot and end the cooldown.
      await refundEmailSend(env.DB, capKey);
      await env.DB.prepare(`UPDATE users SET reset_token_expires = datetime('now', '+1 hour', '-5 minutes')
        WHERE id = ? AND reset_token = ?`).bind(user.id, token).run();
    }));
  }

  return json({ ok: true });
}

export async function onRequestOptions() { return cors(); }
