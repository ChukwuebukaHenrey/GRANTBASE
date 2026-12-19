// This prefilled rehearsal is only offered while the staging form is paused.
// It uses the real submit handler and Turnstile action. The fragment is a
// preview selector only. No validation or access checks depend on it.
import { loadTurnstile } from './forms';

export async function prepare(form: HTMLFormElement) {
  const code = location.hash.slice('#check='.length);
  if (!form.dataset.sitekey || !form.dataset.check || !/^[0-9a-f-]{36}$/.test(code)) return;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== form.dataset.check) return;
  const sample: Record<string,string> = {
    title: 'QA ONLY — staging submission ' + code.slice(0,8),
    org_name: 'Grantbase staging check',
    official_url: 'https://example.invalid/grantbase-staging-check',
    contact_email: 'review-check@example.invalid',
    notes: 'Staging integration test. Do not publish.',
    deadline_text: '',
  };
  for (const [key,value] of Object.entries(sample)) {
    const field = form.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.readOnly = true;
    field.autocomplete = 'off';
  }
  (form.elements.namedItem('kind') as HTMLSelectElement).disabled = true;
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const note = form.querySelector<HTMLElement>('.paused')!;
  note.textContent = 'Staging check. The sample goes to the editor queue. No listing will be published.';
  form.dataset.trial = 'true';
  form.dataset.success = 'Test submitted. Your reference is {ref}.';
  button.textContent = 'Send test submission';
  const widget = document.createElement('div');
  widget.className = 'cf-turnstile';
  Object.assign(widget.dataset, {sitekey: form.dataset.sitekey, action:'submit', size:'flexible'});
  button.before(widget);
  await loadTurnstile();
  if (!('turnstile' in window)) {
    note.textContent = 'Verification could not load. Check your connection and reload this page.';
    return;
  }
  button.disabled = false;
}
