import { supabase } from '../lib/supabase';

// Keep the return marker on this history entry only. No progress, tracking
// parameters or personal details go to the organiser. A fresh owner-only read
// decides whether there's still a saved application we can ask about.
type ReturnVisit = { cycle: string; owner: string; created: string; at: number };
function markReturn(value: ReturnVisit | null) {
  try {
    const state = { ...history.state };
    if (value) state.gbApply = value;
    else delete state.gbApply;
    history.replaceState(state, '');
  } catch { /* The ordinary outbound link still works without history access. */ }
}

export async function checkSaved(cycle: string, previous?: ReturnVisit): Promise<boolean> {
  const { data, error } = await supabase.from('save')
    .select('member_id,cycle_id,created_at,application_stage').eq('cycle_id', cycle).limit(1);
  const row = data?.[0];
  if (error || !row) return false;

  const { member_id: owner, created_at: created, application_stage: stage } = row;
  if (!owner || !created || row.cycle_id !== cycle || !['considering', 'preparing'].includes(stage)) return true;
  const panel = document.getElementById('apply-return')!;
  const apply = document.querySelector<HTMLAnchorElement>('.actions .cta')!;
  const question = panel.querySelector<HTMLElement>('[data-question]')!;
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  const dismiss = panel.querySelector<HTMLButtonElement>('[data-dismiss]')!;
  const buttons = panel.querySelectorAll<HTMLButtonElement>('[data-stage]');
  let active = true;
  let pending = false;

  function close() {
    panel.hidden = true;
    status.textContent = '';
    markReturn(null);
  }
  function signOut() {
    active = false;
    close();
  }
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || session?.user.id !== owner) signOut();
  });
  window.addEventListener('storage', event => {
    if (!event.key || (/^sb-.+-auth-token$/.test(event.key) && !event.newValue)) signOut();
  });
  window.addEventListener('pagehide', () => { panel.hidden = true; });

  apply.addEventListener('click', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !active) return;
    markReturn({ cycle, owner, created, at: Date.now() });
  });
  if (previous?.cycle !== cycle || previous.owner !== owner || previous.created !== created ||
      !Number.isFinite(previous.at) || Math.abs(Date.now() - previous.at) > 2 * 60 * 60 * 1000) return true;

  dismiss.onclick = () => { close(); apply.focus(); };
  for (const button of buttons) {
    button.onclick = async () => {
      const next = button.dataset.stage;
      if (!active || pending || panel.hidden || (next !== 'preparing' && next !== 'submitted')) return;
      pending = true;
      for (const b of buttons) b.disabled = true;
      dismiss.disabled = true;
      status.textContent = 'Updating your tracker…';
      try {
        // Match the member, exact bookmark and previous stage. Never overwrite a
        // newer change in another tab or a removed and subsequently re-saved row.
        const { data, error } = await supabase.from('save')
          .update({ application_stage: next }).eq('member_id', owner).eq('cycle_id', cycle)
          .eq('created_at', created).eq('application_stage', stage).select('application_stage');
        if (error) throw error;
        if (!active) return;
        question.hidden = true;
        status.textContent = data?.length === 1 && data[0].application_stage === next
          ? (next === 'submitted' ? 'Marked as submitted in Applications.' : 'Marked as preparing in Applications.')
          : 'Your saved listing changed. Check Applications for the latest status.';
      } catch {
        if (active) status.textContent = 'Couldn’t confirm the update. Check Applications before trying again.';
      } finally {
        pending = false;
        dismiss.disabled = false;
        for (const b of buttons) b.disabled = false;
        if (active) status.focus();
      }
    };
  }
  panel.hidden = false;
  panel.scrollIntoView({ block: 'nearest' });
  return true;
}
