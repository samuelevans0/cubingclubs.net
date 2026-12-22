// Regression tests for the 2026-12-11 security findings. Each test fails on
// the code before the fix. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeEnv, addUser, addSession, call, sent } from './harness.mjs';
import { verifyTurnstile } from '../functions/_lib/turnstile.js';
import { onRequestPost as login } from '../functions/api/auth/login.js';
import { onRequestPost as changeEmail } from '../functions/api/auth/change-email.js';
import { onRequestPost as changePassword } from '../functions/api/auth/change-password.js';
import { onRequestPost as autosave } from '../functions/api/club/autosave.js';
import { onRequestPost as submitClub } from '../functions/api/club/update.js';
import { onRequestPost as adminUpdate } from '../functions/api/admin/club/update.js';
import * as fields from '../functions/_lib/club-fields.js';
import { getSession } from '../functions/_lib/auth.js';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(root + p, 'utf8');

// 1. Login: captcha before password for everyone, plus attempt limits.
test('login checks the captcha before the password', async () => {
  const env = makeEnv();
  await addUser(env, 'a@example.com', 'correct-horse');
  const r = await call(login, env, { email: 'a@example.com', password: 'wrong', turnstile_token: 'bad' });
  assert.equal(r.status, 400, 'a wrong password must not be answered before the captcha passes');
});

test('admins do not skip the captcha', async () => {
  const env = makeEnv();
  await addUser(env, 'admin@example.com', 'correct-horse', { admin: 1 });
  const bad = await call(login, env, { email: 'admin@example.com', password: 'correct-horse', turnstile_token: 'bad' });
  assert.equal(bad.status, 400);
  const good = await call(login, env, { email: 'admin@example.com', password: 'correct-horse', turnstile_token: 'good' });
  assert.equal(good.status, 200);
});

// Round 3: lockout counts per account+IP pair, so guessing from one address
// cannot lock the owner out from theirs.
test('10 failures from one IP block that IP for the account; the owner elsewhere still signs in', async () => {
  const env = makeEnv();
  await addUser(env, 'victim@example.com', 'correct-horse');
  await addUser(env, 'other@example.com', 'correct-horse');
  for (let i = 0; i < 10; i++) {
    const r = await call(login, env, { email: 'Victim@example.com ', password: 'guess' + i, turnstile_token: 'good' }, { ip: '198.51.100.7' });
    assert.equal(r.status, 401);
  }
  const attacker = await call(login, env, { email: 'victim@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '198.51.100.7' });
  assert.equal(attacker.status, 429);
  const owner = await call(login, env, { email: 'victim@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '198.51.100.200' });
  assert.equal(owner.status, 200);
  const other = await call(login, env, { email: 'other@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '198.51.100.7' });
  assert.equal(other.status, 200);
});

test('a guessing run spread over many IPs still hits the per-account ceiling', async () => {
  const env = makeEnv();
  await addUser(env, 'spread@example.com', 'correct-horse');
  for (let i = 0; i < 199; i++) await env.DB.prepare('INSERT INTO auth_attempts (key) VALUES (?)').bind('acct:spread@example.com').run();
  const under = await call(login, env, { email: 'spread@example.com', password: 'wrong', turnstile_token: 'good' }, { ip: '198.51.100.50' });
  assert.equal(under.status, 401);
  const r = await call(login, env, { email: 'spread@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '198.51.100.51' });
  assert.equal(r.status, 429);
});

test('login is refused after 50 failures from one IP', async () => {
  const env = makeEnv();
  await addUser(env, 'b@example.com', 'correct-horse');
  for (let i = 0; i < 50; i++) await env.DB.prepare('INSERT INTO auth_attempts (key) VALUES (?)').bind('ip:192.0.2.9').run();
  const r = await call(login, env, { email: 'b@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '192.0.2.9' });
  assert.equal(r.status, 429);
  const elsewhere = await call(login, env, { email: 'b@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '192.0.2.10' });
  assert.equal(elsewhere.status, 200);
});

test('old failures stop counting after the window', async () => {
  const env = makeEnv();
  await addUser(env, 'c@example.com', 'correct-horse');
  for (let i = 0; i < 10; i++) await env.DB.prepare("INSERT INTO auth_attempts (key, created_at) VALUES (?, datetime('now', '-20 minutes'))").bind('pair:c@example.com|203.0.113.1').run();
  const r = await call(login, env, { email: 'c@example.com', password: 'correct-horse', turnstile_token: 'good' });
  assert.equal(r.status, 200);
});

// 2. Previews: no production data, captcha fails closed without a secret.
test('captcha fails closed when the secret is missing', async () => {
  assert.equal(await verifyTurnstile('good', {}), false);
});

test('preview deployments are bound to a different database than production', () => {
  const toml = read('wrangler.toml');
  const top = toml.split(/\n\[\[env\./)[0].match(/database_id\s*=\s*"([^"]+)"/)?.[1];
  const preview = toml.match(/\[\[env\.preview\.d1_databases\]\][^[]*?binding\s*=\s*"DB"[^[]*?database_id\s*=\s*"([^"]+)"/)?.[1];
  assert.ok(top, 'production binding present');
  assert.ok(preview, 'preview DB binding present');
  assert.notEqual(preview, top);
});

// 3. Change-email cooldown.
test('change-email sends at most one email per cooldown', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'd@example.com', 'correct-horse');
  const token = await addSession(env, id);
  const before = sent.length;
  const first = await call(changeEmail, env, { new_email: 'one@example.com', password: 'correct-horse' }, { token });
  assert.equal(first.status, 200);
  const second = await call(changeEmail, env, { new_email: 'two@example.com', password: 'correct-horse' }, { token });
  assert.equal(second.status, 429);
  assert.equal(sent.length - before, 1);
  // After the cooldown a new request goes through.
  await env.DB.prepare("UPDATE users SET email_change_token_expires = datetime('now', '+24 hours', '-6 minutes') WHERE id = ?").bind(id).run();
  const third = await call(changeEmail, env, { new_email: 'three@example.com', password: 'correct-horse' }, { token });
  assert.equal(third.status, 200);
});

test('change-email sends at most 5 emails per account per day', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'cap@example.com', 'correct-horse');
  const token = await addSession(env, id);
  const before = sent.length;
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    // Step past the 5-minute cooldown each time so only the daily cap applies.
    await env.DB.prepare("UPDATE users SET email_change_token_expires = datetime('now', '+24 hours', '-6 minutes') WHERE id = ?").bind(id).run();
    statuses.push((await call(changeEmail, env, { new_email: `n${i}@example.com`, password: 'correct-horse' }, { token })).status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  assert.equal(sent.length - before, 5);
});

// 4. Autosave applies name and social validation once a club is submitted.
async function clubOwner(env, { approved = 1, submitted = true } = {}) {
  const id = await addUser(env, `owner${Math.random()}@example.com`, 'correct-horse');
  await env.DB.prepare(`INSERT INTO clubs (user_id, name, slug, description, website, approved, submitted_at)
    VALUES (?, 'Test Cube Club', ?, 'A friendly weekly cubing meetup for all ages.', 'https://example.com', ?, ?)`)
    .bind(id, 'test-' + id, approved, submitted ? '2026-01-01 00:00:00' : '').run();
  return addSession(env, id);
}

test('autosave rejects a link-shaped name on an approved club', async () => {
  const env = makeEnv();
  const token = await clubOwner(env);
  const r = await call(autosave, env, { name: 'https://spam.example.com' }, { token });
  assert.equal(r.status, 400);
});

test('autosave rejects an off-site social link on an approved club', async () => {
  const env = makeEnv();
  const token = await clubOwner(env);
  const r = await call(autosave, env, { instagram: 'https://evil.example/instagram.com' }, { token });
  assert.equal(r.status, 400);
  const ok = await call(autosave, env, { instagram: 'https://www.instagram.com/testcubeclub' }, { token });
  assert.equal(ok.status, 200);
});

test('autosave still keeps half-typed social links on a draft, but never a script link', async () => {
  const env = makeEnv();
  const token = await clubOwner(env, { approved: 0, submitted: false });
  const half = await call(autosave, env, { instagram: 'https://www.inst' }, { token });
  assert.equal(half.status, 200);
  const script = await call(autosave, env, { website: 'javascript:alert(document.cookie)' }, { token });
  assert.equal(script.status, 400);
});

test('photo and logo must be an uploaded image or an https image, even on a draft', async () => {
  const env = makeEnv();
  const token = await clubOwner(env, { approved: 0, submitted: false });
  const bad = await call(autosave, env, { photo_url: 'x" onerror="alert(document.cookie)' }, { token });
  assert.equal(bad.status, 400);
  const badLogo = await call(autosave, env, { logo_url: 'data:image/png;base64,AAAA" onload="x' }, { token });
  assert.equal(badLogo.status, 400);
  const ok = await call(autosave, env, { photo_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', logo_url: 'https://cdn.example.com/logo.png' }, { token });
  assert.equal(ok.status, 200);
});

// 5. Social links: http(s) only, on save and on render.
test('submit rejects a script link disguised with the right domain', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'e@example.com', 'correct-horse');
  const token = await addSession(env, id);
  const r = await call(submitClub, env, {
    name: 'Test Cube Club', description: 'A friendly weekly cubing meetup for all ages.',
    contact: 'club@example.com', youtube: 'javascript:alert(1)//youtube.com',
  }, { token });
  assert.equal(r.status, 400);
});

test('admin club edit rejects a script link', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'admin2@example.com', 'correct-horse', { admin: 1 });
  const token = await addSession(env, id);
  await clubOwner(env);
  const r = await call(adminUpdate, env, { club_id: 1, website: 'data:text/html,<script>alert(1)</script>' }, { token });
  assert.equal(r.status, 400);
});

test('every link stored in production today still passes', () => {
  // Link values from the live clubs table on 2026-12-11 (all public on the site).
  const live = [
    { website: 'sodacitycubing.com', youtube: 'https://www.youtube.com/@sodacitycubing', instagram: 'https://www.instagram.com/sodacitycubing', tiktok: 'https://www.tiktok.com/@sodacitycubing', facebook: 'https://www.facebook.com/sodacitycubing1', community_group: 'https://groupme.com/join_group/111871179/gd5vEgAW/' },
    { instagram: 'https://www.instagram.com/hawaiicubingcommunity?igsh=MW1hOGplZjQzYjk5Mw%3D%3D&utm_source=qr', facebook: 'https://www.facebook.com/share/g/18GG5UePzA/?mibextid=wwXIfr', website: 'hawaiicubingcommunity.org' },
    { website: 'https://rb.gy/key4bf', youtube: 'https://www.youtube.com/@Bcabh', tiktok: 'https://www.tiktok.com/@bahraincubeassociation?_r=1&_t=ZS-968L586faEy' },
    { facebook: 'https://www.facebook.com/profile.php?id=61555130411445', community_group: 'https://discord.gg/yNVmK8Em6' },
    { website: 'https://xpsilonz.github.io/bmssrcc/', instagram: 'https://instagram.com/cubing.ul', youtube: 'https://www.youtube.com/c/cubelelo_official' },
  ];
  for (const row of live) assert.equal(fields.validateSocials(row), null, JSON.stringify(row));
});

test('pages render every social link through the scheme-safe helper', () => {
  for (const page of ['public/index.html', 'public/club.html']) {
    const html = read(page);
    for (const f of ['website', 'youtube', 'instagram', 'tiktok', 'facebook', 'community_group']) {
      const raw = new RegExp(`(href: club\\.${f}\\b|esc\\(club\\.${f}\\))`);
      assert.doesNotMatch(html, raw, `${page} renders club.${f} without ensureHttp`);
    }
    const src = html.match(/function ensureHttp\(url\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(src, `${page}: ensureHttp not found`);
    const ensureHttp = new Function(`${src}; return ensureHttp;`)();
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '\u0001javascript:alert(1)', 'data:text/html,x', 'vbscript:x']) {
      const out = ensureHttp(bad);
      assert.ok(out === '#' || /^https?:\/\/[^/]*\./.test(out), `${page}: ${JSON.stringify(bad)} -> ${out}`);
    }
    assert.equal(ensureHttp('sodacitycubing.com'), 'https://sodacitycubing.com/');
    assert.equal(ensureHttp('HTTPS://www.instagram.com/x'), 'https://www.instagram.com/x');
  }
  assert.equal(fields.parseWebLink('javascript:alert(1)'), null);
});

// 6. Password change revokes other sessions.
test('changing the password signs out every other session', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'f@example.com', 'correct-horse');
  const mine = await addSession(env, id);
  const stolen = await addSession(env, id);
  const r = await call(changePassword, env, { current_password: 'correct-horse', new_password: 'battery-staple' }, { token: mine });
  assert.equal(r.status, 200);
  const req = (t) => new Request('https://cubingclubs.net/', { headers: { Cookie: `session=${t}` } });
  assert.equal(await getSession(req(stolen), env.DB), null, 'other session still valid');
  assert.ok(await getSession(req(mine), env.DB), 'current session should stay signed in');
});

// 7. Admin panel "send me a reset email" posts no captcha token.
import { onRequestPost as forgotPassword } from '../functions/api/auth/forgot-password.js';

test('a signed-in user can send their own reset email without a captcha; others still need one', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'admin3@example.com', 'correct-horse', { admin: 1 });
  await addUser(env, 'someone@example.com', 'correct-horse');
  const token = await addSession(env, id);
  const own = await call(forgotPassword, env, { email: 'admin3@example.com', turnstile_token: '' }, { token });
  assert.equal(own.status, 200);
  const row = await env.DB.prepare('SELECT reset_token FROM users WHERE id = ?').bind(id).first();
  assert.ok(row.reset_token, 'reset token issued');
  const other = await call(forgotPassword, env, { email: 'someone@example.com', turnstile_token: '' }, { token });
  assert.equal(other.status, 400);
  const anon = await call(forgotPassword, env, { email: 'admin3@example.com', turnstile_token: '' });
  assert.equal(anon.status, 400);
});

// Round 3.
import { onRequestPost as deleteAccount } from '../functions/api/auth/delete-account.js';
import { onRequestGet as confirmEmailChange } from '../functions/api/auth/confirm-email-change.js';
import { onRequestPost as adminChangeEmail } from '../functions/api/admin/user/change-email.js';
import { onRequestPost as createUser } from '../functions/api/admin/create-user.js';
import { onRequestPost as addMeeting, onRequestPut as editMeeting } from '../functions/api/club/meetings.js';

test('password re-checks while signed in stop after 5 wrong answers, per user', async () => {
  for (const [handler, body] of [
    [changePassword, (p) => ({ current_password: p, new_password: 'battery-staple' })],
    [changeEmail, (p) => ({ new_email: 'new@example.com', password: p })],
    [deleteAccount, (p) => ({ password: p })],
  ]) {
    const env = makeEnv();
    const id = await addUser(env, 'pw@example.com', 'correct-horse');
    const token = await addSession(env, id);
    for (let i = 0; i < 5; i++) assert.equal((await call(handler, env, body('guess' + i), { token })).status, 401);
    const r = await call(handler, env, body('correct-horse'), { token });
    assert.equal(r.status, 429, handler.name);
    const still = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
    assert.ok(still, 'account must not be deleted while blocked');
  }
});

const sessionOk = async (env, t) => !!(await getSession(new Request('https://cubingclubs.net/', { headers: { Cookie: `session=${t}` } }), env.DB));

test('confirming an email change signs out the other sessions', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'old@example.com', 'correct-horse');
  const stolen = await addSession(env, id);
  const mine = await addSession(env, id);
  await env.DB.prepare("UPDATE users SET pending_email = 'new@example.com', email_change_token = 'abc', email_change_token_expires = datetime('now', '+1 hour') WHERE id = ?").bind(id).run();
  const request = new Request('https://cubingclubs.net/api/auth/confirm-email-change?token=abc', { headers: { Cookie: `session=${mine}` } });
  const res = await confirmEmailChange({ request, env });
  assert.equal(res.status, 200);
  assert.equal(await sessionOk(env, stolen), false, 'old session still valid');
  assert.equal(await sessionOk(env, mine), true);
});

test('an admin changing a user email signs that user out everywhere', async () => {
  const env = makeEnv();
  const admin = await addUser(env, 'boss@example.com', 'correct-horse', { admin: 1 });
  const adminToken = await addSession(env, admin);
  const user = await addUser(env, 'u@example.com', 'correct-horse');
  const userToken = await addSession(env, user);
  const r = await call(adminChangeEmail, env, { user_id: user, new_email: 'u2@example.com' }, { token: adminToken });
  assert.equal(r.status, 200);
  assert.equal(await sessionOk(env, userToken), false);
  assert.equal(await sessionOk(env, adminToken), true);
});

test('create-user ignores the old X-Admin-Secret header', async () => {
  const env = { ...makeEnv(), ADMIN_SECRET: 'letmein' };
  const request = new Request('https://cubingclubs.net/api/admin/create-user', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'letmein' },
    body: JSON.stringify({ email: 'evil@example.com', password: 'long-enough', is_admin: 1 }),
  });
  const res = await createUser({ request, env });
  assert.equal(res.status, 403);
  assert.equal(await env.DB.prepare("SELECT id FROM users WHERE email = 'evil@example.com'").first(), null);
});

test('club meetings enforce field lengths and an upcoming-meeting cap', async () => {
  const env = makeEnv();
  const token = await clubOwner(env);
  const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const long = await call(addMeeting, env, { date, notes: 'x'.repeat(1001) }, { token });
  assert.equal(long.status, 400);
  const ok = await call(addMeeting, env, { date, notes: 'Bring cubes' }, { token });
  assert.equal(ok.status, 200);
  const longEdit = await call(editMeeting, env, { id: ok.body.meeting.id, date, address: 'y'.repeat(201) }, { token });
  assert.equal(longEdit.status, 400);
  const club = await env.DB.prepare('SELECT club_id FROM meetings WHERE id = ?').bind(ok.body.meeting.id).first();
  for (let i = 0; i < 99; i++) await env.DB.prepare('INSERT INTO meetings (club_id, date) VALUES (?, ?)').bind(club.club_id, date).run();
  const over = await call(addMeeting, env, { date }, { token });
  assert.equal(over.status, 400);
});

// Round 2 (security judge): coordinates, email caps, CSP drift.
import { onRequest as clubPage } from '../functions/[slug].js';
import { onRequestPost as resendVerification } from '../functions/api/auth/resend-verification.js';

test('a script in lat or lng is dropped on save and never reaches the club page', async () => {
  const env = makeEnv();
  const uid = await addUser(env, 'geo@example.com', 'correct-horse');
  const token = await addSession(env, uid);
  const created = await call(autosave, env, { name: 'Geo Cube Club', description: 'x'.repeat(30), website: 'https://example.com' }, { token });
  assert.equal(created.status, 200);
  env.DB.raw.exec("UPDATE clubs SET approved=1, visible=1, submitted_at=datetime('now')");
  await call(autosave, env, { lat: '1"><script>alert(1)</script>', lng: '2' }, { token });
  const row = await env.DB.prepare('SELECT typeof(lat) t, lat FROM clubs WHERE user_id = ?').bind(uid).first();
  assert.equal(row.lat, null);
  // A bad value already in the database still renders safely.
  env.DB.raw.exec(`UPDATE clubs SET lat='1"><script>alert(1)</script>', lng='2'`);
  env.ASSETS = { fetch: async () => new Response(readFileSync(new URL('../public/club.html', import.meta.url), 'utf8')) };
  const slug = created.body.club.slug;
  const html = await (await clubPage({ request: new Request('https://cubingclubs.net/' + slug), env, params: { slug } })).text();
  assert.ok(!html.includes('<script>alert(1)'), 'raw script on the page');
  // Real coordinates still save as numbers.
  await call(autosave, env, { lat: '40.19', lng: '-44.5' }, { token });
  const ok = await env.DB.prepare('SELECT lat, lng FROM clubs WHERE user_id = ?').bind(uid).first();
  assert.deepEqual([ok.lat, ok.lng], [40.19, -44.5]);
});

test('resend-verification sends at most 5 emails per account per day', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'unv@example.com', 'correct-horse', { verified: 0 });
  const token = await addSession(env, id);
  const before = sent.length;
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    await env.DB.prepare("UPDATE users SET verification_token_expires = datetime('now', '+24 hours', '-3 minutes') WHERE id = ?").bind(id).run();
    statuses.push((await call(resendVerification, env, {}, { token })).status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  assert.equal(sent.length - before, 5);
});

test('password reset sends at most 5 emails per account per day, and an unverified own reset needs the captcha', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'rs@example.com', 'correct-horse');
  const token = await addSession(env, id);
  for (let i = 0; i < 6; i++) {
    await env.DB.prepare("UPDATE users SET reset_token = NULL, reset_token_expires = datetime('now', '+1 hour', '-6 minutes') WHERE id = ?").bind(id).run();
    // Own reset: told when the cap is reached rather than shown a false success.
    assert.equal((await call(forgotPassword, env, { email: 'rs@example.com', turnstile_token: '' }, { token })).status, i < 5 ? 200 : 429);
    const row = await env.DB.prepare('SELECT reset_token FROM users WHERE id = ?').bind(id).first();
    assert.equal(!!row.reset_token, i < 5, `send ${i + 1}`);
  }
  const uid = await addUser(env, 'notmine@example.com', 'correct-horse', { verified: 0 });
  const utoken = await addSession(env, uid);
  const r = await call(forgotPassword, env, { email: 'notmine@example.com', turnstile_token: '' }, { token: utoken });
  assert.equal(r.status, 400);
});

test('static and server-rendered pages send the same CSP', () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const staticCsp = headers.match(/Content-Security-Policy: (.*)/)[1].trim();
  const mw = readFileSync(new URL('../functions/_middleware.js', import.meta.url), 'utf8');
  const block = mw.match(/'content-security-policy':([\s\S]*?),\n/)[1];
  const ssrCsp = [...block.matchAll(/"([^"]*)"/g)].map(m => m[1]).join('');
  assert.equal(ssrCsp, staticCsp);
});

test('every endpoint that sends email has a daily cap or is listed with a reason', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const exempt = {
    'functions/api/admin/approve.js': 'admin only',
    'functions/api/admin/test-email.js': 'admin only',
    'functions/api/auth/register.js': 'one email per new account, behind the captcha',
  };
  const walk = (d) => readdirSync(d).flatMap(n => statSync(`${d}/${n}`).isDirectory() ? walk(`${d}/${n}`) : [`${d}/${n}`]);
  const root = new URL('..', import.meta.url).pathname;
  const senders = walk(`${root}functions/api`).filter(f => readFileSync(f, 'utf8').includes('sendEmail('));
  for (const f of senders) {
    const rel = f.slice(root.length);
    if (exempt[rel]) continue;
    assert.ok(readFileSync(f, 'utf8').includes('claimEmailSend('), `${rel} sends email without a daily cap`);
  }
});

// Skeptic round: IPv6 networks, parallel guesses, failed sends, honest own reset.
import { ipKey } from '../functions/_lib/rate-limit.js';
import { resend } from './harness.mjs';

test('an IPv6 address is limited as its /64 network', () => {
  assert.equal(ipKey('2001:db8:aa:bb:1:2:3:4'), ipKey('2001:0db8:00aa:00bb:ffff::9'));
  assert.notEqual(ipKey('2001:db8:aa:bb::1'), ipKey('2001:db8:aa:bc::1'));
  assert.equal(ipKey('::1'), '0:0:0:0::/64');
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
});

test('rotating addresses inside one IPv6 /64 still hits the per-IP limit', async () => {
  const env = makeEnv();
  const statuses = [];
  for (let i = 0; i < 52; i++) {
    const r = await call(login, env, { email: `v6-${i}@example.com`, password: 'x', turnstile_token: 'good' }, { ip: `2001:db8:1:2::${i.toString(16)}` });
    statuses.push(r.status);
  }
  assert.equal(statuses.filter(s => s === 401).length, 50);
  assert.equal(statuses.at(-1), 429);
});

test('parallel wrong guesses cannot race past the per-pair limit', async () => {
  const env = makeEnv();
  await addUser(env, 'race@example.com', 'correct-horse');
  const rs = await Promise.all(Array.from({ length: 20 }, () =>
    call(login, env, { email: 'race@example.com', password: 'wrong', turnstile_token: 'good' })));
  assert.ok(rs.filter(r => r.status === 401).length <= 10, 'more than 10 guesses were answered');
  // The right password from another address still works, and a success leaves no failure behind.
  const ok = await call(login, env, { email: 'race@example.com', password: 'correct-horse', turnstile_token: 'good' }, { ip: '198.51.100.9' });
  assert.equal(ok.status, 200);
  const left = await env.DB.prepare("SELECT COUNT(*) n FROM auth_attempts WHERE key LIKE '%198.51.100.9%'").first();
  assert.equal(left.n, 0);
});

test('a failed send does not use up the change-email daily cap', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'fail@example.com', 'correct-horse');
  const token = await addSession(env, id);
  resend.fail = true;
  try { await call(changeEmail, env, { new_email: 'x@example.com', password: 'correct-horse' }, { token }); } catch {}
  resend.fail = false;
  const n = await env.DB.prepare("SELECT COUNT(*) n FROM auth_attempts WHERE key = ?").bind(`email-change:${id}`).first();
  assert.equal(n.n, 0);
});

test('a signed-in user asking for their own reset too soon is told, not shown success', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'soon@example.com', 'correct-horse');
  const token = await addSession(env, id);
  assert.equal((await call(forgotPassword, env, { email: 'soon@example.com' }, { token })).status, 200);
  const again = await call(forgotPassword, env, { email: 'soon@example.com' }, { token });
  assert.equal(again.status, 429);
  // Anonymous requests stay silent.
  const anon = await call(forgotPassword, env, { email: 'soon@example.com', turnstile_token: 'good' });
  assert.equal(anon.status, 200);
});

test('the admin Log In button waits for the captcha', () => {
  const html = readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');
  assert.match(html, /data-callback="onAdminTurnstileReady"/);
  assert.match(html, /id="login-btn"[^>]*disabled/);
});

// Judge round 3: every limit must hold when requests arrive in parallel.
import { claimEmailSend, EMAILS_PER_DAY, PASSWORD_CHECK_MAX } from '../functions/_lib/rate-limit.js';
import { onRequestPost as resendVerify } from '../functions/api/auth/resend-verification.js';
import { onRequestPost as deleteAccountR3 } from '../functions/api/auth/delete-account.js';
import * as testEmail from '../functions/api/admin/test-email.js';

for (const [name, handler, body] of [
  ['change-password', changePassword, (pw) => ({ current_password: pw, new_password: 'another-long-pass' })],
  ['change-email', changeEmail, (pw) => ({ new_email: 'new@example.com', password: pw })],
  ['delete-account', deleteAccountR3, (pw) => ({ password: pw })],
]) {
  test(`parallel wrong passwords cannot race past the ${name} limit`, async () => {
    const env = makeEnv();
    const id = await addUser(env, `${name}@example.com`, 'correct-horse');
    const token = await addSession(env, id);
    const rs = await Promise.all(Array.from({ length: 20 }, () => call(handler, env, body('wrong'), { token })));
    assert.ok(rs.filter(r => r.status === 401).length <= PASSWORD_CHECK_MAX, 'more guesses were answered than the limit allows');
    const right = await call(handler, env, body('correct-horse'), { token });
    assert.equal(right.status, 429, 'the right password must still be refused while locked');
  });
}

test('a correct password re-check leaves no failure behind', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'clean@example.com', 'correct-horse');
  const token = await addSession(env, id);
  const r = await call(changePassword, env, { current_password: 'correct-horse', new_password: 'another-long-pass' }, { token });
  assert.equal(r.status, 200);
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM auth_attempts WHERE key = ?').bind(`pw:${id}`).first();
  assert.equal(n.n, 0);
});

test('parallel claims cannot pass the daily email cap', async () => {
  const env = makeEnv();
  const ok = await Promise.all(Array.from({ length: 20 }, () => claimEmailSend(env.DB, 'reset:99')));
  assert.equal(ok.filter(Boolean).length, EMAILS_PER_DAY);
});

for (const [name, handler, setup] of [
  ['resend-verification', resendVerify, { verified: 0 }, ],
  ['change-email', changeEmail, {}],
  ['own password reset', forgotPassword, {}],
]) {
  test(`parallel ${name} requests send one email`, async () => {
    const env = makeEnv();
    const email = `p-${name.replace(/\W/g, '')}@example.com`;
    const id = await addUser(env, email, 'correct-horse', setup);
    const token = await addSession(env, id);
    const req = name === 'change-email' ? { new_email: 'fresh@example.com', password: 'correct-horse' } : { email };
    const before = sent.length;
    await Promise.all(Array.from({ length: 10 }, () => call(handler, env, req, { token }).catch(() => null)));
    assert.equal(sent.length - before, 1);
  });
}

test('autosave rejects a taken or link-shaped slug on a published club', async () => {
  const env = makeEnv();
  await clubOwner(env);
  const taken = (await env.DB.prepare('SELECT slug FROM clubs').first()).slug;
  const token = await clubOwner(env);
  assert.equal((await call(autosave, env, { slug: taken }, { token })).status, 409);
  assert.equal((await call(autosave, env, { slug: 'https-evil-example-com' }, { token })).status, 400);
});

test('a draft never stores a slug another club holds', async () => {
  const env = makeEnv();
  await clubOwner(env);
  const taken = (await env.DB.prepare('SELECT slug FROM clubs').first()).slug;
  const token = await clubOwner(env, { approved: 0, submitted: false });
  const r = await call(autosave, env, { slug: taken, description: 'still saved' }, { token });
  assert.equal(r.status, 200);
  assert.ok(r.body.slug_warning);
  assert.notEqual(r.body.club.slug, taken);
  assert.equal(r.body.club.description, 'still saved');
});

test('parallel drafts racing for one slug leave one owner', async () => {
  const env = makeEnv();
  const tokens = await Promise.all(Array.from({ length: 6 }, () => clubOwner(env, { approved: 0, submitted: false })));
  await Promise.all(tokens.map(token => call(autosave, env, { slug: 'contested-club' }, { token }).catch(() => null)));
  const n = await env.DB.prepare("SELECT COUNT(*) n FROM clubs WHERE slug = 'contested-club'").first();
  assert.equal(n.n, 1);
});

test('the admin test email cannot be triggered by a GET', () => {
  assert.equal(testEmail.onRequestGet, undefined);
  assert.equal(typeof testEmail.onRequestPost, 'function');
});

test('a refused email claim does not refund an earlier send', async () => {
  const env = makeEnv();
  for (let i = 0; i < EMAILS_PER_DAY; i++) assert.ok(await claimEmailSend(env.DB, 'verify-resend:7'));
  assert.equal(await claimEmailSend(env.DB, 'verify-resend:7'), false);
  const n = await env.DB.prepare('SELECT COUNT(*) n FROM auth_attempts WHERE key = ?').bind('verify-resend:7').first();
  assert.equal(n.n, EMAILS_PER_DAY);
});

// Skeptic round 3: a failed send must leave the user free to try again.
for (const [name, handler, setup, req] of [
  ['resend-verification', resendVerify, { verified: 0 }, (e) => ({ email: e })],
  ['change-email', changeEmail, {}, () => ({ new_email: 'retry@example.com', password: 'correct-horse' })],
  ['own password reset', forgotPassword, {}, (e) => ({ email: e })],
]) {
  test(`a failed ${name} send can be retried at once`, async () => {
    const env = makeEnv();
    const email = `f-${name.replace(/\W/g, '')}@example.com`;
    const id = await addUser(env, email, 'correct-horse', setup);
    const token = await addSession(env, id);
    resend.fail = true;
    let first;
    try { first = await call(handler, env, req(email), { token }); } finally { resend.fail = false; }
    if (name !== 'own password reset') {
      assert.equal(first.status, 502);
      assert.ok(first.body?.error, 'the failure must come back as JSON with a message');
    }
    const before = sent.length;
    const again = await call(handler, env, req(email), { token });
    assert.equal(again.status, 200);
    assert.equal(sent.length - before, 1);
  });
}

test('captcha-gated login pages guard Enter and report a widget error', () => {
  for (const p of ['public/admin.html', 'public/dashboard.html']) {
    const html = read(p);
    assert.match(html, /data-error-callback="/, `${p} has no captcha error callback`);
    assert.match(html, /async function doLogin\(\) \{\n[^\n]*\n[^\n]*\n\s*if \(btn\.disabled\) return;/, `${p} lets Enter submit before the captcha`);
  }
});

// Security round 4: an invalid draft slug is never stored or submitted, and a
// slug race lost at the unique index is a 409, not a 500.
import { slugTaken } from '../functions/_lib/club-identity.js';
const SUBMIT = { name: 'Test Cube Club', description: 'A friendly weekly cubing meetup for all ages.', contact: 'club@example.com' };

test('a draft never stores a link-shaped slug', async () => {
  const env = makeEnv();
  const token = await clubOwner(env, { approved: 0, submitted: false });
  const r = await call(autosave, env, { slug: 'https-evil-example-x' }, { token });
  assert.equal(r.status, 200);
  assert.ok(r.body.slug_warning);
  assert.notEqual(r.body.club.slug, 'https-evil-example-x');
});

test('submit without a slug refuses an invalid stored slug', async () => {
  const env = makeEnv();
  const token = await clubOwner(env, { approved: 0, submitted: false });
  await env.DB.prepare("UPDATE clubs SET slug = 'https-evil-example-x'").run();
  const r = await call(submitClub, env, SUBMIT, { token });
  assert.equal(r.status, 400);
});

test('a unique index conflict maps to taken and other errors still throw', () => {
  assert.deepEqual(slugTaken(new Error('D1_ERROR: UNIQUE constraint failed: clubs.slug')), { slugTaken: true });
  assert.throws(() => slugTaken(new Error('no such table')), /no such table/);
});

test('parallel submits racing for one slug leave one owner and no 500', async () => {
  const env = makeEnv();
  const tokens = await Promise.all(Array.from({ length: 6 }, () => clubOwner(env, { approved: 0, submitted: false })));
  const res = await Promise.all(tokens.map(token => call(submitClub, env, { ...SUBMIT, slug: 'raced-club' }, { token })));
  assert.ok(res.every(r => r.status !== 500), res.map(r => r.status).join(','));
  const n = await env.DB.prepare("SELECT COUNT(*) n FROM clubs WHERE slug = 'raced-club'").first();
  assert.equal(n.n, 1);
});
