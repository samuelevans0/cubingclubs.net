// functions/sitemap.xml.js
// GET /sitemap.xml — every indexable URL: the directory, the location pages
// and one entry per approved club.

import { fetchClubs, buildRegions, sortedRegions } from './_lib/regions.js';

export async function onRequestGet({ env }) {
  const clubs = await fetchClubs(env);

  const base = 'https://cubingclubs.net';
  const today = new Date().toISOString().split('T')[0];

  const staticUrls = [
    { loc: `${base}/`,               priority: '1.0', changefreq: 'daily' },
    { loc: `${base}/clubs`,          priority: '0.8', changefreq: 'weekly' },
    { loc: `${base}/signup`,         priority: '0.7', changefreq: 'monthly' },
    { loc: `${base}/privacy-policy`, priority: '0.2', changefreq: 'yearly' },
  ];

  // Regions come from the same helper the pages use, so the sitemap can never
  // advertise a /clubs/<region> URL that 404s.
  const regionUrls = sortedRegions(buildRegions(clubs)).map(r => ({
    loc: `${base}/clubs/${r.slug}`,
    priority: '0.7',
    changefreq: 'weekly',
  }));

  const clubUrls = clubs.map(c => ({
    loc: `${base}/${c.slug}`,
    priority: '0.8',
    changefreq: 'weekly',
  }));

  const allUrls = [...staticUrls, ...regionUrls, ...clubUrls];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allUrls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=UTF-8',
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=300',
    },
  });
}
