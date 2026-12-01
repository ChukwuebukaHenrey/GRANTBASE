#!/usr/bin/env bash
# Team G2 logic audit: builds a FRESH database (shim + migrations, no CI fixtures) and runs every repro file.
# Not wired into CI. Usage: PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash audit/repro/logic/sql/run-sql.sh
# Output: one line per check, "SPEC-HOLDS <id>" or "VIOLATION <id>" followed by the observed values.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
DB=${AUDIT_DB:-gb_audit_g2_logic}
PSQL="psql -X -q -v ON_ERROR_STOP=1"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
$PSQL -d $DB -f db/test/00_supabase_shim.sql
for f in db/migrations/*.sql; do $PSQL -d $DB -f "$f"; done
for f in audit/repro/logic/sql/[0-9]*.sql; do
  echo "== $f"
  # autocommit: each statement is its own transaction, so now() advances like separate HTTP requests
  $PSQL -d $DB -f "$f" 2>&1 | grep -E '\\| observed|ERROR' | sed -E 's/^(psql:[^ ]+ )?NOTICE:  //' || true
done
