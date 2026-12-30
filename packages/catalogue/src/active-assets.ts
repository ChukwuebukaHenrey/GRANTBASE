import { PAGE_SIZE, type DirectoryRow } from '../../../apps/site/src/lib/directory.ts';
import { isOpen } from './display.ts';
import { cyclePath } from './routes.ts';
import { publicSitemap } from './search-index.ts';
import { filterActiveHtml } from './active-html.ts';

type Pages = { request: Request; env: {ASSETS: {fetch(request: Request): Promise<Response>}} };

// ASSETS resolves files from this deployment, without re-entering Pages
// Functions. Even with a missed cron there is no stale browser cache to reuse.
export async function serveCatalogue({request,env}: Pages, now = new Date().toISOString()) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '').replace(/\.html$/, '').replace(/^\/index$/, '');
  const head = request.method === 'HEAD';
  const finish = (response: Response) => {
    const headers = new Headers(response.headers);
    for (const h of ['content-length','content-encoding','etag','last-modified']) headers.delete(h);
    headers.set('cache-control','private, no-store');
    return new Response(head ? null : response.body, {status:response.status, headers});
  };
  if (!head && request.method !== 'GET') return finish(new Response(null,{status:405}));
  const asset = (p:string) => env.ASSETS.fetch(new Request(url.origin+p));
  const directory = '/discover-catalogue.json';
  const metadata = '/catalogue-meta.json';
  try {
    const [index, page] = await Promise.all([asset(directory),path===directory ? null : asset(url.pathname)]);
    if (!index.ok) throw new Error('Missing public index');
    if (page && !page.ok) return finish(page);
    const rows: DirectoryRow[] = await index.json();
    const open = rows.filter(d => (d.deadline_on || d.deadline_at || d.rolling || d.open_when_checked)
      && isOpen({...d,status:'published'},now));
    if (!page) return finish(Response.json(open));
    if (path === metadata) {
      const report = await page.json() as {count:number; built_at:string; with_guides:number; steps:number; guideSizes: Record<string,number>};
      const sizes = rows.map(d => report.guideSizes[d.version_id]);
      if (report.count !== rows.length || report.with_guides !== rows.length ||
          sizes.some(n => !Number.isInteger(n) || n<2 || n>8) || sizes.reduce((a,n)=>a+n,0)!==report.steps)
        throw new Error('Report disagrees with release');
      const steps = open.reduce((sum,d) => sum + report.guideSizes[d.version_id],0);
      return finish(Response.json({built_at:report.built_at,count:open.length,with_guides:open.length,steps}));
    }
    if (path === '/sitemap.xml') return finish(new Response(publicSitemap(url,new Set(open.map(cyclePath)),PAGE_SIZE),{
      headers:{'Content-Type':'application/xml; charset=utf-8'},
    }));
    const match = /^\/discover(?:\/([1-9][0-9]*))?$/.exec(path);
    if (path && !match) return finish(new Response(null,{status:404}));
    const number = path === '' ? 0 : Number(match?.[1] ?? 1);
    // A placement may expire before any of the listings.
    let html = page;
    if (open.length === rows.length) {
      const text = await page.text();
      html = new Response(text, {headers:page.headers});
      if (!text.includes('data-ends=')) return finish(html);
    }
    return finish(await filterActiveHtml(html, now, open, number));
  } catch {
    return finish(new Response('We could not check which opportunities are open. Please try again.',{
      status:503, headers:{'Content-Type':'text/plain; charset=utf-8','Retry-After':'30'},
    }));
  }
}
