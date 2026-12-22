// Offline notice from the service worker, and click targets a keyboard can reach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../public/', import.meta.url).pathname;

function loadWorker({ online }) {
  const handlers = {};
  const store = new Map();
  const cache = {
    add: async (u) => { store.set(u, `cached ${u}`); },
    put: async () => {},
  };
  const self = {
    location: { origin: 'https://cubingclubs.net' },
    addEventListener: (t, fn) => { handlers[t] = fn; },
    skipWaiting: () => {}, clients: { claim: () => {} },
  };
  const ctx = vm.createContext({
    self, URL,
    caches: { open: async () => cache, keys: async () => [], match: async (u) => store.get(u) },
    fetch: async () => { if (!online) throw new TypeError('offline'); return 'network page'; },
  });
  vm.runInContext(readFileSync(root + 'sw.js', 'utf8'), ctx);
  return { handlers };
}

async function install(handlers) {
  let done;
  handlers.install({ waitUntil: (p) => { done = p; } });
  await done;
}

async function navigate(handlers, url) {
  let response;
  handlers.fetch({ request: { method: 'GET', mode: 'navigate', url }, respondWith: (p) => { response = p; } });
  return response === undefined ? undefined : await response;
}

test('offline navigations get the cached offline notice', async () => {
  const { handlers } = loadWorker({ online: false });
  await install(handlers);
  assert.equal(await navigate(handlers, 'https://cubingclubs.net/signup'), 'cached /offline');
});

test('online navigations still come from the network', async () => {
  const { handlers } = loadWorker({ online: true });
  await install(handlers);
  assert.equal(await navigate(handlers, 'https://cubingclubs.net/signup'), 'network page');
});

test('the offline notice page exists, is noindex and has a retry link', () => {
  const html = readFileSync(root + 'offline.html', 'utf8');
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /<a href="">Try again<\/a>/);
});

test('no page puts onclick on an element a keyboard cannot reach', () => {
  const bad = [];
  for (const f of readdirSync(root).filter((n) => n.endsWith('.html'))) {
    readFileSync(root + f, 'utf8').split('\n').forEach((line, n) => {
      for (const m of line.matchAll(/<(\w+)\b[^>]*\sonclick=/g)) {
        if (!/^(a|button|input|select|textarea|summary)$/i.test(m[1]) && !/tabindex="0"/.test(m[0])) bad.push(`${f}:${n + 1} <${m[1]}>`);
      }
    });
  }
  assert.deepEqual(bad, []);
});

import { onRequest as slugRoute } from '../functions/[slug].js';

test('the offline notice is served as a static page, not looked up as a club', async () => {
  const served = [];
  const env = { ASSETS: { fetch: async (r) => { served.push(new URL(r.url).pathname); return new Response('static'); } }, DB: null };
  const res = await slugRoute({ request: new Request('https://cubingclubs.net/offline'), env, params: { slug: 'offline' } });
  assert.equal(await res.text(), 'static');
  assert.deepEqual(served, ['/offline']);
});
