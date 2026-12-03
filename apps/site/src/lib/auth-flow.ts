import type { User } from '@supabase/supabase-js';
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

export function rememberReminderChoice(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem('gb.pending_reminders', '1');
    else localStorage.removeItem('gb.pending_reminders');
  } catch { /* Storage may be off. The account settings still work. */ }
}

export async function applyReminderChoice(): Promise<void> {
  try {
    if (localStorage.getItem('gb.pending_reminders') !== '1') return;
    // Clear before submitting so later visits cannot apply the same choice again.
    localStorage.removeItem('gb.pending_reminders');
    await supabase.rpc('set_reminder_consent', { p_granted: true, p_text_version: consentVersion });
  } catch { /* The user can update their preferences from the account page. */ }
}
