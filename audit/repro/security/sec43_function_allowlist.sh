#!/usr/bin/env bash
# SEC-03 / GB-F-026 cycle 2 (G1d): does test I40a (db/test/50_integrity.sql) really fail when a function becomes
# executable by anon or authenticated? Builds a scratch DB (shim + migrations), extracts the I40a assertion verbatim from
# 50_integrity.sql, and runs it after each of these changes, each in its own transaction:
#   0. nothing (baseline, must pass)
#   1. a new SECURITY DEFINER function in app granted to authenticated            (must fail)
#   2. a new function in public granted to anon                                  (must fail)
#   3. an existing internal app function granted back to authenticated            (must fail)
#   4. a new function in public with no grant, created after Supabase's own default ACL
#      ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated")
#      is in place. The shim does not install that default ACL, so CI never sees this case; on Supabase it applies.
#   5. a new function in a schema other than public/app granted to anon            (I40a looks at public and app only)
# Usage: PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres DB=gb_g1d_allow bash audit/repro/security/sec43_function_allowlist.sh
set -euo pipefail
cd "$(dirname "$0")/../../.."
DB=${DB:-gb_g1d_allow}
PSQL="psql -X -q -v ON_ERROR_STOP=1"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
$PSQL -d "$DB" -f db/test/00_supabase_shim.sql >/dev/null
for f in db/migrations/*.sql; do $PSQL -d "$DB" -f "$f" >/dev/null; done
$PSQL -d "$DB" >/dev/null <<'SQL'
create schema t;
create function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond then raise notice 'ok - %', msg; else raise notice 'NOT OK - %', msg; end if; end $$;
SQL
# the I40a statement exactly as written in the product test
I40A=$(awk '/^select t.ok\(\(select string_agg\(r.rolname/{on=1} on{print} on && /I40a/{exit}' db/test/50_integrity.sql)
[ -n "$I40A" ] || { echo "could not extract I40a"; exit 1; }
run() {   # $1 = label, $2 = setup SQL
  local out
  out=$(printf 'begin;\n%s\n%s\nrollback;\n' "$2" "$I40A" | psql -X -q -d "$DB" 2>&1 | sed -n 's/^.*NOTICE:  //p' | cut -c1-12)
  printf '%-90s I40a: %s\n' "$1" "$out"
}
run "0 baseline" ""
run "1 new definer app.g1d_probe() granted to authenticated" \
  "create function app.g1d_probe() returns int language sql security definer set search_path = public, pg_temp as 'select 1'; grant execute on function app.g1d_probe() to authenticated;"
run "2 new public.g1d_probe() granted to anon" \
  "create function public.g1d_probe() returns int language sql as 'select 1'; grant execute on function public.g1d_probe() to anon;"
run "3 app.set_status granted back to authenticated" \
  "grant execute on function app.set_status(uuid, text) to authenticated;"
run "4 Supabase default ACL, then new public.g1d_probe() with no explicit grant" \
  "alter default privileges for role postgres in schema public grant all on functions to anon, authenticated; create function public.g1d_probe() returns int language sql as 'select 1';"
run "4b same function WITHOUT the Supabase default ACL (what CI sees)" \
  "create function public.g1d_probe() returns int language sql as 'select 1';"
run "5 new function in schema api granted to anon" \
  "create schema api; grant usage on schema api to anon; create function api.g1d_probe() returns int language sql security definer as 'select 1'; grant execute on function api.g1d_probe() to anon;"
echo "anon EXECUTE on a new public function under the Supabase default ACL:" \
  "$(printf 'begin; alter default privileges for role postgres in schema public grant all on functions to anon, authenticated; create function public.g1d_probe() returns int language sql as $$select 1$$; select has_function_privilege($$anon$$, $$public.g1d_probe()$$, $$execute$$); rollback;' | psql -X -qtA -d "$DB" | grep -E '^(t|f)$')"
