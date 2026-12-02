# Legal drafts — NOT LEGAL ADVICE, NOT FOR PUBLICATION AS-IS

Every file in this folder is a **working draft written by a non-lawyer** to give counsel a concrete starting point. Before launch, a lawyer qualified in Nigeria must review and approve each one. Until then the site may publish them only with the "Draft" banner they carry.

| File | Purpose | Open questions for counsel |
|---|---|---|
| `privacy.md` | Privacy notice (NDPA 2023 s.27-style disclosures; GAID 2025) | Lawful basis for click analytics (legitimate interest assessment needed?); retention of the consent ledger after account deletion; cross-border transfer basis for Supabase/Cloudflare/Brevo hosting; whether the digest may accept under-18 subscribers and with what safeguards; DCPMI classification threshold and when registration/CAR filing becomes due; DPO appointment |
| `terms.md` | Terms of use | Liability cap and exclusion wording enforceable in Nigeria; governing law/venue; account age limit (18+) |
| `advertising-policy.md` | What advertisers can and can't buy; editorial independence | ARCON vetting obligations for digital ads; labelling standard ("Sponsored"); WHT on sponsorship receipts and invoice wording |
| `takedown.md` | Copyright and content takedown process | Whether quoting ≤ 400 characters of a funder's page as evidence is fair dealing under the Copyright Act 2022; response timelines |

Facts the drafts rely on are implemented in code and tested: accounts 18+ (T06a), consent ledger (T21), deletion (T15f–h), retention windows (`retention_purge`), unsubscribe (T12e), no sale of data (no export path exists), sponsored separation (T14b, AT-19).
