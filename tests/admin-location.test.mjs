// Admin shows which approved clubs have no map pin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const page = readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');

test('approved clubs without coordinates are flagged in the club list', () => {
  const start = page.indexOf('function missingLocation(');
  assert.notEqual(start, -1, 'missingLocation is missing');
  const ctx = vm.createContext({});
  vm.runInContext(page.slice(start, page.indexOf('\n}\n', start) + 2), ctx);
  assert.equal(ctx.missingLocation({ approved: 1, lat: null, lng: null }), true);
  assert.equal(ctx.missingLocation({ approved: 1, lat: 34.0, lng: null }), true);
  assert.equal(ctx.missingLocation({ approved: 1, lat: 34.0, lng: -81.0 }), false);
  assert.equal(ctx.missingLocation({ approved: 0, lat: null, lng: null }), false);
  const render = page.slice(page.indexOf('function renderAllClubs('));
  assert.match(render.slice(0, render.indexOf('\n}\n')), /missingLocation\(c\) \? `<div class="club-row-warn">Not on the map/);
});
