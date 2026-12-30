import { publicLink } from './access.ts';
import { restrictedPortal } from './extract.ts';
import { searchWeb } from './providers.ts';
import type { Rpc } from './telegram.ts';

type Lease = { p_chat_hash: string; p_id: string; p_lease: string };

export function noticeLink(value: unknown, hosts?: string[]): value is string {
  if (typeof value !== 'string' || !publicLink(value) || restrictedPortal(value)) return false;
  const url = new URL(value);
  if (hosts && !hosts.includes(url.hostname)) return false;
  if (/^(?:apply|application|login|portal|signin|sso)\./i.test(url.hostname) ||
      /(?:^|[-_/])(?:portal|log[-_]?in|sign[-_]?in|sign[-_]?up|sso|apply[-_](?:now|online)|application[-_]form)(?:[./_-]|$)/i.test(url.pathname) ||
      /\/(?:apply|register|dashboard)(?:\.[a-z]+)?\/?$/i.test(url.pathname)) return false;
  const extension = /\.([a-z0-9]+)\/?$/i.exec(url.pathname)?.[1];
  // An extensionless URL can be a candidate. The normal source review checks its MIME type.
  return !extension || /^(?:html?|xhtml|shtml|aspx?|php|cfm|jsp)$/i.test(extension);
}

// The caller supplies a server-controlled public query and an exact publisher allowlist.
// Search output is only an untrusted URL lead for the normal owner review flow.
export async function discoverOfficial(
  query: string, hosts: string[], env: (name: string) => string, fetcher: typeof fetch, rpc: Rpc, lease: Lease,
): Promise<string[]> {
  if (env('INTAKE_SEARCH_ENABLED') !== 'true' || query.length > 180 ||
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &,'’()-]*$/u.test(query) ||
      !hosts.length || hosts.length > 6 ||
      hosts.some(host => !noticeLink('https://' + host + '/notices', [host]))) return [];

  for (const provider of ['tavily', 'firecrawl'] as const) {
    const rows = await searchWeb(provider, query, hosts, env, fetcher, async (p_provider, p_units) =>
      await rpc('reserve_intake_discovery', { ...lease, p_provider, p_units }) === true);
    const links = new Set<string>();
    for (const row of rows ?? []) {
      if (!row || typeof row !== 'object' || !('url' in row)) continue;
      if (noticeLink(row.url, hosts)) links.add(row.url);
    }
    if (links.size) return [...links];
  }
  return [];
}
