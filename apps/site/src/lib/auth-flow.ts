import type { User } from '@supabase/supabase-js';
import { lifetime, readySave, type SaveIntent } from './save-intent';
import { supabase } from './supabase';

export const consentVersion = '2026-12-v1';

export async function googleAvailable(): Promise<boolean> {
  try {
    const url = new URL('/auth/v1/settings', import.meta.env.PUBLIC_SUPABASE_URL);
    const response = await fetch(url, { headers: { apikey: import.meta.env.PUBLIC_SUPABASE_ANON_KEY } });
    if (!response.ok) return false;
    const settings: { external?: { google?: boolean } } = await response.json();
    return settings.external?.google === true;
  } catch {
    return false;
  }
}

export async function memberState(user: User): Promise<'ready' | 'pending' | 'unknown'> {
  // The database creates email members at signup. For Google, it waits for age confirmation.
  if (user.app_metadata.provider !== 'google') return 'ready';
  try {
    const { data, error } = await supabase.from('member').select('id').eq('id', user.id).maybeSingle();
    return error ? 'unknown' : data ? 'ready' : 'pending';
  } catch {
    return 'unknown';
  }
}

type Intent = { save: SaveIntent | null; optIn: boolean; expires: number; emailTag?: string };
const intentKey = 'gb.signin-choice';
const memberKey = 'gb.profile-owner';

// An email link may open a new tab. Bind the short-lived intent to the verified
// email without storing the email itself. Google PKCE stays in the original tab.
async function tag(email: string): Promise<string> {
  const bytes = new TextEncoder().encode(email.trim().toLowerCase());
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.');
}

export function clearPreferences() {
  for (const key of ['gb.profile', 'gb.discovery', memberKey]) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key === 'gb.directory' || key.startsWith('gb.return.')) sessionStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}

export function bindPreferences(userId: string) {
  try {
    const owner = localStorage.getItem(memberKey);
    if (owner && owner !== userId) clearPreferences();
    localStorage.setItem(memberKey, userId);
  } catch { /* storage unavailable */ }
}

export function cancelIntent() {
  try {
    localStorage.removeItem('gb.pending_reminders');
    localStorage.removeItem(intentKey);
    sessionStorage.removeItem(intentKey);
    sessionStorage.removeItem('gb.consent-error');
  } catch { /* storage unavailable */ }
  readySave(null, '');
}

export async function rememberIntent(save: SaveIntent | null, optIn: boolean, email?: string) {
  cancelIntent();
  if (!save && !optIn) return;
  try {
    const intent: Intent = { save, optIn, expires: Date.now() + lifetime };
    if (email) intent.emailTag = await tag(email);
    (email ? localStorage : sessionStorage).setItem(intentKey, JSON.stringify(intent));
  } catch { /* no automatic writes without verifiable intent */ }
}

export async function matchingIntent(user: User, method: 'google' | 'email', next: string): Promise<Intent | null> {
  try {
    const storage = method === 'email' ? localStorage : sessionStorage;
    const intent: Intent | null = JSON.parse(storage.getItem(intentKey) ?? 'null');
    if (!intent || !(intent.expires > Date.now())) {
      storage.removeItem(intentKey);
      return null;
    }
    if (method === 'email' && (!user.email || intent.emailTag !== await tag(user.email))) return null;
    if (intent.save) {
      const path = intent.save.path;
      const route = /^\/p\/[a-z0-9-]+(?:\/([0-9a-f-]{36}))?$/.exec(path);
      if (intent.save.expires <= Date.now() || !route || (route[1] && route[1] !== intent.save.cycle)) return null;
      // Existing Supabase templates use a fixed next=/saved on email links.
      if (path !== next && !(method === 'email' && next === '/saved')) return null;
    }
    return intent;
  } catch { return null; }
}

// Called only after OTP verification, an explicit Continue, or completed signup.
// Unchecked means no consent change. An existing preference is never overridden on login.
export async function finishIntent(user: User, method: 'google' | 'email', next: string) {
  const intent = await matchingIntent(user, method, next);
  cancelIntent();
  bindPreferences(user.id);
  readySave(intent?.save ?? null, user.id);
  if (intent?.optIn === true) {
    try {
      const { error } = await supabase.rpc('set_reminder_consent', { p_granted: true, p_text_version: consentVersion });
      if (error) throw error;
    } catch {
      try { sessionStorage.setItem('gb.consent-error', '1'); } catch { /* storage unavailable */ }
    }
  }
  location.assign(intent?.save?.path ?? next);
}
