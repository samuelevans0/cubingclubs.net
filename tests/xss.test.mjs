// Stored-XSS guards for the pages' client-side rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { scan } from './html-scan.mjs';

const root = new URL('../public/', import.meta.url).pathname;
const pages = readdirSync(root).filter(f => f.endsWith('.html'));
const read = (f) => readFileSync(root + f, 'utf8');

// Interpolations reviewed and known not to carry user text unescaped.
const ALLOWED = {
  'admin.html': {
    i: 'array index', prefix: 'internal form prefix passed by page code',
    'fmtDate(c.created_at)': 'toLocaleDateString output', 'fmtDate(u.created_at)': 'toLocaleDateString output',
    'clubStatusPill(c)': 'constant markup',
  },
  'dashboard.html': { i: 'array index', prefix: 'internal form prefix passed by page code', "ok ? CHECK_ICON : '!'": 'constant icon' },
  'club.html': {
    day: 'Date.getDate number', relClass: 'constant class', 'rel.charAt(0).toUpperCase() + rel.slice(1)': 'relativeLabel constant text',
    "socials.join('')": 'array of escaped templates', gcalCid: 'encodeURIComponent output', logoHtml: 'escaped template',
    meetingsHtml: 'escaped meeting cards', 'regionLinksHtml(club)': 'escaped template', 'regionSlug(r)': 'a-z0-9 and dashes only',
    links: 'escaped templates',
  },
  'index.html': {
    'l.cls': 'constant class', 'l.svg': 'constant SVG', size: 'numeric argument',
    "SVGS.email.replace('viewBox','width=\"12\" height=\"12\" viewBox')": 'constant SVG',
    "SVGS.phone.replace('viewBox','width=\"12\" height=\"12\" viewBox')": 'constant SVG',
    "SVGS.pin.replace('width=\"11\" height=\"11\"','width=\"11\" height=\"11\" style=\"flex-shrink:0\"')": 'constant SVG',
    'contactRows.join("")': 'escaped templates', 'socials.join("")': 'escaped templates', logoHtml: 'escaped template',
    'schoolBadge(club)': 'escaped template', 'nextMeetingLine(club)': 'escaped template', 'active?34:26': 'number',
    'active?44:34': 'number', type: 'escaped or constant', label: 'constant or date text', time: 'fmt12 of numbers',
    inner: 'escaped template', 'logoEl(club)': 'escaped template', icons: 'socialIcons escaped template',
  },
};

test('every HTML interpolation in page scripts is escaped or reviewed', () => {
  const bad = [];
  for (const f of pages) {
    for (const r of scan(root + f)) {
      const allowed = ALLOWED[f] || {};
      if (allowed[r.expr]) continue;
      if (f === 'index.html' && r.expr.startsWith('links.map(l =>')) continue; // inner template scanned separately
      if (f === 'club.html' && r.expr.startsWith('meetings.length ? (() =>')) continue; // inner templates scanned separately
      bad.push(`${f}:${r.line}: ${r.expr.slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('no page puts JSON.stringify output into an inline event handler', () => {
  const bad = [];
  for (const f of pages) {
    read(f).split('\n').forEach((line, n) => {
      if (/\son\w+="[^"]*\$\{[^}]*JSON\.stringify/.test(line)) bad.push(`${f}:${n + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

function pageScript(file, names, extra = {}) {
  const src = read(file);
  const parts = names.map(name => {
    const m = src.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{(?:[^\\n]*\\}(?=\\n)|[\\s\\S]*?\\n\\})`));
    assert.ok(m, `${name} not found in ${file}`);
    return m[0];
  });
  const ctx = vm.createContext({ ...extra });
  vm.runInContext(parts.join('\n') + (extra.__tail || ''), ctx);
  return ctx;
}

const PAYLOAD = {
  id: 7, date: '2030-01-05', time: '18:00', end_time: '',
  meeting_type: '<img src=x onerror=alert(1)>',
  address: '&quot;);alert(document.cookie);//', city: '<svg onload=alert(2)>', state: '"><script>alert(3)</script>',
  notes: '<img src=x onerror=alert(4)>', location_name: '', country: '',
};

function assertInert(html) {
  assert.ok(!/<(img|svg|script)\b/i.test(html), 'raw tag from meeting data rendered');
  assert.ok(!html.includes('&quot;);alert'), 'entity payload reached markup unencoded');
  assert.ok(!/JSON|openAdminMeetingEdit\(|openMeetingModal\(/.test(html), 'meeting object inlined in a handler');
}

test('dashboard meeting rows render hostile meeting fields as text', () => {
  const ctx = pageScript('dashboard.html', ['esc2', 'fmt12', 'localDate', 'meetingDateLabel', 'renderMeetingRow'],
    { __tail: '\nvar _meetingsById = new Map();' });
  const html = ctx.renderMeetingRow(PAYLOAD, false);
  assertInert(html);
  assert.match(html, /data-meeting-edit="7"/);
  assert.equal(ctx._meetingsById.get('7'), PAYLOAD);
});

test('admin meeting list renders hostile meeting fields as text', async () => {
  const el = { innerHTML: '', onclick: null };
  const opened = [];
  const ctx = pageScript('admin.html', ['esc', 'fmt12', 'loadAdminMeetings'], {
    document: { getElementById: () => el },
    fetch: async () => ({ json: async () => ({ meetings: [PAYLOAD] }) }),
    openAdminMeetingEdit: (m) => opened.push(m),
    deleteAdminMeeting: () => {},
    __tail: '\nvar _meetingsClubId = 1;',
  });
  await ctx.loadAdminMeetings();
  assertInert(el.innerHTML);
  assert.match(el.innerHTML, /data-meeting-edit="7"/);
  el.onclick({ target: { closest: (sel) => sel === '[data-meeting-edit]' ? { dataset: { meetingEdit: '7' } } : null } });
  assert.equal(opened[0], PAYLOAD);
});
