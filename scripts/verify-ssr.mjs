// Static guards for the two failures this project has actually shipped:
//   1. Server rendering silently stopping because an SSR marker or placeholder
//      was edited away (the page still 200s, just without content for crawlers).
//   2. CRLF line endings creeping in from an auto-commit with .gitattributes
//      missing or ignored.
// Run before every deploy: `node scripts/verify-ssr.mjs`.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const failures = [];
const read = (p) => readFileSync(join(root, p), 'utf8');
const must = (p, needle, why) => { if (!read(p).includes(needle)) failures.push(`${p}: missing ${JSON.stringify(needle)} (${why})`); };

must('public/index.html', '<!--SSR:CLUBS-->', 'the directory injects clubs between these markers');
must('public/index.html', '<!--SSR:REGIONS-->', 'the region strip injects between these markers');
must('public/clubs.html', '<!--SSR:REGION-->', 'each region page fills this block');
must('public/clubs.html', '<!--/SSR:REGION-->', 'closing marker for the region block');
must('public/club.html', '<div class="page" id="page" style="display:none;"></div>', 'the club page is filled here; the client takeover depends on this exact element');
must('functions/[slug].js', 'RENAMED_SLUGS', 'old club URLs 301 through this map');

// The rendered pages must carry the security headers that _headers cannot give
// them (that file only decorates static assets).
const middleware = read('functions/_middleware.js');
for (const header of ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'strict-transport-security']) {
  if (!middleware.includes(header)) failures.push(`functions/_middleware.js: security headers no longer add ${header}`);
}
const headers = read('public/_headers');
if (!headers.includes('Content-Security-Policy')) failures.push('public/_headers: CSP missing for static pages');
if (!middleware.includes('x-robots-tag')) failures.push('functions/_middleware.js: preview deployments are not marked noindex');

// JSON that ships to browsers must parse.
for (const file of ['public/manifest.json']) {
  try { JSON.parse(read(file)); } catch (e) { failures.push(`${file}: invalid JSON (${e.message})`); }
}

// Line endings: every tracked text file must be LF (the repo pins LF in .gitattributes).
const skip = new Set(['node_modules', '.git', '.wrangler', 'leaflet']);
const exts = /\.(js|mjs|css|html|json|md|sql|toml|txt|xml|jsonc|gitattributes|headers)$/;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { walk(p); continue; }
    if (!exts.test(name) && name !== '_headers') continue;
    if (st.size > 2_000_000) continue;
    const buf = readFileSync(p);
    if (buf.includes('\r\n')) failures.push(`${relative(root, p)}: CRLF line endings`);
  }
}
walk(join(root, 'public'));
walk(join(root, 'functions'));
walk(join(root, 'cubingclubs-reminders'));
walk(join(root, 'migrations'));

if (failures.length) {
  console.error('verify-ssr: FAIL');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('verify-ssr: OK (SSR markers, security headers, JSON, LF)');
