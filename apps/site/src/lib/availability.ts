// Keep staging notices and the actual form controls in sync. A public CAPTCHA
// key alone cannot prove that the Worker or mail delivery has been configured.
export function availability(site?: URL) {
  const staging = site?.hostname === 'grantbase-staging.pages.dev';
  const formsPaused = staging && (!import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ||
      import.meta.env.PUBLIC_STAGING_FORMS_ENABLED !== 'true');
  return {
    formsPaused,
    submissionsPaused: staging && (!import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ||
      import.meta.env.PUBLIC_STAGING_SUBMISSIONS_ENABLED !== 'true'),
    digestPaused: formsPaused || (staging && import.meta.env.PUBLIC_STAGING_DIGEST_ENABLED !== 'true'),
    remindersPaused: staging && import.meta.env.PUBLIC_STAGING_REMINDERS_ENABLED !== 'true',
  };
}
