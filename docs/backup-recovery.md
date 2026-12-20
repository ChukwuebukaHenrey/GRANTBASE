# Independent database recovery

Run the daily pull on a separate, access-controlled Linux machine outside the Supabase project. It requires an operator to configure the host, key, credentials and monitoring. A passing fixture drill does not establish that hosted backups are running.

One PostgreSQL snapshot covers **all tables, sequences, functions, triggers, policies and grants in Grantbase's public, app and auth schemas**. This includes unpublished work, Auth credentials and sessions, consent, opt-outs and queued mail. Treat archives as sensitive. Platform-managed infrastructure, other schemas, storage files, large objects, cluster roles, Vault keys and cron jobs need separate recovery. Keep provider backups enabled where available.

## Daily pull

1. On an offline recovery machine, create a passphrase-protected OpenPGP encryption key. Escrow the private key and passphrase separately. Export only the public key with `gpg --armor --export FULL_FINGERPRINT` and independently confirm its uppercase fingerprint. Keep old keys until their last backup expires.
2. On the backup host, install Bash, GnuPG 2.4, GNU coreutils and findutils, flock and PostgreSQL clients matching the server major. Use a dedicated unprivileged account. Give it a private directory on independent storage with hard links, protected snapshots and space for at least 31 copies. Use separate directories and credentials per environment.
3. Use the Supabase direct or session endpoint on port 5432, with its trusted CA and a 0600 libpq password file. Use a dedicated account with schema usage, read access to every table and sequence including future ones, and permission to bypass RLS during export. Verify Auth access. A missing permission must fail the backup. Don't use transaction pooling, a web API key or a URI containing a password.
4. Install the reviewed script read-only and configure the service account's crontab. Replace the placeholders. Use UTC on the host.

```cron
PATH=/usr/lib/postgresql/17/bin:/usr/bin:/bin
PGHOST=db.PROJECT_REF.supabase.co
PGPORT=5432
PGUSER=backup_reader
PGDATABASE=postgres
PGPASSFILE=/etc/grantbase/backup.pgpass
PGSSLROOTCERT=/etc/grantbase/supabase-ca.crt
BACKUP_DIR=/srv/grantbase-backup
BACKUP_PUBLIC_KEY=/etc/grantbase/recovery-public.asc
BACKUP_FINGERPRINT=FULL_UPPERCASE_FINGERPRINT
17 2 * * * timeout 90m bash /opt/grantbase/scripts/backup-database.sh
```

Run once now using the same environment. Capture the exit code and the printed **SHA-256 and UTC filename** in a separate trusted operations log. Alert on failure, missing output or no successful backup for 26 hours. Check egress, capacity and archive size. The dump streams directly into encryption. A successful run publishes the ciphertext atomically, then removes matching archives aged 30 days or more. Failed dumps keep previous copies. Align snapshot expiry with retention. Review stale hidden `.incoming.*` directories after a hard interruption.

## Manual recovery and quarterly drill

Use an isolated, disposable, encrypted volume on an offline host. Restore only trusted archives, since a dump can execute code. Check the digest against the independent log. Use matching PostgreSQL server and client binaries on PATH, a non-root account with the escrowed key and a short, private local path.

```bash
install -d -m 700 /srv/gb-drill
bash scripts/restore-database.sh "$archive" "$trusted_sha256" /srv/gb-drill
```

The tool verifies the digest and decrypts the full archive before starting PostgreSQL. It ignores inherited PostgreSQL settings, initializes a new Unix-socket-only cluster, restores in one transaction, prints aggregate counts and stops it. It cannot target an existing database. The private directory contains recovered data even after shutdown. Owner mappings and privileges are intentionally skipped in this isolated copy. Never expose it to clients. If a hosted extension or role is missing, stop and resolve the dependency in isolation. Do not ignore restore errors.

For inspection, set `cluster` to the new path printed by the script, then run the following in a clean shell.

```bash
pg_ctl -D "$cluster" -w -l /dev/null start
psql -X -h "$cluster" -U gb_dr_owner -d gb_dr
pg_ctl -D "$cluster" -w -m fast stop
```

Compare counts and published hashes with records from the snapshot window. Check a member's saved items, latest consent and suppression state. Record the archive timestamp, measured recovery time, verifier and discrepancies without row data. Destroy the temporary volume after review, including failed attempts.

For a real incident, freeze writes and pause dispatch first. Rehearse migration into a **fresh** managed project using the provider's supported Auth process. Reconcile post-snapshot deletions, withdrawals and delivered messages before enabling any jobs. Reapply and test roles, grants and RLS, rotate secrets and invalidate sessions, reconfigure storage and schedules, and verify sign-in and catalogue access before controlled cutover.

For a local regression test, run `bash scripts/test/backup-recovery.sh` with PostgreSQL server tools on PATH. It creates disposable keys and clusters, applies migrations and fixtures, checks failure and retention behavior, and compares source and recovery data.
