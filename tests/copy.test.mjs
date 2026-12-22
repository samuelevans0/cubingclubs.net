// Site copy that must stay true to the data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeEnv } from './harness.mjs';
import { onRequestGet as regionPage } from '../functions/clubs/[region].js';
import { onRequestGet as locationsPage } from '../functions/clubs/index.js';

const pub = new URL('../public/', import.meta.url).pathname;
const assets = { fetch: async (u) => new Response(readFileSync(pub + new URL(u).pathname.slice(1), 'utf8')) };

async function envWithClubs() {
  const env = { ...makeEnv(), ASSETS: assets };
  await env.DB.prepare(`INSERT INTO clubs (name, slug, city, state, country, approved, visible, meeting_place_name) VALUES
    ('Alpha Cubers', 'alpha', 'Columbia', 'South Carolina', 'United States', 1, 1, 'Main Library'),
    ('Beta Cubers', 'beta', 'Greenville', 'South Carolina', 'United States', 1, 1, ''),
    ('Gamma Cubers', 'gamma', 'Accra', 'Capital', 'Ghana', 1, 1, '')`).run();
  return env;
}

test('region pages only claim meeting places the clubs have listed', async () => {
  const env = await envWithClubs();
  const html = await (await regionPage({ request: new Request('https://cubingclubs.net/clubs/south-carolina'), params: { region: 'south-carolina' }, env })).text();
  assert.doesNotMatch(html, /Every listing has meeting times/);
  assert.doesNotMatch(html, /practise/);
  assert.match(html, /1 of them list where they meet/);
});

test('state chips on the locations page name their country', async () => {
  const env = await envWithClubs();
  const html = await (await locationsPage({ request: new Request('https://cubingclubs.net/clubs'), env })).text();
  assert.match(html, /<span>Capital, Ghana<\/span>/);
  assert.match(html, /<span>South Carolina, United States<\/span>/);
  assert.doesNotMatch(html, /shows all of them at once/);
});

test('the directory has no "click a club" hint', () => {
  assert.doesNotMatch(readFileSync(pub + 'index.html', 'utf8'), /Click a club to highlight/);
});
