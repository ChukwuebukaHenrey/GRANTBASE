import type { APIRoute } from 'astro';
import { sitemap } from '../../../../packages/catalogue/src/search-index.ts';
import { bySlug } from '../lib/data';
import { PAGE_SIZE } from '../lib/directory';

export const GET: APIRoute = ({ site }) => {
  const docs = Array.from(bySlug().values(), row => row.doc);
  return new Response(sitemap(site!, docs, new Date().toISOString(), PAGE_SIZE), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
