// Only the designated staging project uses database-issued, single-use tickets.
export const STAGING_URL = 'https://gucafmihsysrqftdeico.supabase.co';
export const STAGING_ORIGIN = 'https://grantbase-staging.pages.dev';

export async function consumeTicket(header: string | null, consume: (digest: string) => Promise<boolean>) {
  const match = /^Bearer ([0-9a-f]{64})$/.exec(header ?? '');
  if (!match) return false;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1]));
  return consume(Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join(''));
}

export function pagesHook(value?: string) {
  return value && /^https:\/\/api\.cloudflare\.com\/client\/v4\/pages\/webhooks\/deploy_hooks\/[a-zA-Z0-9_-]+$/.test(value)
    ? value : undefined;
}

// The database can return the default production origin. A staging email
// may only link to the matching internal listing and application routes.
export function stagingCycleLinks<T extends {page_url: string; go_url?: string}>(cycle: T): T {
  function internal(value: string, path: RegExp) {
    const url = new URL(value);
    if (![STAGING_ORIGIN, 'https://grantbase.ng'].includes(url.origin) ||
        url.username || url.password || url.search || url.hash || !path.test(url.pathname)) {
      throw new Error('unexpected email link');
    }
    return STAGING_ORIGIN + url.pathname;
  }
  return {
    ...cycle,
    page_url: internal(cycle.page_url, /^\/(?:discover|p\/[a-z0-9-]+(?:\/[a-f0-9-]{36})?)\/?$/),
    ...(cycle.go_url ? {go_url: internal(cycle.go_url, /^\/go\/[0-9a-f-]{36}$/i)} : {}),
  };
}

// A refused Pages redirect has no go_url. Check the listing in either case
// and continue to reject mismatched destinations in the isolated rehearsals.
export function stagingCheckLinks(ctx: { page_url: string; go_url?: string }, cycle: string): boolean {
  const prefix = STAGING_ORIGIN + '/p/';
  return ctx.page_url.startsWith(prefix) && /^[a-z0-9-]+(?:\/[a-f0-9-]{36})?\/?$/.test(ctx.page_url.slice(prefix.length)) &&
    (ctx.go_url === undefined || ctx.go_url === STAGING_ORIGIN + '/go/' + cycle);
}
