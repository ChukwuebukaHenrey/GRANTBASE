// Shared behaviour for public forms (docs/05 "Shared form states").
import { connectVerification } from './turnstile';

export const FORM_COPY = {
  sending: 'Sending…',
  403: 'Please complete the verification check.',
  429: 'Too many requests. Try again in a minute.',
  503: 'We could not save that right now. Please try again shortly.',
  offline: 'You seem to be offline. Your answers are still here; try again when you are connected.',
  uncertain: 'We could not confirm receipt. Your answers are still here. Please wait before trying again.',
  fallback: 'Something went wrong. Please try again.',
} as const;

export interface PostResult { ok: boolean; message: string; reference?: string }

/** Only the expected acknowledgement for this endpoint may clear a form. Never retry a write automatically. */
export async function postForm(endpoint: string, body: Record<string, unknown>): Promise<PostResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal });
    const j = await r.json().catch(() => null);
    if (r.status === 202) {
      if ((endpoint === '/api/report' && j?.status === 'received') ||
          (endpoint === '/api/subscribe' && j?.status === 'check_your_email')) return { ok: true, message: '' };
      if (typeof j?.reference === 'string' && ((endpoint === '/api/submit' && /^S-[1-9]\d*$/.test(j.reference)) ||
          (endpoint === '/api/enquiry' && /^E-[1-9]\d*$/.test(j.reference)))) {
        return { ok: true, message: '', reference: j.reference };
      }
      return { ok: false, message: FORM_COPY.uncertain };
    }
    if (r.status === 403 || r.status === 429 || r.status === 503) return { ok: false, message: FORM_COPY[r.status] };
    if (r.status === 404 && endpoint === '/api/report') {
      return { ok: false, message: 'This listing is no longer available for reports.' };
    }
    if ((r.status === 400 || r.status === 422) && typeof j?.error?.message === 'string' && j.error.message.trim()) {
      return { ok: false, message: j.error.message };
    }
    return { ok: false, message: FORM_COPY.fallback };
  } catch {
    return { ok: false, message: controller.signal.aborted ? FORM_COPY.uncertain : FORM_COPY.offline };
  } finally {
    clearTimeout(timer);
  }
}

export function connectForm(form: HTMLFormElement): void {
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const out = form.querySelector<HTMLElement>('[data-msg]')!;
  const report = form.dataset.report;
  let sending = false;
  let verified = false;
  let verification: ReturnType<typeof connectVerification> | undefined;
  const syncButton = () => {
    button.disabled = sending || (!!report && !verified) ||
      (form.hasAttribute('data-complete') && form.dataset.trial === 'true');
  };
  async function enableVerification() {
    if (form.dataset.check && location.hash.startsWith('#check=')) {
      const { prepare } = await import('./check-submission');
      await prepare(form);
    }
    const container = form.querySelector<HTMLElement>('.cf-turnstile');
    if (!container) return;
    verification = connectVerification(form, container, (ready) => {
      verified = ready;
      syncButton();
    });
    syncButton();
    const disclosure = form.closest<HTMLDetailsElement>('[data-report-disclosure]');
    if (!disclosure || disclosure.open) {
      void verification.start();
    } else {
      disclosure.addEventListener('toggle', function startWhenOpen() {
        if (!disclosure.open) return;
        disclosure.removeEventListener('toggle', startWhenOpen);
        void verification?.start();
      });
    }
  }
  void enableVerification();
  let revision = 0;
  form.addEventListener('input', (event) => {
    if ((event.target as HTMLInputElement).name === 'cf-turnstile-response') return;
    revision++;
    if (form.hasAttribute('data-complete')) {
      form.removeAttribute('data-complete');
      out.textContent = '';
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    const fields = new FormData(form);
    if (!fields.get('cf-turnstile-response')) {
      out.textContent = FORM_COPY[403];
      void verification?.start();
      return;
    }
    const body: Record<string, unknown> = {};
    for (const [key, value] of fields) {
      body[key === 'cf-turnstile-response' ? 'turnstile' : key] = key === 'consent' ? value === 'on' : value;
    }
    if (report) body.cycle_id = report;
    const sent = revision;
    sending = true;
    syncButton();
    button.setAttribute('aria-busy', 'true');
    out.textContent = FORM_COPY.sending;
    try {
      const r = await postForm(form.dataset.endpoint!, body);
      form.toggleAttribute('data-complete', r.ok);
      if (r.ok) {
        out.textContent = form.dataset.success!.replace('{ref}', r.reference ?? '');
        if (form.dataset.trial === 'true') return;
        if (revision === sent) form.reset();
        else out.textContent += ' Your latest changes were not included. We kept them here.';
      } else if (report && r.message === FORM_COPY[429]) {
        out.textContent = 'Too many reports from your connection. Try again in a minute.';
      } else if (report && (r.message === FORM_COPY.fallback || r.message === FORM_COPY[503])) {
        out.textContent = 'We could not send that. Please try again.';
      } else out.textContent = r.message;
    } finally {
      sending = false;
      syncButton();
      button.removeAttribute('aria-busy');
      verification?.reset();
    }
  });
}
