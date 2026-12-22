// Previews swap in Cloudflare's test Turnstile key; production pages pass through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/_middleware.js';

const page = '<div class="cf-turnstile" data-sitekey="0x4AAAAAADkqbfSQTQ0zY-QO"></div>';
const run = (env, type = 'text/html; charset=utf-8') => onRequest({
  request: new Request('https://abc.globalcubing.pages.dev/signup'),
  env,
  next: async () => new Response(page, { headers: { 'content-type': type, 'content-length': String(page.length) } }),
});

test('a preview serves the test site key', async () => {
  const res = await run({ TURNSTILE_SITEKEY: '1x00000000000000000000AA' });
  const html = await res.text();
  assert.match(html, /data-sitekey="1x00000000000000000000AA"/);
  assert.ok(res.headers.get('content-security-policy'));
});

test('production keeps the real site key and non-HTML is untouched', async () => {
  assert.match(await (await run({})).text(), /0x4AAAAAADkqbfSQTQ0zY-QO/);
  assert.match(await (await run({ TURNSTILE_SITEKEY: 'x' }, 'application/json')).text(), /0x4AAAAAADkqbfSQTQ0zY-QO/);
});

test('only the preview environment gets the test keys', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const preview = toml.slice(toml.indexOf('[env.preview.vars]'));
  assert.match(preview, /TURNSTILE_SITEKEY = "1x00000000000000000000AA"/);
  assert.match(preview, /TURNSTILE_SECRET = "1x0000000000000000000000000000000AA"/);
  assert.doesNotMatch(toml.slice(0, toml.indexOf('[env.preview')), /TURNSTILE|\[vars\]/);
});
