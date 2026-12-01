// Static output only: every public page is pre-rendered from the approved catalogue (docs/01-runtime.md).
// Dynamic behaviour (/go, forms, unsubscribe, calendar) lives in the Worker on the same origin.
import { defineConfig } from 'astro/config';
export default defineConfig({
  site: process.env.SITE_ORIGIN ?? 'https://grantbase.ng',
  output: 'static',
  trailingSlash: 'never',
  build: { format: 'file' },
  // assetsInlineLimit 0: never inline scripts, so the CSP can stay script-src 'self' (docs/09-operations.md)
  vite: { build: { assetsInlineLimit: 0 }, define: {
    'import.meta.env.PUBLIC_SUPABASE_URL': JSON.stringify(process.env.PUBLIC_SUPABASE_URL ?? ''),
    'import.meta.env.PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(process.env.PUBLIC_SUPABASE_ANON_KEY ?? ''),
    'import.meta.env.PUBLIC_TURNSTILE_SITE_KEY': JSON.stringify(process.env.PUBLIC_TURNSTILE_SITE_KEY ?? ''),
  } },
});
