import type { APIRoute } from 'astro';
import { sitemap } from '../../../../packages/catalogue/src/search-index.ts';
import { DOCS } from '../lib/data';
import { PAGE_SIZE } from '../lib/directory';

export const GET: APIRoute = ({ site }) => {
  return new Response(sitemap(site!, DOCS, new Date().toISOString(), PAGE_SIZE), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
