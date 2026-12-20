# Staging snapshot recovery from Cloudflare

The GrantBase staging dispatcher copies an encrypted application snapshot to a private Cloudflare KV namespace after the [local restore check](staging-operations.md#recovery-boundary) succeeds. This copy covers the same 29 tables. Managed identities, sessions, secrets, infrastructure, and other excluded data require separate recovery plans. Keep a [full database backup](backup-recovery.md) for broader recovery.

## Owner setup

1. Arrange separate, access-controlled escrow of the existing `grantbase_snapshot_v1` passphrase outside Supabase and Cloudflare. The owner should transfer it directly to an approved recovery vault and verify that an authorized operator can recover it on an isolated machine. Never paste it into chat, an issue, a shell command, SQL history, logs or the Worker. A copy of the ciphertext alone cannot recover data after loss of the Supabase project.
2. Bind a dedicated private KV namespace to the staging watchdog as `RECOVERY`. Keep the public watchdog state in its existing separate namespace. Restrict administrative KV reads to recovery operators.
3. Generate an independent 32-byte random signing key in a secure secrets manager and encode it as 64 lowercase hexadecimal characters. Set that value in the GrantBase staging project's Vault as `grantbase_staging_recovery_token` and in the watchdog's encrypted Worker secrets as `RECOVERY_TOKEN`. Keep this key separate from the snapshot passphrase and any alert credentials.
4. Deploy the watchdog with `recovery.mjs`. Apply `db/staging-offsite.sql` between the snapshot and operations scripts in the [deployment order](staging-operations.md#deployment-order), then deploy the dispatcher. For an existing installation, reapply the operations script after installing the offsite script. Retry the backup and inspect the manifest below.

## How to check a copy

The first daily run checks private Storage, then posts only the PGP bytes and signed archive metadata to the fixed staging watchdog endpoint. The Worker accepts a signature within five minutes of issuance, checks the bytes against the expected SHA-256, writes KV and hashes the value read back. PostgreSQL verifies a separate signed receipt before setting `offsite_verified_at`. Every KV entry expires 30 days after snapshot creation, including retries. The endpoint cannot list or return archives.

As project owner, inspect the latest manifest entries in the staging SQL editor.

```sql
select created_at, verified_at, offsite_verified_at, object_name, bytes,
       encode(cipher_hash,'hex') as sha256
from app.recovery_point
order by created_at desc limit 3;
```

Keep a trusted copy of the manifest in the independent recovery vault. Compare the object name, size and hash to the metadata in the private KV namespace. The hash of the downloaded bytes is the final integrity check. A receipt records the initial readback time. It cannot establish that the object remains available after that check.

If the latest local check passed but the receipt is missing, check the KV binding, quotas, clock and signing-key configuration. The scheduled second run at 03:25 UTC retries the same day's missing copy from private Storage. A transient KV visibility delay can require a retry. After correcting a failure, run `select app.enqueue_staging_operation('backup');` and recheck after the request finishes. Staging health reports a backup incident when no snapshot from the past 26 hours has both checks. Rotate both signing secrets together outside the job window and verify a new transfer.

## Independent recovery drill

On a restricted machine, use an authenticated Cloudflare administrative KV export to retrieve the raw binary value under the exact `object_name` in the manifest. Protect the local directory and file permissions. Verify the file's byte count and run `sha256sum` against the archive. Stop on any difference from the trusted manifest. Use the escrowed passphrase with GnuPG's interactive prompt in an isolated environment. Follow the [staging recovery steps](staging-operations.md#recovery-boundary) to validate typed rows, counts, identity mapping and opt-outs before any live repair. Record the date, archive identifier, hash result and drill outcome without including records, credentials or plaintext. Remove drill data under your retention policy.
