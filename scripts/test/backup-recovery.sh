#!/usr/bin/env bash
# No existing database, keyring or credentials required. Run as an unprivileged user.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
unset "${!PG@}"
tmp=$(mktemp -d /tmp/gb_dr.XXXXXXXX)
export PGHOST="$tmp/source" PGUSER=gb_dr_fixture PGDATABASE=gb_dr_source PGPORT=5432
export GNUPGHOME="$tmp/gpg" BACKUP_DIR="$tmp/store" BACKUP_PUBLIC_KEY="$tmp/public.asc"
mkdir "$PGHOST" "$GNUPGHOME" "$BACKUP_DIR"
cleanup() {
  for cluster in "$PGHOST" "$tmp"/gb_dr.*; do
    if [[ -f $cluster/postmaster.pid ]]; then pg_ctl -D "$cluster" -w -m fast stop >/dev/null; fi
  done
  gpgconf --kill gpg-agent
  rm -rf -- "$tmp"
}
trap cleanup EXIT
initdb -D "$PGHOST" --username="$PGUSER" --auth-local=trust --auth-host=reject --locale=C -E UTF8 >/dev/null
pg_ctl -D "$PGHOST" -w -o "-h '' -k $PGHOST" -l /dev/null start >/dev/null
createdb "$PGDATABASE"
for sql in db/test/00_supabase_shim.sql db/migrations/*.sql db/test/10_tests.sql; do
  if ! psql -Xq -v ON_ERROR_STOP=1 -f "$sql" >"$tmp/fixture.log" 2>&1; then
    tail -20 "$tmp/fixture.log" >&2; exit 1
  fi
done
# Include an opt-out even if the general application fixtures only exercise active subscribers.
psql -Xq -v ON_ERROR_STOP=1 -c "insert into public.marketing_optout(email_hash)
  values (app.sha256_hex('restore-drill@example.invalid'))"
gpg --batch --quiet --pinentry-mode loopback --passphrase '' --quick-generate-key drill@grantbase.invalid rsa2048 encr 1d
gpg --armor --export > "$BACKUP_PUBLIC_KEY"
BACKUP_FINGERPRINT=$(gpg --with-colons --show-keys "$BACKUP_PUBLIC_KEY" | awk -F: '$1=="fpr"{print $10}')
export BACKUP_FINGERPRINT

reject() {
  if "$@" > /dev/null 2>&1; then echo 'Expected rejection' >&2; exit 1; fi
}
old="$BACKUP_DIR/grantbase-20010101T000000Z.dump.gpg"
touch -d '31 days ago' "$old" "$BACKUP_DIR/unrelated.gpg"
reject env BACKUP_FINGERPRINT=bad bash scripts/backup-database.sh
reject env PGDATABASE=gb_dr_missing bash scripts/backup-database.sh
[[ -f $old && $(find "$BACKUP_DIR" -name 'grantbase-*' | wc -l) == 1 ]]
result=$(bash scripts/backup-database.sh)
read -r digest file <<< "$result"
archive="$BACKUP_DIR/$file"
[[ ! -e $old && -f $BACKUP_DIR/unrelated.gpg && -s $archive ]]
[[ $(stat -c '%a' "$archive") == 600 && $(find "$BACKUP_DIR" -name '.incoming.*' | wc -l) == 0 ]]
reject bash scripts/restore-database.sh "$archive" "$digest" postgresql://example.invalid/postgres
head -c -64 "$archive" > "$tmp/damaged"
reject bash scripts/restore-database.sh "$tmp/damaged" "$digest" "$tmp"
changed=$(sha256sum < "$tmp/damaged")
reject bash scripts/restore-database.sh "$tmp/damaged" "${changed%% *}" "$tmp"
[[ $(find "$tmp" -name 'gb_dr.*' -mindepth 1 -maxdepth 1 | wc -l) == 0 ]]

snapshot() {
  psql -XqAt -v ON_ERROR_STOP=1 -c "set timezone='UTC';
    select count(*), md5(string_agg(to_jsonb(u)::text,',' order by id)) from auth.users u;
    select count(*), md5(string_agg(to_jsonb(c)::text,',' order by id)) from public.cycle c;
    select count(*), md5(string_agg(doc::text,',' order by version_id)) from public.v_public_cycle;
    select count(*), md5(string_agg(to_jsonb(o)::text,',' order by id)) from public.outbox o;
    select count(*), md5(string_agg(to_jsonb(m)::text,',' order by id)) from public.member m;
    select count(*), md5(string_agg(to_jsonb(s)::text,',' order by member_id,cycle_id)) from public.save s;
    select count(*), md5(string_agg(to_jsonb(c)::text,',' order by id)) from public.consent c;
    select count(*), md5(string_agg(to_jsonb(s)::text,',' order by email)) from public.suppression s;
    select count(*), md5(string_agg(to_jsonb(o)::text,',' order by email_hash)) from public.marketing_optout o;
    select count(*) from public.publication_version;
    select relrowsecurity from pg_class where oid='public.member'::regclass;"
}
before=$(snapshot)
[[ $before =~ ^[1-9] ]]
# Live source settings deliberately present. Recovery must ignore them.
bash scripts/restore-database.sh "$archive" "$digest" "$tmp"
clusters=("$tmp"/gb_dr.*)
target=${clusters[0]}
[[ ! -e $target/postmaster.pid && $(snapshot) == "$before" ]]
pg_ctl -D "$target" -w -l /dev/null start >/dev/null
after=$(PGHOST="$target" PGUSER=gb_dr_owner PGDATABASE=gb_dr snapshot)
[[ $before == "$after" ]]
echo 'Encrypted recovery passed. Source unchanged, content hashes, counts and row security match.'
