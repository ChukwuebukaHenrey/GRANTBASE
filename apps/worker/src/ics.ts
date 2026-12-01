// RFC 5545 calendar feed for saved deadlines. Minimal fields only (title, deadline, link): v3 §11.
export interface CalRow { title: string; label: string; deadline_at: string | null; deadline_tz: string; url: string }

const escText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '').replace(/Z?$/, 'Z');
/** Fold lines longer than 75 octets (RFC 5545 §3.1). */
const fold = (line: string) => line.length <= 75 ? line : line.match(/.{1,74}/g)!.join('\r\n ');

export function buildIcs(rows: CalRow[], origin: string, now = new Date()): string {
  const host = new URL(origin).host;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Grantbase//Saved deadlines//EN', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Grantbase deadlines', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H'];
  for (const r of rows) {
    if (!r.deadline_at) continue;
    const start = new Date(r.deadline_at).toISOString();
    const end = new Date(Date.parse(r.deadline_at) + 30 * 60_000).toISOString();
    lines.push('BEGIN:VEVENT',
      `UID:${escText(r.url.replace(/^https?:\/\//, '') + '#' + r.label)}@${host}`,
      `DTSTAMP:${stamp(now.toISOString())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      fold(`SUMMARY:${escText('Deadline: ' + r.title + ' (' + r.label + ')')}`),
      fold(`DESCRIPTION:${escText('Check the official page before applying. ' + r.url)}`),
      fold(`URL:${r.url}`),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Grantbase deadline reminder', 'TRIGGER:-P2D', 'END:VALARM',
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
