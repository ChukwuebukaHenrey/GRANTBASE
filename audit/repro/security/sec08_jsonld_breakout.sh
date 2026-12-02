#!/usr/bin/env bash
# SEC-08  /p/{slug} embeds snapshot text with set:html={JSON.stringify(...)} inside <script type="application/ld+json">
# and <script type="application/json" id="gb-eligibility"> (apps/site/src/pages/p/[slug].astro:18 and :85).
# JSON.stringify does not escape "</script>", so any snapshot string (programme summary/name, org name, eligibility rule)
# closes the script element and injects HTML into the public page.
# EXPECTED SECURE: the built page contains the payload only as inert JSON text ("<\/script>" or <), no new elements.
# OBSERVED: the built page contains a live <meta http-equiv=refresh> in <head> and live <script>/<img> elements.
# Requires `npm ci` at the repo root. Builds a COPY of the site in a temp dir; the working tree is not modified.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
tar -C "$ROOT" --exclude=./node_modules --exclude=./.git --exclude=./.claude --exclude=./legacy -cf - . | tar -C "$TMP" -xf -
ln -s "$ROOT/node_modules" "$TMP/node_modules"
mkdir -p "$TMP/apps/site/src/data"
cat > "$TMP/apps/site/src/data/catalogue.json" <<'EOF'
[{"doc":{"type":"scholarship","label":"2027 intake","levels":[],"status":"published","benefit":null,"rolling":false,
"summary":"A genuine-looking summary written by an editor or pasted from a source page. </script><meta http-equiv=refresh content=0;url=https://evil.example/pay><script>alert(1)</script>",
"cycle_id":"00000000-0000-0000-0000-0000000000c1","evidence":[],"fee_note":null,"opens_at":null,"org_name":"Example Foundation",
"apply_url":"https://apply.example.org/form","recurring":"unknown","version_id":3,"deadline_at":"2027-01-21T12:00:00+00:00","deadline_tz":"Africa/Lagos",
"disciplines":["engineering"],"eligibility":{"rule":{"note":"</script><img src=x onerror=alert(2)>"},"verified":false,"source_conflict":false,"version":1},
"completeness":"partial","fee_required":false,"official_url":"https://example.org/scholarship","funding_level":"unknown","origin_country":null,
"programme_name":"Example Scholarship","programme_slug":"example-scholarship","allowed_domains":[],"eligible_states":[],"last_checked_at":null,
"official_domain":"example.org","opens_confirmed":false,"eligible_residence":[],"participation_mode":"unknown","distribution_markets":[],
"eligible_nationalities":[],"participation_location":null},"snapshot_hash":"f076dd0fe6e1b99c9181c7feaab91b9fe7f965f6cda9e827c4d7ced64f601d98"}]
EOF
(cd "$TMP/apps/site" && npx astro build >/dev/null 2>&1)
PAGE="$TMP/apps/site/dist/p/example-scholarship.html"
v() { if [ "$1" = 1 ]; then echo "VULNERABLE  SEC-08 : $2"; else echo "secure      SEC-08 : $2"; fi; }
# G3 (wave 3): the original text greps matched the payload inside a quoted attribute (<meta name="description" content="...">),
# where it is inert text. The check now PARSES the page and looks for injected elements.
read -r REFRESH ONERR < <(python3 -I - "$PAGE" <<'PY'
import sys
from html.parser import HTMLParser
class P(HTMLParser):
    def __init__(s): super().__init__(); s.refresh = 0; s.onerr = 0
    def handle_starttag(s, t, a):
        d = dict(a)
        if t == 'meta' and (d.get('http-equiv') or '').lower() == 'refresh': s.refresh += 1
        if 'onerror' in d: s.onerr += 1
p = P(); p.feed(open(sys.argv[1], encoding='utf-8').read()); print(p.refresh, p.onerr)
PY
)
[ "$REFRESH" != 0 ] && v 1 "live <meta http-equiv=refresh> element injected via programme summary (navigation is not restricted by CSP)" || v 0 "summary payload stayed inert (no meta refresh element in the parsed page)"
[ "$ONERR" != 0 ] && v 1 "live element with onerror injected via eligibility rule JSON" || v 0 "eligibility payload stayed inert (no onerror element in the parsed page)"
n=$( (grep -o "<script type=\"module\">" "$TMP"/apps/site/dist/*.html "$TMP"/apps/site/dist/*/*.html 2>/dev/null || true) | wc -l)
[ "$n" = 0 ] && v 0 "Astro emitted no inline module scripts on any page (CSP script-src 'self' compatible)" || v 1 "$n inline module scripts (would be blocked by CSP)"
