// functions/api/unsubscribe.js
// GET  /api/unsubscribe?token=… — confirmation page
// POST /api/unsubscribe          — actually opt out
//
// The opt-out is a POST, not a GET, because mail clients and security scanners
// prefetch links in email. A GET that mutates would unsubscribe people who
// never clicked anything.

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function page(bodyHtml) {
  return new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Email preferences | CubingClubs.net</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#F6F7F9;margin:0;padding:48px 20px;color:#111827}
.w{max-width:460px;margin:0 auto;background:#fff;border:1px solid #E4E7EC;border-radius:12px;padding:36px;text-align:center}
h1{font-size:20px;margin:0 0 10px}
p{color:#4B5563;font-size:15px;line-height:1.6;margin:0 0 22px}
button{background:#1A56DB;color:#fff;border:0;border-radius:8px;padding:13px 26px;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit}
a{color:#1A56DB}
</style></head><body><div class="w">${bodyHtml}</div></body></html>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

export async function onRequestGet({ request }) {
  const token = new URL(request.url).searchParams.get("token") || "";
  // The token is not looked up here. Confirming existence on GET would let
  // anyone probe for valid tokens, and the POST validates it anyway.
  return page(`
    <h1>Stop reminder emails?</h1>
    <p>This stops the reminders about finishing your club listing. Account emails like password resets and approval notices keep working.</p>
    <form method="POST" action="/api/unsubscribe">
      <input type="hidden" name="token" value="${esc(token)}" />
      <button type="submit">Stop these reminders</button>
    </form>
  `);
}

export async function onRequestPost({ request, env }) {
  // One-click unsubscribe from a mail app (RFC 8058) posts to the link itself,
  // so the token arrives in the query string.
  let token = new URL(request.url).searchParams.get("token") || "";
  const ct = request.headers.get("Content-Type") || "";
  if (!token && ct.includes("application/json")) {
    try { token = (await request.json()).token || ""; } catch {}
  } else if (!token) {
    try { token = (await request.formData()).get("token") || ""; } catch {}
  }

  // Tokens are 256-bit random, so saying a link is unknown reveals nothing
  // guessable. Claiming success for a bad link would leave people still
  // getting reminders after being told they would not.
  const valid = typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
  const res = valid
    ? await env.DB.prepare("UPDATE users SET reminders_opted_out = 1 WHERE unsubscribe_token = ?").bind(token).run()
    : null;
  if (!res || !res.meta || !res.meta.changes) {
    return page(`
    <h1>This link didn't work</h1>
    <p>We couldn't match this unsubscribe link to an account, so nothing changed. Use the link in your most recent reminder, or email <a href="mailto:cubingclubs@gmail.com">cubingclubs@gmail.com</a> and we'll stop them for you.</p>
  `);
  }

  return page(`
    <h1>You're unsubscribed</h1>
    <p>You won't get any more reminders about your club listing. You can still log in and finish it any time.</p>
    <p><a href="/dashboard">Go to your dashboard</a></p>
  `);
}
