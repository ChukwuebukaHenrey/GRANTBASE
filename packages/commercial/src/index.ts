// Sponsor reporting with honest metric definitions (v3 §9, review GB-R14).
// Reports never claim people reached on third-party platforms, site visits on the organiser's side, or applications.

export interface ClickRow { token: string | null; channel: string; is_filtered: boolean; at: string; placement_id?: number | null }
export interface SponsorReport {
  raw_clicks: number; filtered_out: number; filtered_clicks: number;
  token_unique_clicks: number; by_channel: Record<string, number>; by_day: Record<string, number>;
  definitions: Record<string, string>; not_measured: string[];
}

export const DEFINITIONS = {
  raw_clicks: 'Every request to the Grantbase link for this placement.',
  filtered_clicks: 'Raw clicks minus known security scanners, link previews, bots, HEAD requests and repeat clicks within 10 seconds.',
  token_unique_clicks: 'Distinct tracking tokens among filtered clicks. Email and Telegram tokens are per recipient; WhatsApp Channel tokens are per post, so many people can share one token.',
};
export const NOT_MEASURED = [
  'People reached on WhatsApp, Telegram or other third-party platforms',
  'Visits or time spent on your own website',
  'Applications submitted (only you can confirm these)',
];

/** Calendar day in Africa/Lagos (WAT, UTC+1, no DST) as YYYY-MM-DD: reports use Nigerian days, not UTC days. */
export function lagosDay(iso: string): string {
  return new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10);
}

export function buildReport(rows: ClickRow[]): SponsorReport {
  const kept = rows.filter((r) => !r.is_filtered);
  const by_channel: Record<string, number> = {}, by_day: Record<string, number> = {};
  for (const r of kept) {
    by_channel[r.channel] = (by_channel[r.channel] ?? 0) + 1;
    const day = lagosDay(r.at); by_day[day] = (by_day[day] ?? 0) + 1;
  }
  return {
    raw_clicks: rows.length, filtered_out: rows.length - kept.length, filtered_clicks: kept.length,
    token_unique_clicks: new Set(kept.map((r) => r.token).filter((t): t is string => !!t)).size,
    by_channel, by_day, definitions: DEFINITIONS, not_measured: NOT_MEASURED,
  };
}

/** Effective cost per filtered click to the sponsor, used in renewal conversations. */
export function costPerClick(priceNgn: number, report: SponsorReport): number | null {
  return report.filtered_clicks ? Math.round(priceNgn / report.filtered_clicks) : null;
}
