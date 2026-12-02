#!/usr/bin/env bash
# Security audit (G1) reproductions. NOT wired into CI; read-only with respect to product code.
# Usage (from the repo root):  PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres bash audit/repro/security/run.sh
# Builds a throwaway DB (default gb_audit_g1_repro) from the TEST shim + migrations, loads 00_fixtures.sql, then runs
# every secNN_*.sql inside BEGIN ... ROLLBACK, so the scripts are independent. Each prints lines of the form
#   VULNERABLE  SEC-nn : <observed insecure behaviour>      or      secure      SEC-nn : <expected-secure behaviour held>
# Node reproductions (*.mjs) and the Astro build reproduction (sec08_*.sh) run after the SQL ones.
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB=${REPRO_DB:-gb_audit_g1_repro}
PSQL="psql -X -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$PSQL -d "$DB" -f db/test/00_supabase_shim.sql >/dev/null
for f in db/migrations/*.sql; do $PSQL -d "$DB" -f "$f" >/dev/null; done
$PSQL -d "$DB" -f audit/repro/security/00_fixtures.sql >/dev/null
for f in audit/repro/security/sec*.sql; do
  echo "== $f"
  # no ON_ERROR_STOP here: a script whose attack is now refused by a raised error (e.g. sec07 at GB040) must not end the run;
  # the first ERROR line is printed so the refusal is visible (G1d, cycle 2)
  psql -X -q -d "$DB" -f "$f" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ERROR:  current transaction is aborted/d; s/^psql:[^ ]* ERROR:  /ERROR       (script stopped here) : /p' || true
done
for f in audit/repro/security/sec*.mjs; do echo "== $f"; node "$f"; done
if [ "${SKIP_SITE_BUILD:-0}" != 1 ]; then for f in audit/repro/security/sec*.sh; do echo "== $f"; bash "$f"; done; fi
