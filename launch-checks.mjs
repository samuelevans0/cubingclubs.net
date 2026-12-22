// Project flows for `launch-check` (quality-gate skill). Read-only: no signups,
// no submissions, no writes. Facts come from docs/QUALITY.md.
export default async ({ page, context, url, view, fail, warn }) => {
  const u = new URL(url);
  const path = u.pathname.replace(/\/+$/, '') || '/';

  // The heartbeat the monitor alerts on must answer, on every deployment.
  const status = await context.request.get(u.origin + '/api/status').catch(() => null);
  if (!status) warn(`could not reach ${u.origin}/api/status`);
  else if (status.status() !== 200) fail(`/api/status answered HTTP ${status.status()}`);
  else {
    const j = await status.json().catch(() => null);
    if (!j || j.ok !== true) fail('/api/status did not answer {"ok":true}');
  }

  // Preview must be able to run the account flows, or every sign-in change is
  // first tried in production. Preview only: it has its own database and a
  // test captcha secret, so this one failed sign-in touches nothing real.
  if (path === '/' && view.name === 'desktop' && u.hostname.endsWith('.pages.dev')) {
    const r = await context.request.post(u.origin + '/api/auth/login', {
      data: { email: 'launch-check@example.com', password: 'not-a-real-password', turnstile_token: 'launch-check' },
    }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r) warn('could not reach the preview sign-in endpoint');
    else if (/human verification/i.test(j?.error || '')) fail('preview rejects every captcha, so account flows cannot be tested there');
  }

  if (path === '/') {
    // The directory: real club cards, not the skeleton placeholders. A stuck
    // skeleton was a shipped bug once (service worker blocked the map library).
    const cards = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.club-card')];
      return {
        total: all.length,
        skeleton: all.filter((c) => c.getAttribute('aria-hidden') === 'true').length,
        linked: all.filter((c) => c.querySelector('a[href^="/"]')).length,
      };
    });
    if (cards.total < 5) fail(`directory shows ${cards.total} club cards`);
    if (cards.skeleton === cards.total) fail('directory is still showing loading skeletons');
    if (cards.linked < 3) fail(`only ${cards.linked} club cards link to a club page`);

    // The map is CARTO tiles with a key; a bad key still returns HTTP 200 with
    // an "API KEY REQUIRED" watermark, so check that tiles actually rendered.
    let tiles = { count: 0, loaded: 0 };
    for (let i = 0; i < 10; i++) {
      tiles = await page.evaluate(() => {
        const t = [...document.querySelectorAll('img.leaflet-tile')];
        return { count: t.length, loaded: t.filter((i) => i.complete && i.naturalWidth > 0).length };
      });
      if (tiles.loaded > 0) break;
      await page.waitForTimeout(700);
    }
    if (tiles.count === 0) warn('map has no tiles (Leaflet may not have loaded)');
    else if (tiles.loaded === 0) fail('map tiles never loaded (CARTO key or network)');

    // A missing club must 404, not fall through to the homepage.
    const miss = await context.request.get(u.origin + '/no-such-club-' + Date.now(), { maxRedirects: 0 }).catch(() => null);
    if (!miss) warn('could not request a missing club to check the 404');
    else if (miss.status() !== 404) fail(`missing club returned HTTP ${miss.status()} instead of 404`);
  }

  if (path === '/clubs') {
    const regions = await page.evaluate(() => document.querySelectorAll('a[href^="/clubs/"]').length);
    if (regions < 5) fail(`region index links to ${regions} regions`);
  }

  if (path.startsWith('/clubs/')) {
    const cards = await page.evaluate(() => document.querySelectorAll('.club-card').length);
    if (cards < 1) fail(`region page shows ${cards} clubs`);
  }

  if (path === '/signup') {
    const form = await page.evaluate(() => ({
      email: !!document.querySelector('input[type="email"], input[name="email"]'),
      turnstile: !!document.querySelector('.cf-turnstile, #cf-turnstile, iframe[src*="challenges.cloudflare.com"]'),
    }));
    if (!form.email) fail('signup page has no email field');
    if (!form.turnstile) warn('signup page has no visible Turnstile widget');
  }

  // A club page is any single-segment path that is not a known static page.
  const staticPages = new Set(['/', '/clubs', '/signup', '/privacy-policy', '/admin', '/dashboard', '/verify-email', '/forgot-password', '/reset-password']);
  const isClubPage = !staticPages.has(path) && !path.startsWith('/clubs/') && path.split('/').length === 2;
  if (isClubPage) {
    const club = await page.evaluate(() => {
      const page = document.querySelector('#page');
      const h1 = document.querySelector('h1.profile-name');
      return {
        name: h1 ? h1.innerText.trim() : '',
        visible: page ? page.getBoundingClientRect().height > 100 : false,
        leakedTemplate: /\\$\\{/.test(document.body.innerText),
      };
    });
    if (!club.name) fail('club page shows no club name');
    if (club.visible === false) fail('club page content stays hidden');
    if (club.leakedTemplate) fail('club page shows an unrendered ${...} template');
  }
};
