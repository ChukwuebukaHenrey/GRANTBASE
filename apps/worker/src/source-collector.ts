import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { manualReviewOnly } from '../../../packages/platform/src/source-policy.ts';

export interface SourceCollectorEnv {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  SOURCE_COLLECTOR_EMAIL?: string;
  SOURCE_COLLECTOR_PASSWORD?: string;
  /** Exact, public feed URLs, one per line. Each also needs an admin's approval in Grantbase. */
  SOURCE_FEED_URLS?: string;
}

type Lead = { external_id: string | null; url: string; title: string };
type Result = 'ok' | 'unreachable' | 'invalid_feed' | 'truncated' | 'denied';
type Batch = { result: Result; leads: Lead[] };
type Claim = { source_id: string; url: string; lease_id: string };
type Element = Record<string, unknown>;

const MAX_BYTES = 256 * 1024;
const MAX_ITEMS = 100;
const MAX_FEEDS = 5;
const MAX_CONFIGURED_FEEDS = 50;
const xml = new XMLParser({
  ignoreAttributes: name => name !== 'href' && name !== 'rel' && name !== 'xml:base',
  // Strip element prefixes only. An unqualified "base" is not XML Base.
  transformTagName: name => name.slice(name.indexOf(':') + 1),
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  maxNestedTags: 24,
});

function element(value: unknown): Element | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Element : undefined;
}

function list(value: unknown): unknown[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function text(value: unknown): string {
  const data = typeof value === 'string' ? value : element(value)?.['#text'];
  return typeof data === 'string' ? data.trim() : '';
}

/** Reject ambiguous targets and local/IP hosts. The runner only fetches operator-configured URLs. */
function publicHttps(raw: string, base?: string): string | null {
  if (!raw || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
  try {
    const u = new URL(raw, base);
    const labels = u.hostname.split('.');
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hostname.length > 253 ||
        labels.length < 2 || !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        !/^[a-z]/.test(labels.at(-1)!) ||
        ['local', 'localhost', 'internal', 'home', 'lan'].includes(labels.at(-1)!)) return null;
    u.hash = '';
    return u.href.length <= 2000 ? u.href : null;
  } catch {
    return null;
  }
}

function atomBase(node: Element | undefined, inherited: string | undefined): string | undefined {
  const base = node?.['@_xml:base'];
  if (base === undefined || base === '') return inherited;
  // An invalid base leaves only absolute URLs resolvable until a valid absolute base is set.
  return typeof base === 'string' ? publicHttps(base, inherited) ?? undefined : undefined;
}

export function parseSourceFeed(body: string, feedUrl: string): Batch {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(body) || XMLValidator.validate(body) !== true) {
    return { result: 'invalid_feed', leads: [] };
  }
  try {
    const document = element(xml.parse(body));
    const rss = element(element(document?.rss)?.channel);
    const atom = element(document?.feed);
    if (!rss && !atom) return { result: 'invalid_feed', leads: [] };

    const entries = list(rss ? rss.item : atom?.entry);
    const feedBase = atomBase(atom, feedUrl);
    const leads: Lead[] = [];
    for (const value of entries.slice(0, MAX_ITEMS)) {
      const entry = element(value);
      const title = text(entry?.title).replace(/\s+/g, ' ').slice(0, 200).trim();
      const alternate = list(entry?.link).map(element).find(link => {
        const rel = text(link?.['@_rel']);
        return (!rel || rel === 'alternate') && !!text(link?.['@_href']);
      });
      const target = rss ? text(entry?.link) : text(alternate?.['@_href']);
      const base = rss ? feedUrl : atomBase(alternate, atomBase(entry, feedBase));
      const url = publicHttps(target, base);
      if (!url || !title) continue;
      const externalId = text(rss ? entry?.guid : entry?.id);
      leads.push({ external_id: externalId.length <= 512 ? externalId || null : null, url, title });
    }
    return { result: entries.length > MAX_ITEMS ? 'truncated' : 'ok', leads };
  } catch {
    return { result: 'invalid_feed', leads: [] };
  }
}

async function fetchFeed(url: string, fetcher: typeof fetch): Promise<Batch> {
  try {
    const response = await fetcher(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml',
        'User-Agent': 'GrantbaseFeedCollector/1.0 (+https://grantbase-staging.pages.dev/about/verification)',
      },
    });
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      return { result: 'denied', leads: [] };
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return { result: 'unreachable', leads: [] };
    }
    if (Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body.cancel();
      return { result: 'invalid_feed', leads: [] };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let xmlText = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return parseSourceFeed(xmlText + decoder.decode(), url);
        size += value.byteLength;
        if (size > MAX_BYTES) return { result: 'invalid_feed', leads: [] };
        xmlText += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
  } catch {
    return { result: 'unreachable', leads: [] };
  }
}

export async function runSourceCollector(env: SourceCollectorEnv, fetcher: typeof fetch = fetch): Promise<void> {
  const urls = [...new Set((env.SOURCE_FEED_URLS ?? '').split('\n').map(value => value.trim())
    .filter(url => url && !manualReviewOnly(url)))];
  if (!urls.length) return;
  if (urls.length > MAX_CONFIGURED_FEEDS || urls.some(url => publicHttps(url) !== url)) {
    throw new Error('Source collector requires canonical public HTTPS feed URLs');
  }
  if (!env.SUPABASE_ANON_KEY || !env.SOURCE_COLLECTOR_EMAIL || !env.SOURCE_COLLECTOR_PASSWORD) {
    throw new Error('Source collector credentials are incomplete');
  }

  const root = env.SUPABASE_URL.replace(/\/$/, '');
  const post = async <T>(path: string, body: object, token?: string): Promise<T> => {
    try {
      const response = await fetcher(root + path, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          apikey: env.SUPABASE_ANON_KEY!,
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Request refused');
      }
      return await response.json() as T;
    } catch {
      throw new Error(path.startsWith('/auth/') ? 'Source collector sign-in failed' : 'Source collector database request failed');
    }
  };
  const { access_token: token } = await post<{ access_token?: string }>('/auth/v1/token?grant_type=password', {
    email: env.SOURCE_COLLECTOR_EMAIL,
    password: env.SOURCE_COLLECTOR_PASSWORD,
  });
  if (!token) throw new Error('Source collector sign-in returned no access token');

  for (let i = 0; i < MAX_FEEDS; i++) {
    const [claim] = await post<Claim[]>('/rest/v1/rpc/claim_source_feed', { p_allowed: urls }, token);
    if (!claim) return;
    if (!urls.includes(claim.url)) throw new Error('Source collector received an unconfigured feed');
    const batch = await fetchFeed(claim.url, fetcher);
    await post<number>('/rest/v1/rpc/finish_source_feed', {
      p_source: claim.source_id,
      p_lease: claim.lease_id,
      p_result: batch.result,
      p_leads: batch.leads,
    }, token);
  }
}
