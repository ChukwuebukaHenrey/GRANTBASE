// Pages can outlive a scheduled rebuild. Compare a static page to the
// currently public version before returning any listing body, even on HEAD.
import { readVersionMeta } from '../../packages/catalogue/src/verify.ts';

type Context = {
  request: Request;
  env: { PUBLIC_SUPABASE_URL: string; PUBLIC_SUPABASE_ANON_KEY: string };
  next(request: Request): Promise<Response>;
};

const db = 'https://gucafmihsysrqftdeico.supabase.co';
const noStore = { 'Cache-Control':'private, no-store', 'Content-Type':'text/html; charset=utf-8', 'X-Robots-Tag':'noindex' };

export async function onRequest({request,env,next}:Context, lookup:typeof fetch=fetch) {
  const unavailable = (status:number) => new Response(request.method==='HEAD' ? null :
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GrantBase</title>' +
    '<main><h1>' + (status===503 ? 'We could not verify this listing' : 'This listing is unavailable') +
    '</h1><p><a href="/discover">Find open opportunities</a></p></main></html>', {status,headers:noStore});
  if (!['GET','HEAD'].includes(request.method)) return unavailable(405);
  const match = /^\/p\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}))?(?:\.html|\/)?$/.exec(new URL(request.url).pathname);
  if (!match) return unavailable(404);
  if (env.PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!==db || !env.PUBLIC_SUPABASE_ANON_KEY) return unavailable(503);
  const url = new URL('/rest/v1/v_public_cycle',db);
  url.searchParams.set('select','version_id,snapshot_hash');
  url.searchParams.set('programme_slug','eq.'+match[1]);
  if (match[2]) url.searchParams.set('cycle_id','eq.'+match[2]);
  url.searchParams.set('order','version_id.desc');
  url.searchParams.set('limit','1');
  try {
    const [asset,current] = await Promise.all([
      next(new Request(request.url,{method:'GET'})),
      lookup(url,{headers:{apikey:env.PUBLIC_SUPABASE_ANON_KEY},redirect:'manual',signal:AbortSignal.timeout(5000)})
    ]);
    if (!current.ok) return unavailable(503);
    const rows: unknown = await current.json();
    if (!Array.isArray(rows)) return unavailable(503);
    if (!rows.length) return unavailable(410);
    if (asset.status>=300 && asset.status<400) return asset;
    if (asset.status!==200 || !asset.headers.get('content-type')?.includes('text/html')) return unavailable(503);
    const html = await asset.text();
    const meta = readVersionMeta(html);
    if (!meta.hash || !meta.version || rows.length!==1 || meta.version!==Number(rows[0].version_id) ||
        meta.hash!==rows[0].snapshot_hash) return unavailable(503);
    const headers=new Headers(asset.headers);
    for (const name of ['content-length','content-encoding','etag','last-modified']) headers.delete(name);
    headers.set('Cache-Control',noStore['Cache-Control']);
    return new Response(request.method==='HEAD'?null:html,{headers});
  } catch {
    return unavailable(503);
  }
}
