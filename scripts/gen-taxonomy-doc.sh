#!/usr/bin/env bash
# Regenerates docs/08-taxonomy.md from a database with the migrations applied (e.g. right after scripts/db-test.sh).
# Usage: PGHOST=... PGUSER=... TEST_DB=grantbase_test scripts/gen-taxonomy-doc.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-grantbase_test}
q() { psql -X -qAt -d "$DB" -c "$1"; }
{
echo "# 08 · Taxonomy"
echo
echo "> Generated from \`db/migrations/0004_seed_taxonomy.sql\` by \`scripts/gen-taxonomy-doc.sh\`. Do not edit by hand: change the migration (add a new migration for changes after launch) and regenerate."
echo
echo "Rules that apply to every list:"
echo
echo "- Codes are permanent. A code is never renamed or reused, because saved filters, URLs and analytics reference it. To retire one, stop offering it in the editor and leave existing rows alone."
echo "- Labels are display copy and may change at any time."
echo "- A programme has 1 to 5 disciplines (DB check). \`general\` means \"open to any field\" and matches every discipline filter."
echo "- The public site shows a discipline in filters only if it has at least 15 live listings, or 3 added in the last 14 days (\`disciplineVisible\` in \`packages/catalogue\`). This stops empty-looking categories at launch."
echo "- Empty \`levels\` or \`eligible_states\` on a cycle means \"no restriction\", never \"unknown\". Unknown eligibility is expressed in the eligibility rule (docs/06-eligibility.md), not by leaving a field empty."
echo
echo "## Disciplines ($(q 'select count(*) from public.discipline'))"
echo; echo "| Code | Label | Parent |"; echo "|---|---|---|"
q "select '| \`'||code||'\` | '||label||' | '||coalesce(parent,'')||' |' from public.discipline order by sort, code"
echo; echo "## Opportunity types ($(q 'select count(*) from public.opp_type'))"
echo; echo "| Code | Label |"; echo "|---|---|"
q "select '| \`'||code||'\` | '||label||' |' from public.opp_type order by sort, code"
echo; echo "## Study levels ($(q 'select count(*) from public.study_level'))"
echo; echo "Ordered from earliest to latest. \`any\` matches every level filter."
echo; echo "| Order | Code | Label |"; echo "|---|---|---|"
q "select '| '||sort||' | \`'||code||'\` | '||label||' |' from public.study_level order by sort"
echo; echo "## Nigerian states ($(q 'select count(*) from public.ng_state'): 36 states + FCT)"
echo; echo "Codes are ISO 3166-2:NG without the \`NG-\` prefix. Zones are the six geopolitical zones, used for regional filters."
echo; echo "| Code | State | Zone |"; echo "|---|---|---|"
q "select '| \`'||code||'\` | '||name||' | '||zone||' |' from public.ng_state order by zone, name"
} > docs/08-taxonomy.md
echo "wrote docs/08-taxonomy.md"
