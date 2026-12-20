/** Devpost permits hand-written listings and event links only. Never request its pages automatically. */
export function manualReviewOnly(url: string): boolean {
  try {
    return /(?:^|\.)devpost\.com\.?$/.test(new URL(url).hostname);
  } catch {
    // The caller still has to validate the URL before it can be approved or fetched.
    return false;
  }
}
