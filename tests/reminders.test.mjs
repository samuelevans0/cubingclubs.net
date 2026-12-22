// Reminder delivery: fail closed, record results, honest unsubscribe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, addUser, sent } from './harness.mjs';
import { sendEmail } from '../functions/_lib/email.js';
import { runReminders } from '../cubingclubs-reminders/worker.js';
import { onRequestGet as status } from '../functions/api/status.js';
import { onRequestPost as unsubscribe } from '../functions/api/unsubscribe.js';

test('sendEmail throws when RESEND_API_KEY is missing', async () => {
  await assert.rejects(sendEmail({ to: 'a@example.com', subject: 's', html: 'h' }, { EMAIL_FROM: 'x@example.com' }), /RESEND_API_KEY/);
});

async function staleUnverified(env, email) {
  const id = await addUser(env, email, 'correct-horse', { verified: 0 });
  await env.DB.prepare("UPDATE users SET created_at = datetime('now', '-2 days') WHERE id = ?").bind(id).run();
  return id;
}

test('a failed reminder send keeps the stage and is recorded on /api/status', async () => {
  const env = { ...makeEnv(), RESEND_API_KEY: '' };
  const id = await staleUnverified(env, 'late@example.com');
  const summary = await runReminders(env);
  assert.equal(summary.failed, 1);
  const row = await env.DB.prepare('SELECT reminder_stage FROM users WHERE id = ?').bind(id).first();
  assert.equal(row.reminder_stage, 0);
  const body = await (await status({ env })).json();
  assert.equal(body.reminder_last_result.failed, 1);
  assert.equal(body.reminder_delivered_ok, false);
});

test('a good run sends with one-click unsubscribe headers and reports ok', async () => {
  const env = makeEnv();
  await staleUnverified(env, 'ok@example.com');
  sent.length = 0;
  const summary = await runReminders(env);
  assert.equal(summary.sent, 1);
  const mail = sent.find((m) => m.to === 'ok@example.com');
  assert.match(mail.headers['List-Unsubscribe'], /^<https:\/\/cubingclubs\.net\/api\/unsubscribe\?token=[a-f0-9]{64}>$/);
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  const body = await (await status({ env })).json();
  assert.equal(body.reminder_delivered_ok, true);
  assert.equal(body.reminder_last_result.sent, 1);
});

test('/api/status counts approved clubs with no map location', async () => {
  const env = makeEnv();
  await env.DB.prepare("INSERT INTO clubs (name, slug, approved, lat, lng) VALUES ('A', 'a', 1, NULL, NULL), ('B', 'b', 1, 1, 2), ('C', 'c', 0, NULL, NULL)").run();
  const body = await (await status({ env })).json();
  assert.equal(body.approved_clubs_without_location, 1);
});

const post = (url, form) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });

test('unsubscribe tells the truth about an unknown link', async () => {
  const env = makeEnv();
  const html = await (await unsubscribe({ request: post('https://cubingclubs.net/api/unsubscribe', { token: 'f'.repeat(64) }), env })).text();
  assert.match(html, /didn't work/);
  assert.doesNotMatch(html, /You're unsubscribed/);
});

test('one-click unsubscribe from a mail app opts the account out', async () => {
  const env = makeEnv();
  const id = await addUser(env, 'u@example.com', 'correct-horse');
  const token = 'a'.repeat(64);
  await env.DB.prepare('UPDATE users SET unsubscribe_token = ? WHERE id = ?').bind(token, id).run();
  const html = await (await unsubscribe({ request: post(`https://cubingclubs.net/api/unsubscribe?token=${token}`, { 'List-Unsubscribe': 'One-Click' }), env })).text();
  assert.match(html, /You're unsubscribed/);
  const row = await env.DB.prepare('SELECT reminders_opted_out FROM users WHERE id = ?').bind(id).first();
  assert.equal(row.reminders_opted_out, 1);
});
