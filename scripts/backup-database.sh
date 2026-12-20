#!/usr/bin/env bash
# Run on an independent host. See docs/backup-recovery.md for the cron environment.
set -euo pipefail
umask 077
die() { echo "$*" >&2; exit 1; }
[[ $# == 0 ]] || die 'Configure using the backup service environment only.'
: "${BACKUP_DIR:?}" "${BACKUP_PUBLIC_KEY:?}" "${BACKUP_FINGERPRINT:?}" "${PGHOST:?}" "${PGUSER:?}" "${PGDATABASE:?}"
[[ $BACKUP_DIR == /* && -d $BACKUP_DIR && -O $BACKUP_DIR && $(stat -Lc '%a' "$BACKUP_DIR") == 700 ]] ||
  die 'Expected a private (0700), owned, absolute backup directory.'
[[ $PGDATABASE =~ ^[a-zA-Z0-9_]+$ && $PGHOST != *,* ]] || die 'Expected a database name and one host.'
unset PGSERVICE PGHOSTADDR PGPASSWORD
export PGCONNECT_TIMEOUT=15 PGSSLMODE=verify-full PGOPTIONS='-c default_transaction_read_only=on'
if [[ $PGHOST != /* ]]; then
  : "${PGPASSFILE:?}" "${PGSSLROOTCERT:?}"
fi
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || die 'Backup already running.'
tmp=$(mktemp -d "$BACKUP_DIR/.incoming.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
gpg_public() { gpg --no-options --batch --quiet --homedir "$tmp" --no-autostart "$@"; }
# Single pinned recipient, with no reliance on an operator keyring.
cp -- "$BACKUP_PUBLIC_KEY" "$tmp/public.asc"
fingerprint=$(gpg_public --with-colons --show-keys "$tmp/public.asc" |
  awk -F: '$1=="pub"{primary=1} $1=="fpr" && primary{print $10; primary=0}')
[[ $fingerprint == "$BACKUP_FINGERPRINT" && $fingerprint =~ ^[0-9A-F]{40,64}$ ]] ||
  die 'Backup key fingerprint mismatch.'

file="grantbase-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
# Keep custom archive metadata including ACLs. No --enable-row-security or table exclusions.
pg_dump --no-password --format=custom --lock-wait-timeout=30s --strict-names \
  --schema=public --schema=app --schema=auth "$PGDATABASE" |
  gpg_public --encrypt --recipient-file "$tmp/public.asc" --compress-algo none > "$tmp/$file"
[[ -s $tmp/$file ]] || die 'Empty archive.'
digest=$(sha256sum < "$tmp/$file")
# Atomic and no-clobber, even for manual runs in the same second.
ln -- "$tmp/$file" "$BACKUP_DIR/$file"
printf '%s  %s\n' "${digest%% *}" "$file"
# Prune only finalized archives, only after successful publication.
find "$BACKUP_DIR" -regextype posix-extended -maxdepth 1 -type f \
  -regex '.*/grantbase-[0-9]{8}T[0-9]{6}Z\.dump\.gpg' -mtime +29 -delete
