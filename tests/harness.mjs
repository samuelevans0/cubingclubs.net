// Test harness: a D1 stand-in over node:sqlite loaded with the live schema, a
// fetch stub for Turnstile and Resend, and helpers to call Pages handlers.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { hashPassword, generateToken } from '../functions/_lib/auth.js';

const root = new URL('..', import.meta.url).pathname;

export function makeDB() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(root + 'tests/schema.sql', 'utf8'));
  db.exec(readFileSync(root + 'migrations/add_auth_attempts.sql', 'utf8'));
  db.exec(readFileSync(root + 'migrations/unique_club_slug.sql', 'utf8'));
  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...a) { args = a; return stmt; },
      async first(col) { const r = db.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
      async all() { return { results: db.prepare(sql).all(...args).map(r => ({ ...r })) }; },
      async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } }; },
    };
    return stmt;
  };
  return { prepare, async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; }, raw: db };
}

// Turnstile accepts only the token "good"; Resend sends are recorded.
export const sent = [];
export const resend = { fail: false };
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('challenges.cloudflare.com/turnstile')) {
    const ok = /(^|&)response=good(&|$)/.test(String(opts.body));
    return new Response(JSON.stringify({ success: ok }));
  }
  if (u.includes('api.resend.com') && resend.fail) return new Response('{"message":"down"}', { status: 500 });
  if (u.includes('api.resend.com')) { sent.push(JSON.parse(opts.body)); return new Response('{"id":"x"}'); }
  if (u.includes('nominatim')) return new Response('[]');
  throw new Error('unexpected fetch ' + u);
};

export function makeEnv() {
  return { DB: makeDB(), TURNSTILE_SECRET: 'test-secret', RESEND_API_KEY: 'test', EMAIL_FROM: 'test@example.com' };
}

export async function addUser(env, email, password, { admin = 0, verified = 1 } = {}) {
  const hash = await hashPassword(password);
  const r = await env.DB.prepare('INSERT INTO users (email, password_hash, is_admin, email_verified) VALUES (?, ?, ?, ?)')
    .bind(email, hash, admin, verified).run();
  return r.meta.last_row_id;
}

export async function addSession(env, userId) {
  const token = generateToken();
  await env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))")
    .bind(token, userId).run();
  return token;
}

export async function call(handler, env, body, { token, ip = '203.0.113.1' } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (token) headers.Cookie = `session=${token}`;
  const request = new Request('https://cubingclubs.net/api/test', { method: 'POST', headers, body: JSON.stringify(body) });
  const pending = [];
  const res = await handler({ request, env, waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  return { status: res.status, body: await res.json().catch(() => null) };
}
