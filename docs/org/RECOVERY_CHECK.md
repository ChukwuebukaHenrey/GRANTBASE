# Staging recovery check · 21 December 2026

**The latest staging snapshot passed both scheduled checks. An independent restore of a real hosted archive remains open.**

| Evidence | Result |
| --- | --- |
| Staging manifest at 03:26 UTC | The latest snapshot was created at 03:05:03 UTC. Private Storage verification and the signed Cloudflare KV readback were recorded at 03:05:05 UTC. It covered 29 tables and 5,401 records in 220,908 encrypted bytes. Two snapshots had both checks within 26 hours. There were zero open backup incidents. |
| Isolated staging-format drill | The staging exporter encrypted 765 synthetic records. GnuPG decrypted the file after byte count and SHA-256 matched its manifest. A second local database reconstructed all 29 typed row sets and matched the source counts and content for every table. The 8.9 seconds measured include fixture setup and cover this small synthetic dataset only. |
| Independent PostgreSQL archive drill | A fresh socket-only cluster recovered 4 synthetic identities, 4 members, 4 cycles, 5 publications, 3 visible listings, 5 consent entries and 1,009 outbox entries. Added checks matched the members, saved items, consents, suppression records and marketing opt-outs by content. The source stayed unchanged. |

## Owner drill with a hosted archive

1. Obtain the trusted manifest for the selected staging snapshot, including timestamp, object name, byte count, SHA-256, relation count and record count. An authorized operator needs private KV read access and an independently escrowed copy of the matching snapshot passphrase. The offsite readback confirms availability at the time of the receipt.
2. Download the raw KV value into a private directory on an isolated encrypted recovery volume. Compare both the byte count and SHA-256 against the manifest. Disconnect network access and decrypt with GnuPG's interactive prompt. Keep recovered data and the passphrase out of chat, tickets and logs.
3. Reconstruct the 29 allowlisted tables as isolated typed row sets using the schema in effect at capture. Compare per-table counts and contents with snapshot-window evidence. Normalize timestamps to the same time zone when comparing serialized rows. Verify identity mappings, saved items, consent withdrawals and opt-outs. Keep dispatch and schedules disabled.
4. Record the archive identifier, elapsed time, checks, discrepancies and operator sign-off. Destroy the disposable recovery volume. For a full service recovery, separately establish a compatible backup of managed Auth, roles and grants, storage, configuration and the other excluded data. Reconcile post-snapshot changes before any cutover.

The two drills above used generated local data and disposable keys. The hosted check read aggregate manifest and incident metadata. Independent key retrieval, current KV download and hosted data reconciliation still require the owner drill.

[Staging offsite procedure](../staging-offsite.md) · [Snapshot coverage](../staging-operations.md#recovery-boundary) · [Independent PostgreSQL archive procedure](../backup-recovery.md)
