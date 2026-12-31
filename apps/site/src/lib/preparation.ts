// A preparation article is independent of live cycles, search and reminders.
export function tefGuideAvailable(site: URL | undefined) {
  return site?.origin === 'https://grantbase-staging.pages.dev' || site?.hostname === '127.0.0.1';
}
