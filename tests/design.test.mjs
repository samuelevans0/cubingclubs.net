// Design rules from the judge rounds that a text scan can hold in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const pub = new URL('../public/', import.meta.url).pathname;
const pages = readdirSync(pub).filter((f) => f.endsWith('.html'));
const read = (f) => readFileSync(pub + f, 'utf8');

test('no light grey text below 4.5:1 and no violet badge palette', () => {
  const bad = pages.filter((f) => /#9CA3AF|#6D28D9|#EDE9FE/i.test(read(f)));
  assert.deepEqual(bad, []);
  assert.doesNotMatch(readFileSync(new URL('../functions/_lib/email.js', import.meta.url), 'utf8'), /#9CA3AF/i);
});

test('every styled page honors prefers-reduced-motion, and the map turns its animations off', () => {
  const bad = pages.filter((f) => read(f).includes('<style>') && !read(f).includes('prefers-reduced-motion: reduce'));
  assert.deepEqual(bad, []);
  const index = read('index.html');
  assert.match(index, /zoomAnimation: !reduceMotion/);
  assert.match(index, /fadeAnimation: !reduceMotion/);
});

test('no footer or copy uses an em dash entity', () => {
  assert.deepEqual(pages.filter((f) => /&mdash;|&#8212;/.test(read(f))), []);
});

test('the Sign up button keeps its own background on the signup page', () => {
  assert.doesNotMatch(read('signup.html'), /class="[^"]*\bactive\b[^"]*header-cta"|class="header-cta[^"]*\bactive\b/);
});

test('visible labels use sentence case', () => {
  const KEEP = /CubingClubs|Instagram|Facebook|TikTok|YouTube|Discord|WhatsApp|Google|Rubik/;
  const bad = [];
  for (const f of pages) {
    for (const m of read(f).matchAll(/>([A-Z][a-z]+(?: [A-Z][a-z][a-zA-Z]*)+)</g)) if (!KEEP.test(m[1])) bad.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});

test('the 404 page is plain: no eyebrow, no metaphor, one way back', () => {
  const page = read('404.html');
  assert.doesNotMatch(page, /Error 404|class="code"|trail/i);
  assert.equal((page.match(/class="btn[ "]/g) || []).length, 1);
  assert.match(page, /<h1>Page not found<\/h1>/);
});
