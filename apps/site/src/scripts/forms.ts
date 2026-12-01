// Shared behaviour for public forms posted to the Worker (docs/05 "Shared form states"). Inputs keep their values on
// any failure; only a 202 clears the form.
export const FORM_COPY = {
  sending: 'Sending…',
  403: 'Please complete the verification check.',
  429: 'Too many requests. Try again in a minute.',
  503: 'We could not save that right now. Please try again shortly.',
  offline: 'You seem to be offline. Your answers are still here; try again when you are connected.',
  fallback: 'Something went wrong. Please try again.',
} as const;

export interface PostResult { ok: boolean; message: string; reference?: string }

/** POST JSON and map the response to the spec copy. 422 shows the server's own validation message. */
export async function postForm(endpoint: string, body: Record<string, unknown>): Promise<PostResult> {
  let r: Response;
  try { r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { return { ok: false, message: FORM_COPY.offline }; }
  const j = (await r.json().catch(() => ({}))) as { reference?: string; error?: { message?: string } };
  if (r.status === 202) return { ok: true, message: '', reference: j.reference ?? '' };
  if (r.status === 403) return { ok: false, message: FORM_COPY[403] };
  if (r.status === 429) return { ok: false, message: FORM_COPY[429] };
  if (r.status === 503) return { ok: false, message: FORM_COPY[503] };
  if (r.status === 422 && j.error?.message) return { ok: false, message: j.error.message };
  return { ok: false, message: FORM_COPY.fallback };
}

/** Load the Turnstile script once, on demand (keeps it off listing pages until someone opens the report form). */
let turnstileLoading: Promise<void> | null = null;
export function loadTurnstile(): Promise<void> {
  if (turnstileLoading) return turnstileLoading;
  turnstileLoading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    s.async = true; s.onload = () => resolve(); s.onerror = () => resolve();
    document.head.append(s);
  });
  return turnstileLoading;
}

export function resetTurnstile(): void {
  (window as unknown as { turnstile?: { reset(): void } }).turnstile?.reset();
}
