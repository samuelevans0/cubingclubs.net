// Rebuild the preview database (globalcubing-preview) from production's
// PUBLIC data: approved, visible clubs (with no owner), their meetings and the
// privacy policy. No users, sessions or tokens are copied.
//
// Preview deployments are bound to this database (wrangler.toml [env.preview])
// so nothing done on a preview URL can touch production data.
//
// Run: export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
//      node scripts/seed-preview-db.mjs
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const wrangler = (...args) => execFileSync('npx', ['-y', 'wrangler@4', 'd1', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });
const query = (sql) => JSON.parse(wrangler('execute', 'globalcubing', '--remote', '--json', '--command', sql))[0].results;

const lit = (v) => v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v)
  : `'${String(v).replace(/'/g, "''")}'`;
const inserts = (table, rows) => rows.map(r =>
  `INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.values(r).map(lit).join(', ')});`);

// photo_url is dropped: a photo is a data URI of up to 900KB and D1 refuses a
// SQL statement over 100KB. Logos (up to 60KB) fit and are kept.
const clubs = query('SELECT * FROM clubs WHERE approved = 1 AND visible = 1')
  .map(c => ({ ...c, user_id: null, photo_url: '' }));
const ids = clubs.map(c => c.id).join(',') || '0';
const meetings = query(`SELECT * FROM meetings WHERE club_id IN (${ids})`);
const settings = query("SELECT * FROM site_settings WHERE key IN ('privacy_policy', 'reminder_last_run')");

const sql = [
  'DELETE FROM meetings;', 'DELETE FROM clubs;', 'DELETE FROM site_settings;',
  ...inserts('clubs', clubs), ...inserts('meetings', meetings), ...inserts('site_settings', settings),
].join('\n');

const dir = mkdtempSync(join(tmpdir(), 'cc-seed-'));
try {
  const file = join(dir, 'seed.sql');
  writeFileSync(file, sql);
  wrangler('execute', 'globalcubing-preview', '--remote', '--file', join(root, 'tests/schema.sql'));
  wrangler('execute', 'globalcubing-preview', '--remote', '--file', join(root, 'migrations/add_auth_attempts.sql'));
  wrangler('execute', 'globalcubing-preview', '--remote', '--file', file);
  console.log(`preview seeded: ${clubs.length} clubs, ${meetings.length} meetings, ${settings.length} settings`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
