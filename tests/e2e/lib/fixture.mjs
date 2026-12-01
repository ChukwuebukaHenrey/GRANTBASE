// Resolves the offset-based fixture template into real catalogue rows relative to "now" in WAT.
import { readFileSync } from 'node:fs';

export const MARKER = 'GRANTBASE-FIXTURE-DO-NOT-PUBLISH';
const WAT_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' });

/** YYYY-MM-DD of `now` in WAT, shifted by `days`. */
export function watDate(now, days = 0) {
  const [y, m, d] = WAT_FMT.format(now).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function loadFixture(now = new Date()) {
  const raw = JSON.parse(readFileSync(new URL('../../fixtures/catalogue.fixture.json', import.meta.url), 'utf8'));
  return raw.map((r) => {
    const { _fixture, ...doc } = r.doc;
    if (_fixture.deadline_days !== null && !doc.rolling) doc.deadline_at = new Date(`${watDate(now, _fixture.deadline_days)}T${_fixture.deadline_time}:00+01:00`).toISOString();
    doc.last_checked_at = new Date(`${watDate(now, -_fixture.checked_days_ago)}T09:00:00+01:00`).toISOString();
    return { doc, snapshot_hash: r.snapshot_hash };
  });
}
