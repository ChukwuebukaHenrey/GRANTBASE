import { isOpen } from './display.ts';
import type { PublicDoc } from './index.ts';

// Let crawlers read noindex on test sites. Blocking the whole host in robots.txt
// would stop a crawler from seeing that directive on previously indexed URLs.
export function isPreview(site: URL): boolean {
  return site.protocol !== 'https:' || site.hostname.endsWith('.pages.dev') ||
    ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
}

export function robots(site: URL): string {
  const lines = ['User-agent: *', 'Disallow: /go/', 'Disallow: /api/', 'Disallow: /cal/',
    'Disallow: /u/', 'Disallow: /confirm', 'Disallow: /webhooks/'];
  if (!isPreview(site)) lines.push('', 'Sitemap: ' + site.origin + '/sitemap.xml');
  return lines.join('\n') + '\n';
}

// Use the same selected cycle per slug as the detail route. Neither search
// parameters, private workspaces nor off-site application links belong here.
export function sitemap(site: URL, docs: Iterable<PublicDoc>, now: string, pageSize: number): string {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new RangeError('Invalid page size');
  const listings = new Set<string>();
  for (const doc of docs) {
    if (!isOpen(doc, now)) continue;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(doc.programme_slug)) throw new Error('Invalid programme slug');
    listings.add('/p/' + doc.programme_slug);
  }
  const paths = ['/', '/discover', '/about/verification', '/submit', '/advertise',
    '/about/advertising-policy', '/privacy', '/terms', '/subscribe'];
  for (let page = 2; page <= Math.ceil(listings.size / pageSize); page++) paths.push('/discover/' + page);
  const entries = [...paths, ...Array.from(listings).sort()].map(path =>
    '  <url><loc>' + (site.origin + path).replaceAll('&', '&amp;') + '</loc></url>');
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries, '</urlset>', ''].join('\n');
}
