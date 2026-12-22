// functions/_lib/rate-limit.js
// Failed password counters, stored in D1 (table auth_attempts). Only failures
// are recorded, so normal use writes nothing.
//
// Sign-in counts failures per account+IP pair, so someone guessing at an
// account from their own address cannot lock its owner out. A much higher
// per-account ceiling still stops a guessing run spread over many addresses,
// and a per-IP limit stops one address trying many accounts.

export const LOGIN_WINDOW_MIN = 15;
export const LOGIN_MAX_PER_PAIR = 10;
export const LOGIN_MAX_PER_ACCOUNT = 200;
// Higher than per-pair: a school or club shares one IP across many people.
export const LOGIN_MAX_PER_IP = 50;
// Re-entering the current password while signed in (change password or
// email, delete account), counted per user.
export const PASSWORD_CHECK_MAX = 5;

// One IPv6 /64 is one network with endless addresses, so it counts as one IP.
export function ipKey(ip) {
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

const loginKeys = (email, ip) => {
  const addr = ipKey(ip);
  return [`pair:${email}|${addr}`, `acct:${email}`, `ip:${addr}`];
};

async function counts(DB, keys) {
  const { results } = await DB.prepare(
    `SELECT key, COUNT(*) AS n FROM auth_attempts
     WHERE key IN (${keys.map(() => '?').join(',')}) AND created_at > datetime('now', ?)
     GROUP BY key`
  ).bind(...keys, `-${LOGIN_WINDOW_MIN} minutes`).all();
  const by = Object.fromEntries((results || []).map(r => [r.key, r.n]));
  return keys.map(k => by[k] || 0);
}

async function record(DB, keys) {
  await DB.batch([
    ...keys.map(k => DB.prepare('INSERT INTO auth_attempts (key) VALUES (?)').bind(k)),
    // Keep the table small; rows older than a day can never count again.
    DB.prepare("DELETE FROM auth_attempts WHERE created_at < datetime('now', '-1 day')"),
  ]);
}

// `counted` is true once this request's own attempt is already recorded, so
// parallel requests cannot all read the count before any of them writes.
export async function loginBlocked(DB, email, ip, counted = false) {
  const [pair, acct, ipN] = await counts(DB, loginKeys(email, ip));
  const over = (n, max) => (counted ? n > max : n >= max);
  return over(pair, LOGIN_MAX_PER_PAIR) || over(acct, LOGIN_MAX_PER_ACCOUNT) || over(ipN, LOGIN_MAX_PER_IP);
}

// A sign-in that succeeds takes back the attempt it recorded up front.
export async function clearLoginAttempt(DB, email, ip) {
  await DB.batch(loginKeys(email, ip).map(k =>
    DB.prepare('DELETE FROM auth_attempts WHERE rowid = (SELECT MAX(rowid) FROM auth_attempts WHERE key = ?)').bind(k)));
}

export async function recordLoginFailure(DB, email, ip) {
  await record(DB, loginKeys(email, ip));
}

export const PASSWORD_CHECK_BLOCKED = 'Too many incorrect passwords. Please wait 15 minutes and try again.';

// Claims one attempt only while under the limit, in a single statement, so
// parallel guesses cannot all pass a check made before any was recorded.
async function claim(DB, key, max, window) {
  const r = await DB.prepare(
    `INSERT INTO auth_attempts (key) SELECT ?
     WHERE (SELECT COUNT(*) FROM auth_attempts WHERE key = ? AND created_at > datetime('now', ?)) < ?`
  ).bind(key, key, window, max).run();
  return r.meta.changes === 1;
}

export async function claimPasswordCheck(DB, userId) {
  return claim(DB, `pw:${userId}`, PASSWORD_CHECK_MAX, `-${LOGIN_WINDOW_MIN} minutes`);
}

// A correct password removes the attempt it claimed.
export async function clearPasswordCheck(DB, userId) {
  await DB.prepare('DELETE FROM auth_attempts WHERE rowid = (SELECT MAX(rowid) FROM auth_attempts WHERE key = ?)')
    .bind(`pw:${userId}`).run();
}

// Daily cap on emails one account can trigger (verification resend, password
// reset, email change), on top of each endpoint's short cooldown. Without it a
// signed-in account could keep sending mail from our domain to any address.
export const EMAILS_PER_DAY = 5;

// Claims one send before it happens; callers refund it when nothing is sent.
export async function claimEmailSend(DB, key) {
  return claim(DB, key, EMAILS_PER_DAY, '-1 day');
}

export async function refundEmailSend(DB, key) {
  await DB.prepare('DELETE FROM auth_attempts WHERE rowid = (SELECT MAX(rowid) FROM auth_attempts WHERE key = ?)')
    .bind(key).run();
}
