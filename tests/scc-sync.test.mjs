// The Soda City sync must not wipe the club's meetings on a bad push.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv } from './harness.mjs';
import { onRequestPost } from '../functions/api/sync/scc.js';

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function setup() {
  const env = { ...makeEnv(), SCC_SYNC_SECRET: 's3cret' };
  await env.DB.prepare("INSERT INTO clubs (id, name, slug, approved, visible) VALUES (1, 'Soda City Cubing', 'soda-city-cubing', 1, 1)").run();
  for (const n of [3, 10, 17, 24]) {
    await env.DB.prepare("INSERT INTO meetings (club_id, meeting_type, date, time) VALUES (1, 'Club Meeting', ?, '18:00')").bind(day(n)).run();
  }
  return env;
}
const push = async (env, body) => {
  const res = await onRequestPost({ env, request: new Request('https://cubingclubs.net/api/sync/scc', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sync-Secret': 's3cret' }, body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
};
const count = async (env) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM meetings WHERE club_id = 1').first()).n;
const m = (n) => ({ date: day(n), start_time: '18:00' });

test('an empty list or a missing list changes nothing', async () => {
  const env = await setup();
  assert.equal((await push(env, { meetings: [] })).status, 409);
  assert.equal((await push(env, {})).status, 400);
  assert.equal(await count(env), 4);
});

test('a list that drops more than half the upcoming meetings is refused', async () => {
  const env = await setup();
  const r = await push(env, { meetings: [m(3)] });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /drops 3 of 4/);
  assert.equal(await count(env), 4);
});

test('malformed meetings are refused', async () => {
  const env = await setup();
  assert.equal((await push(env, { meetings: [m(3), m(10), { date: 'next tuesday' }, m(24)] })).status, 400);
  assert.equal(await count(env), 4);
});

test('normal changes and an explicit large cut still sync', async () => {
  const env = await setup();
  assert.equal((await push(env, { meetings: [m(3), m(10), m(24), m(31)] })).status, 200);
  assert.equal(await count(env), 4);
  assert.equal((await push(env, { meetings: [], allow_large_change: true })).status, 200);
  assert.equal(await count(env), 0);
});
