// The directory's failure and empty states, run against the page's own script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const fn = (name) => {
  const start = page.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} is missing`);
  return page.slice(start, page.indexOf('\n}\n', start) + 2);
};

function el(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', attrs: {}, children: [], placedBefore: [], listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); },
    before(n) { this.placedBefore.push(n); doc.byId[n.id] = n; },
    addEventListener(t, f) { this.listeners[t] = f; },
    focus() { this.focused = true; },
    querySelector() { return this.button || (this.button = el()); },
    querySelectorAll() { return Array.from({ length: this.realCards || 0 }); },
  };
}
const doc = { byId: {}, getElementById(id) { return this.byId[id] || null; }, createElement: () => el() };

function run(code, extra = {}) {
  doc.byId = { 'club-list': el('club-list'), 'shown-count': el('shown-count'), 'search-input': el('search-input') };
  const ctx = vm.createContext({ document: doc, esc: (s) => String(s).replace(/</g, '&lt;'), searchTerm: 'zzz', renderList() { ctx.rendered = true; }, ...extra });
  vm.runInContext(code, ctx);
  return ctx;
}

test('a failed live load keeps the server-rendered clubs and adds one notice', () => {
  const ctx = run(fn('showLoadFailure'));
  const list = doc.byId['club-list'];
  list.realCards = 17;
  list.innerHTML = 'SSR cards';
  ctx.showLoadFailure();
  ctx.showLoadFailure();
  assert.equal(list.innerHTML, 'SSR cards');
  assert.equal(doc.byId['shown-count'].textContent, 17);
  assert.equal(list.placedBefore.length, 1);
  assert.match(list.placedBefore[0].textContent, /couldn't load/);
});

test('with only skeletons, a failed load says so', () => {
  const ctx = run(fn('showLoadFailure'));
  ctx.showLoadFailure();
  assert.match(doc.byId['club-list'].innerHTML, /Could not load clubs/);
});

test('a search with no results offers Clear search, which resets the list', () => {
  const ctx = run(fn('noMatches') + ';var box = noMatches("<b>zzz");');
  assert.match(ctx.box.innerHTML, /No clubs match "&lt;b>zzz"/);
  assert.match(ctx.box.innerHTML, /Clear search/);
  doc.byId['search-input'].value = 'zzz';
  ctx.box.button.listeners.click();
  assert.equal(doc.byId['search-input'].value, '');
  assert.equal(ctx.searchTerm, '');
  assert.ok(ctx.rendered);
  assert.match(fn('renderList'), /if \(!visible\.length && searchTerm\) list\.appendChild\(noMatches\(searchTerm\)\)/);
});
