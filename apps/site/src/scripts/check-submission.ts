// Only for paused staging forms. The fragment selects a sample and is not
// an authorization mechanism. Turnstile and all normal Worker checks still run.
import { loadTurnstile } from './forms';

export async function prepare(form: HTMLFormElement) {
  const code = location.hash.slice('#check='.length);
  if (!form.dataset.sitekey || !form.dataset.check || !/^[0-9a-f-]{36}$/.test(code)) return;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  if (digest !== form.dataset.check) return;

  const action = form.dataset.endpoint?.split('/').pop();
  if (action !== 'submit' && action !== 'report' && action !== 'enquiry') return;
  const label = action === 'submit' ? 'submission' : action;
  const marker = 'QA ONLY — staging ' + label + ' ' + code.slice(0, 8);
  const contact = {org_name: 'Grantbase staging check', contact_email:'review-check@example.invalid'};
  const sample: Record<string,string> = action === 'report' ? {note: marker} :
    action === 'enquiry' ? {...contact, contact_name:'Staging check', message:marker} : {
      ...contact, title: marker, official_url:'https://example.invalid/grantbase-staging-check',
      notes:'Staging integration test. Do not publish.', deadline_text:'',
    };
  for (const [key,value] of Object.entries(sample)) {
    const field = form.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.readOnly = true;
    field.autocomplete = 'off';
  }
  if (action === 'report') {
    // A controlled report must never be able to quarantine a real listing.
    for (const radio of form.querySelectorAll<HTMLInputElement>('input[name=field]')) {
      radio.checked = radio.value === 'other';
      radio.disabled = !radio.checked;
    }
    document.querySelector<HTMLElement>('[data-report-paused]')!.hidden = true;
    form.hidden = false;
  } else {
    const select = form.querySelector('select')!;
    select.value = action === 'enquiry' ? 'other' : 'public';
    for (const option of select.options) option.disabled = !option.selected;
  }
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const note = form.querySelector<HTMLElement>('.paused')!;
  note.textContent = 'Staging check. This sample will be saved for review.';
  form.dataset.trial = 'true';
  form.dataset.success = action === 'report' ? 'Test report submitted.' : 'Test submitted. Your reference is {ref}.';
  button.textContent = 'Send test ' + label;
  const widget = document.createElement('div');
  widget.className = 'cf-turnstile';
  Object.assign(widget.dataset, {sitekey: form.dataset.sitekey, action, size:'flexible'});
  button.before(widget);
  form.scrollIntoView({block:'start'});
  await loadTurnstile();
  if (!('turnstile' in window)) {
    form.querySelector<HTMLElement>('[data-msg]')!.textContent = 'Verification could not load. Check your connection and try again.';
  }
  button.disabled = false;
}
