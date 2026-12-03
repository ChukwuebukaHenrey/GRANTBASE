// Browser client: anon key only. Every table it touches is protected by RLS (db/migrations/0002_security.sql).
// Service functions are NOT callable from here (they are granted to service_role only): forms go through the Worker.
import { createClient } from '@supabase/supabase-js';
// The callback handles token verification after the user taps Sign me in.
const isAuthCallback = typeof window !== 'undefined' && /^\/auth\/callback\/?$/.test(window.location.pathname);

export const supabase = createClient(import.meta.env.PUBLIC_SUPABASE_URL, import.meta.env.PUBLIC_SUPABASE_ANON_KEY, {
  auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: !isAuthCallback },
});
