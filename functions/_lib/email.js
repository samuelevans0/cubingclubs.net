// functions/_lib/email.js
// Transactional email via Resend (resend.com)

const S = `
body{font-family:Arial,sans-serif;background:#F6F7F9;margin:0;padding:40px 20px}
.w{max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:40px;border:1px solid #E4E7EC}
.logo{text-align:center;margin-bottom:28px}
.li{display:inline-block;background:#1A56DB;border-radius:10px;padding:10px 12px;margin-bottom:8px}
.lt{font-size:18px;font-weight:700;color:#111827}
.lt span{color:#1A56DB}
h1{font-size:22px;color:#111827;margin:0 0 10px}
p{color:#4B5563;font-size:15px;line-height:1.6;margin:0 0 20px}
.btn{display:block;text-align:center;background:#1A56DB;color:#fff!important;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:600;font-size:15px;margin-bottom:20px}
.link{color:#1A56DB;word-break:break-all;font-size:12px;text-align:center;display:block;margin-bottom:16px}
.small{color:#6B7280;font-size:12px;text-align:center;margin:0}
.todo{margin:0 0 20px;padding:12px 16px 12px 32px;background:#F9FAFB;border:1px solid #E4E7EC;border-radius:8px;color:#4B5563;font-size:15px;line-height:1.9}
.unsub{color:#6B7280;font-size:12px;text-align:center;margin:24px 0 0;padding-top:16px;border-top:1px solid #E4E7EC}
.unsub a{color:#6B7280}
`;

const LOGO = `<div class="logo">
  <img src="https://cubingclubs.net/logo.png" width="48" height="48" alt="CubingClubs.net" style="border-radius:10px;display:block;margin:0 auto 8px;" />
  <div class="lt">CubingClubs<span>.net</span></div>
</div>`;

function wrap(body) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${S}</style></head><body><div class="w">${LOGO}${body}</div></body></html>`;
}

// Escape values that originate from user/admin input before embedding in email HTML.
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function verificationEmail(link) {
  return wrap(`
    <h1>Verify your email</h1>
    <p>Thanks for signing up for CubingClubs.net! Click below to verify your email address and activate your account.</p>
    <a class="btn" href="${link}">Verify Email Address</a>
    <span class="link">${link}</span>
    <p class="small">Link expires in 24 hours. If you didn't create an account, ignore this email.</p>
  `);
}

export function passwordResetEmail(link) {
  return wrap(`
    <h1>Reset your password</h1>
    <p>We received a request to reset your CubingClubs.net password. Click below to choose a new one.</p>
    <a class="btn" href="${link}">Reset Password</a>
    <span class="link">${link}</span>
    <p class="small">Link expires in 1 hour. If you didn't request this, you can safely ignore this email.</p>
  `);
}

export function emailChangeEmail(link, newEmail) {
  return wrap(`
    <h1>Confirm your new email</h1>
    <p>Click below to confirm <strong>${esc(newEmail)}</strong> as your new CubingClubs.net email address.</p>
    <a class="btn" href="${link}">Confirm New Email</a>
    <span class="link">${link}</span>
    <p class="small">Link expires in 24 hours. If you didn't request this, ignore this email.</p>
  `);
}

export function clubApprovedEmail(clubName, clubUrl) {
  return wrap(`
    <h1>Your club has been approved!</h1>
    <p>Great news: <strong>${esc(clubName)}</strong> has been approved and is now live on CubingClubs.net.</p>
    <a class="btn" href="${esc(clubUrl)}">View Your Club Page</a>
    <p class="small">Log in to your dashboard any time to update your listing or schedule meetings.</p>
  `);
}

export function clubDeniedEmail(clubName, reason) {
  return wrap(`
    <h1>Update on your club submission</h1>
    <p>Unfortunately, <strong>${esc(clubName)}</strong> was not approved at this time.</p>
    ${reason ? `<p><strong>Reason:</strong> ${esc(reason)}</p>` : ''}
    <p>If you have questions or think this was a mistake, reply to this email or reach out at <a href="mailto:cubingclubs@gmail.com">cubingclubs@gmail.com</a>.</p>
    <p class="small">You can update your listing in the dashboard and resubmit.</p>
  `);
}

export async function sendEmail({ to, subject, html, headers }, env) {
  // Fail closed: a missing key used to log and return, so every caller (and
  // the reminder Worker) counted an email nobody received as sent.
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured');
  // No fallback on purpose: the old default pointed at a domain with no DNS,
  // so an unset value failed every send silently instead of loudly.
  if (!env.EMAIL_FROM) throw new Error('EMAIL_FROM is not configured');
  const from = env.EMAIL_FROM;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html, reply_to: 'cubingclubs@gmail.com', ...(headers ? { headers } : {}) }),
  });
  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Email failed: ${body}`);
    err.status = res.status;
    throw err;
  }
}

// --- Submission reminders (1 / 3 / 14 days) ---------------------------------
// audience: 'verify'  — registered, email never confirmed, no club row
//           'start'   — confirmed, but never entered anything
//           'finish'  — has a saved draft that was never submitted
// stage:    1 = day 1, 2 = day 3, 3 = day 14 (final)

const REMINDER_COPY = {
  verify: {
    1: {
      subject: "Confirm your email to list your club",
      h1: "One step left",
      body: "<p>Your CubingClubs.net account is set up. Confirm this address and you can add your club to the directory.</p>",
    },
    2: {
      subject: "Your club isn't listed yet",
      h1: "Your email still isn't confirmed",
      body: "<p>Nothing you enter can go live until this address is confirmed. It takes one click.</p>",
    },
    3: {
      subject: "Last reminder about your CubingClubs.net account",
      h1: "Last reminder",
      body: "<p>This address was never confirmed, so your club isn't in the directory. This is the last email we'll send about it.</p>",
    },
  },
  start: {
    1: {
      subject: "Add your club to CubingClubs.net",
      h1: "Add your club",
      body: "<p>Your account is ready and nothing has been entered yet. A listing needs a name, where you meet, a short description, and one way for people to reach you.</p>",
    },
    2: {
      subject: "Your club isn't listed yet",
      h1: "Your club isn't listed yet",
      body: "<p>You signed up a few days ago but haven't added a listing. Cubers searching your area won't find you until you do.</p>",
    },
    3: {
      subject: "Last reminder about your club listing",
      h1: "Last reminder",
      body: "<p>Your account is still empty, so there's nothing in the directory for your club. This is the last email we'll send about it. Your account stays open if you want to come back to it.</p>",
    },
  },
  finish: {
    1: {
      subject: "Finish your club listing",
      h1: "Saved, but not submitted",
      body: name => `<p>Everything you entered for <strong>${name}</strong> is saved. It hasn't been submitted for review, so it isn't public yet.</p>`,
    },
    2: {
      subject: "Your club is still a draft",
      h1: "Still a draft",
      body: name => `<p><strong>${name}</strong> has been sitting unsubmitted for a few days. Nothing is lost, it just hasn't been sent to us for review.</p>`,
    },
    3: {
      subject: "Last reminder about your club listing",
      h1: "Last reminder",
      body: name => `<p><strong>${name}</strong> is still saved and still unsubmitted. This is the last email we'll send about it. Log in whenever you're ready and it will be where you left it.</p>`,
    },
  },
};

const REMINDER_CTA = {
  verify: "Confirm email address",
  start:  "Add your club",
  finish: "Finish and submit",
};

export function submissionReminderEmail({ audience, stage, clubName, missing, actionUrl, unsubscribeUrl }) {
  const copy = REMINDER_COPY[audience]?.[stage];
  if (!copy) throw new Error(`No reminder copy for ${audience} stage ${stage}`);

  const name = esc(clubName || "your club");
  const body = typeof copy.body === "function" ? copy.body(name) : copy.body;

  const todo = (audience === "finish" && missing?.length)
    ? `<p>Still needed before it can be submitted:</p>
       <ul class="todo">${missing.map(m => `<li>${esc(m)}</li>`).join("")}</ul>`
    : "";

  const expiry = audience === "verify"
    ? `<p class="small">This link is good for 24 hours.</p>`
    : "";

  return {
    subject: copy.subject,
    html: wrap(`
      <h1>${copy.h1}</h1>
      ${body}
      ${todo}
      <a class="btn" href="${esc(actionUrl)}">${REMINDER_CTA[audience]}</a>
      ${expiry}
      <p class="unsub"><a href="${esc(unsubscribeUrl)}">Stop receiving these reminders</a></p>
    `),
  };
}
