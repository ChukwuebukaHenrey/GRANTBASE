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
