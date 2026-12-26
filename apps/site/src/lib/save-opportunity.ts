import { cyclePath } from '../../../../packages/catalogue/src/routes.ts';
import { supabase } from './supabase';
import { isOpen } from '../../../../packages/catalogue/src/display.ts';
import { rememberSave } from './save-intent';

// Always recheck the current published cycle. A stale build or a return from
// sign-in after the deadline must not create an apparently active bookmark.
export async function saveOpportunity(a: HTMLAnchorElement, expectedMember?: string) {
  const cycle = a.dataset.save!;
  const { data, error: authError } = await supabase.auth.getUser();
  if (!data.user) {
    if (expectedMember || (authError && authError.name !== 'AuthSessionMissingError')) {
      throw new Error('Account unavailable');
    }
    rememberSave(cycle);
    location.assign(a.href);
    return null;
  }
  if (expectedMember && data.user.id !== expectedMember) throw new Error('Account changed');
  const { data: listing, error } = await supabase.from('v_public_cycle')
    .select('doc,status').eq('cycle_id', cycle).maybeSingle();
  if (error) throw error;
  const d = listing?.doc;
  if (listing?.status !== 'published' || d?.cycle_id !== cycle ||
      !['/p/' + d.programme_slug, cyclePath(d)].includes(location.pathname.replace(/\/$/, '')) || !isOpen(d, new Date().toISOString())) {
    return { saved: false, message: 'This listing is no longer open for saving.' };
  }
  // Replayed saves must never overwrite application_stage or remind_days.
  const { error: saveError } = await supabase.from('save')
    .upsert({ member_id: data.user.id, cycle_id: cycle }, { ignoreDuplicates: true });
  if (saveError) throw saveError;

  // Successful saves are independent of email delivery and consent lookups.
  let message = 'Saved.';
  if (!d.deadline_at) message += ' No confirmed deadline time for reminders.';
  else if (a.dataset.paused === 'true') message += ' Reminder emails are paused on staging.';
  else try {
    const { data: settings, error: settingsError } = await supabase.rpc('my_settings');
    if (settingsError || typeof settings?.reminders !== 'boolean') message += ' Check your reminder settings.';
    else if (!settings.reminders) message += ' Email reminders are off.';
    else {
      const daysLeft = (Date.parse(d.deadline_at) - Date.now()) / 86_400_000;
      if (daysLeft > 7) message += ' Reminders on for 7 and 2 days before closing.';
      else if (daysLeft > 2) message += ' The 2-day reminder is still ahead.';
      else message += ' Less than two days left. Check the deadline now.';
    }
  } catch {
    message += ' Check your reminder settings.';
  }
  return { saved: true, message };
}
