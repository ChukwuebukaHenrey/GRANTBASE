// Each path gets a separate review. Never follow redirects, links or embedded resources.
// See docs/sources.md. The staging claim also withholds unapproved targets.
const approved = new Set([
  'https://phd.pages.ista.ac.at/phd-application-admission/',
  'https://phd.pages.ista.ac.at/scientific-internships/',
]);

type Target = {
  cycle_id: string; version_id: string; claimed_at: string;
  url: string | null; registration: boolean; excerpt: string | null;
};
type Observation = { outcome: string } | { text: string };
type Database = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{data: unknown; error: unknown}>;
};

function normalize(text: string) {
  return text.toLowerCase().replace(/&(?:[a-z]{2,12}|#\d{1,6}|#x[a-f\d]{1,6});/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// Text only, for comparison in memory. Ignore script data, styles and metadata.
function pageText(html: string) {
  const parts: string[] = [];
  let skip = '', start = 0;
  let hasDocumentEnd = false;
  for (const tag of html.matchAll(/<!--|-->|<[^<>]*>/g)) {
    if (!skip) parts.push(html.slice(start, tag.index));
    start = tag.index + tag[0].length;
    const name = /^<\s*(\/?[a-z]+)/i.exec(tag[0])?.[1].toLowerCase();
    if (skip) {
      if (tag[0] === skip || name === skip) skip = '';
    } else if (tag[0] === '<!--') skip = '-->';
    else if (name && ['script','style','head','template','noscript'].includes(name)) skip = '/' + name;
    else if (/^<\/(?:body|html)\s*>$/i.test(tag[0])) hasDocumentEnd = true;
  }
  if (!skip) parts.push(html.slice(start));
  return { text: normalize(parts.join(' ')), hasDocumentEnd };
}

async function inspect(url: string, fetcher: typeof fetch): Promise<Observation> {
  const limit = 512 * 1024;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetcher(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: 'text/html', 'User-Agent': 'GrantbaseLinkCheck/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    reader = response.body?.getReader();
    const status = response.status;
    if (status >= 300 && status < 400 || response.redirected) return { outcome: 'redirect' };
    if (status === 404 || status === 410) return { outcome: status === 404 ? 'missing' : 'gone' };
    if ([401,403,429].includes(status)) return { outcome: 'blocked' };
    if (!response.ok) return { outcome: 'unavailable' };
    if (status !== 200 || !reader || !/^text\/html\b/i.test(response.headers.get('Content-Type') ?? '')) {
      return { outcome: 'partial' };
    }
    const decoder = new TextDecoder();
    let html = '', bytes = 0;
    while (bytes < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value.subarray(0, limit - bytes), {stream:true});
      bytes += value.length;
    }
    if (bytes >= limit) return { outcome: 'partial' };
    html += decoder.decode();
    const { text, hasDocumentEnd } = pageText(html);
    if (!hasDocumentEnd || text.length < 240 ||
        /\b(?:verify you are human|access denied|just a moment|enable javascript|captcha)\b/.test(text)) {
      return { outcome: 'partial' };
    }
    return { text };
  } catch {
    return { outcome: 'unavailable' };
  } finally {
    reader?.cancel().catch(() => {});
  }
}

function compare(page: Observation, target: Target) {
  if ('outcome' in page) return page.outcome;
  const quote = normalize(target.excerpt ?? '');
  const strong = quote.length >= 14 && quote.split(' ').length >= 3 &&
    (target.registration || /\d/.test(quote));
  if (!strong) return 'reachable_only';
  const closed = /\b(?:applications?|registration|entries) (?:(?:are|is|have|has) )?(?:now |currently )?closed\b/.test(page.text);
  if ((' ' + page.text + ' ').includes(' ' + quote + ' ')) return closed ? 'partial' : 'matched';
  // Only flag a possible change on a substantive page with relevant wording.
  const context = target.registration
    ? /\b(?:register|registration|enrol|enroll|applications?|sign up|join|closed)\b/
    : /\b(?:deadline|closing date|closes?|due by|until|closed|applications?)\b/;
  const relevant = context.test(page.text) && (target.registration || /\b(?:20\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(page.text));
  return closed || relevant ? 'changed' : 'partial';
}

export async function checkLinks(db: Database, fetcher = fetch) {
  const {data, error} = await db.rpc('claim_link_checks');
  if (error || !Array.isArray(data)) throw new Error('Link checks unavailable');
  const targets = data as Target[];
  const urls = [...new Set(targets.map(t => t.url).filter((url): url is string => !!url && approved.has(url)))];
  const pages = new Map<string, Observation>();
  for (let i = 0; i < urls.length; i += 5) {
    await Promise.all(urls.slice(i, i + 5).map(async url => pages.set(url, await inspect(url, fetcher))));
  }
  const results = targets.map(t => {
    const {cycle_id,version_id,claimed_at} = t;
    const page = t.url && pages.get(t.url);
    return { cycle_id,version_id,claimed_at, outcome: page ? compare(page,t) : 'skipped' };
  });
  let recorded = 0;
  if (results.length) {
    const saved = await db.rpc('record_link_checks', {p_results: results});
    if (saved.error || typeof saved.data !== 'number') throw new Error('Link check results unavailable');
    recorded = saved.data;
  }
  return { claimed: targets.length, requests: pages.size, recorded,
    skipped: results.filter(r => r.outcome === 'skipped').length, stale: targets.length - recorded };
}
