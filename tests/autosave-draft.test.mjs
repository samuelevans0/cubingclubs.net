// Dashboard autosave: unsaved text survives a dropped connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const page = readFileSync(new URL('../public/dashboard.html', import.meta.url), 'utf8');
const fn = (name) => {
  let start = page.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} is missing`);
  if (page.slice(start - 6, start) === 'async ') start -= 6;
  return page.slice(start, page.indexOf('\n}\n', start) + 2);
};

function setup({ online = false, store = {}, club = { id: 1, updated_at: '2026-12-01 10:00:00' } } = {}) {
  const fields = { 'f-name': { value: 'Alpha Cubers' }, 'f-description': { value: 'We meet weekly at the library.' } };
  const ctx = {
    fields, store, timers: [], calls: 0, online,
    TEXT_FIELDS: ['name', 'description'],
    _currentUser: { id: 7 }, _currentClub: club,
    _isDraft: true, _dirty: true, _autosaveTimer: null, _autosaveInFlight: false, _autosavePending: false,
    _autosaveFails: 0, _autosaveRejected: '', _sentLogo: undefined, _sentPhoto: undefined,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    document: { getElementById: (id) => fields[id] || null },
    setAutosaveStatus() {}, renderSubmitBlock() {}, clearTimeout() {},
    setTimeout(f) { ctx.timers.push(f); },
    collectBody: () => ({ name: fields['f-name'].value, description: fields['f-description'].value }),
  };
  ctx.fetch = async () => {
    ctx.calls++;
    if (!ctx.online) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ club: { ...club, updated_at: '2026-12-02 09:00:00' } }), { status: 200 });
  };
  ctx.scheduleAutosave = () => { ctx._dirty = true; ctx.scheduled = true; };
  vm.createContext(ctx);
  for (const name of ['draftKey', 'keepDraft', 'dropDraft', 'restoreDraft', 'autosave']) vm.runInContext(fn(name), ctx);
  return ctx;
}

test('a failed save keeps the text on the device and a successful save clears it', async () => {
  const ctx = setup();
  await vm.runInContext('autosave()', ctx);
  const draft = JSON.parse(ctx.store['cc-draft-7']);
  assert.equal(draft.body.description, 'We meet weekly at the library.');
  assert.equal(draft.base, '2026-12-01 10:00:00');
  ctx.online = true;
  await vm.runInContext('autosave()', ctx);
  assert.equal(ctx.store['cc-draft-7'], undefined);
  assert.equal(vm.runInContext('_dirty', ctx), false);
});

test('coming back online retries a save that had given up', () => {
  const wire = fn('wireAutosave');
  assert.match(wire, /addEventListener\("online"/);
  const handler = wire.slice(wire.indexOf('addEventListener("online"'), wire.indexOf('});', wire.indexOf('addEventListener("online"')));
  assert.match(handler, /_autosaveFails = 0;\s*autosave\(\)/);
});

test('a kept draft is restored only if the club has not been saved since', () => {
  const store = { 'cc-draft-7': JSON.stringify({ base: '2026-12-01 10:00:00', body: { name: 'Alpha Cubers', description: 'Typed offline and never saved.' } }) };
  const ctx = setup({ store });
  assert.equal(vm.runInContext('restoreDraft()', ctx), true);
  assert.equal(ctx.fields['f-description'].value, 'Typed offline and never saved.');

  const stale = { 'cc-draft-7': JSON.stringify({ base: '2026-11-01 10:00:00', body: { description: 'Old text' } }) };
  const ctx2 = setup({ store: stale });
  assert.equal(vm.runInContext('restoreDraft()', ctx2), false);
  assert.equal(ctx2.fields['f-description'].value, 'We meet weekly at the library.');
  assert.equal(stale['cc-draft-7'], undefined);
});
