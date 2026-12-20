const API_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const LOAD_TIMEOUT = 8_000;
const CHECK_TIMEOUT = 15_000;

interface WidgetOptions {
  sitekey: string;
  action: string;
  size: 'compact' | 'flexible';
  appearance: 'always' | 'interaction-only';
  retry: 'never';
  'refresh-expired': 'manual';
  'refresh-timeout': 'manual';
  callback: (token: string) => void;
  'before-interactive-callback': () => void;
  'error-callback': () => boolean;
  'expired-callback': () => void;
  'timeout-callback': () => void;
  'unsupported-callback': () => void;
}

interface Turnstile {
  render(container: HTMLElement, options: WidgetOptions): string;
  reset(id: string): void;
  remove(id: string): void;
}

const browser = window as Window & { turnstile?: Turnstile };
let loading: Promise<Turnstile> | undefined;
let downloads = 0;

function loadTurnstile(): Promise<Turnstile> {
  if (browser.turnstile?.render) return Promise.resolve(browser.turnstile);
  if (loading) return loading;
  loading = new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      reject(new Error('Turnstile could not load'));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT);
    const download = downloads++;
    // Removing a timed-out script element can leave its request pending. Use a fresh URL for the retry.
    script.src = download ? `${API_URL}&retry=${download}` : API_URL;
    script.async = true;
    script.fetchPriority = 'high';
    script.onload = () => {
      if (!browser.turnstile?.render) { fail(); return; }
      clearTimeout(timer);
      resolve(browser.turnstile);
    };
    script.onerror = fail;
    document.head.append(script);
  }).finally(() => { loading = undefined; });
  return loading;
}

export function connectVerification(form: HTMLFormElement, container: HTMLElement, ready: (verified: boolean) => void) {
  const message = form.querySelector<HTMLElement>('[data-verification-msg]')!;
  const retry = form.querySelector<HTMLButtonElement>('[data-verification-retry]')!;
  let api: Turnstile | undefined;
  let widget: string | undefined;
  let checking = false;
  let timer: ReturnType<typeof setTimeout>;
  let attempt = 0;

  function begin() {
    checking = true;
    ready(false);
    retry.hidden = true;
    message.textContent = 'Loading verification…';
  }

  function failure(copy = 'Verification could not load. Try again. Your answers are still here.') {
    clearTimeout(timer);
    checking = false;
    ready(false);
    const response = container.querySelector<HTMLInputElement>('[name=cf-turnstile-response]');
    if (response) response.value = '';
    retry.hidden = false;
    message.textContent = copy;
  }

  async function start() {
    if (checking) return;
    const current = ++attempt;
    const timedOut = () => {
      if (current === attempt) failure('Verification took too long. Try again. Your answers are still here.');
    };
    begin();
    try {
      api = await loadTurnstile();
      if (widget !== undefined) api.remove(widget);
      widget = undefined;
      timer = setTimeout(timedOut, CHECK_TIMEOUT);
      widget = api.render(container, {
        sitekey: container.dataset.sitekey!,
        action: container.dataset.action!,
        size: container.clientWidth < 300 ? 'compact' : 'flexible',
        appearance: form.dataset.report ? 'interaction-only' : 'always',
        retry: 'never',
        'refresh-expired': 'manual',
        'refresh-timeout': 'manual',
        callback: () => {
          if (current !== attempt || !retry.hidden) return;
          clearTimeout(timer);
          checking = false;
          ready(true);
          message.textContent = '';
        },
        'before-interactive-callback': () => {
          if (current !== attempt || !retry.hidden) return;
          clearTimeout(timer);
          message.textContent = 'Complete the verification check.';
        },
        'error-callback': () => {
          if (current === attempt) failure();
          return true;
        },
        'expired-callback': () => {
          if (current === attempt) failure('Verification expired. Please verify again.');
        },
        'timeout-callback': timedOut,
        'unsupported-callback': () => {
          if (current === attempt) failure('Verification is unavailable in this browser. Try again or use a different browser.');
        },
      });
    } catch {
      failure();
    }
  }

  function reset() {
    if (widget === undefined || !api) return;
    begin();
    try {
      timer = setTimeout(() => failure('Verification took too long. Try again. Your answers are still here.'), CHECK_TIMEOUT);
      api.reset(widget);
    } catch {
      failure();
    }
  }

  retry.addEventListener('click', () => void start());
  return { start, reset };
}
