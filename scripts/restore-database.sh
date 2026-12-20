#!/usr/bin/env bash
# Only recover to a brand-new private cluster. No destination connection string accepted.
set -euo pipefail
umask 077
die() { echo "$*" >&2; exit 1; }
[[ $# == 3 ]] || die 'Usage: restore-database.sh archive.dump.gpg trusted_sha256 private_recovery_directory'
archive=$1
parent=$3
[[ -s $archive && $2 =~ ^[a-f0-9]{64}$ ]] || die 'Archive and independently recorded SHA-256 required.'
[[ $parent =~ ^/[a-zA-Z0-9_./-]+$ && -d $parent && -O $parent && $(stat -Lc '%a' "$parent") == 700 ]] ||
  die 'Expected a private (0700), owned, absolute local recovery directory.'
# Never inherit live libpq settings or use a remote host.
unset "${!PG@}"
export PGUSER=gb_dr_owner PGDATABASE=gb_dr PGPORT=5432
decrypt() { gpg --no-options --quiet --decrypt -- "$archive"; }
digest=$(sha256sum < "$archive")
[[ ${digest%% *} == "$2" ]] || die 'Archive SHA-256 mismatch.'
# Authenticate the complete stream before feeding any SQL to PostgreSQL.
decrypt > /dev/null
export PGHOST
PGHOST=$(mktemp -d "$parent/gb_dr.XXXXXXXX")
echo "Recovery cluster: $PGHOST"
initdb --username="$PGUSER" --pgdata="$PGHOST" --locale=C --encoding=UTF8 --auth-local=trust --auth-host=reject >/dev/null
cat >> "$PGHOST/postgresql.conf" <<CONFIG
listen_addresses = ''
unix_socket_directories = '$PGHOST'
unix_socket_permissions = 0700
CONFIG
trap 'pg_ctl -D "$PGHOST" -w -m fast stop >/dev/null || exit 1' EXIT
pg_ctl -D "$PGHOST" -w -l /dev/null start >/dev/null
createdb --maintenance-db=postgres --template=template0 "$PGDATABASE"
# RLS policies need these role names. No logins, privileged platform owners or grants.
psql -Xq -v ON_ERROR_STOP=1 -c 'drop schema public restrict; create role anon; create role authenticated; create role service_role;'
decrypt | pg_restore --dbname="$PGDATABASE" --single-transaction --exit-on-error \
  --no-owner --no-privileges --no-tablespaces
psql -X -v ON_ERROR_STOP=1 -c '
  select (select count(*) from auth.users) as identities,
         (select count(*) from public.member) as members,
         (select count(*) from public.cycle) as cycles,
         (select count(*) from public.publication_version) as publications,
         (select count(*) from public.v_public_cycle) as visible,
         (select count(*) from public.consent) as consents,
         (select count(*) from public.outbox) as outbox;'
