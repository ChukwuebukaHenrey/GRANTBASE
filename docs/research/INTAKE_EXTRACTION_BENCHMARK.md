# Telegram intake extraction benchmark

The benchmark measures what the extractor can recover from a fixed notice and when it stops for review. It replays the exact same bytes into PR 19 and the candidate extractor at **29 December 2026, 09:00 UTC**. It uses the private-intake inspection function and a fake transport that can return only the sample URL. It does not call Telegram, the database, any application destination, or a model. These results cover extraction and do not establish source approval, publication readiness in SQL, live URL latency, or cost per publication.

## Selection and rights

The main sample contains eight unmodified official HTML captures, four independently selected notices per split with one scholarship, grant, internship and fellowship in each. The development split uses the standing MEXT and ISTA source reviews and two UK government notices located in a category-specific search. The holdout uses four separate official notices from category-specific searches on the same explicitly licensed government host. We selected notices before scoring and withheld the holdout inputs and baseline details from implementation. The six UK captures test archived rounds, regional exclusions, content outside the visible notice, and multi-opportunity structure. They concentrate the sample on one publishing platform. This sample has no representative claim on opportunity pages at large.

The supplementary sample contains 16 factual reconstructions. These are locally written HTML paragraphs, derived from dates, restrictions, fees, funding and routes already recorded in the 40-record public evidence export. Training covers eight examples selected for distinct routes, date types and cost conditions. We selected two additional cases of each kind for the holdout by ascending SHA-256 of `grantbase-pr19-holdout-v1:` plus programme slug, after excluding training records. These examples test whether the extractor recognizes real facts phrased in new HTML. Navigation, segmentation, on-page completeness, timing and linkage can differ from the publisher's notice. We count these results separately from raw-page performance. The public export fingerprint was `bc1e707317c003a6f68df117bbd9272ecab30109b416cd99f3b663255671450b`.

- The Embassy of Japan's Ministry of Foreign Affairs terms apply Japan's Public Data License 1.0 to covered publisher material, with attribution and exceptions, including third-party content. The exact notice host returned no robots file. We retained its HTML for private evaluation. We did not download the local instruction images or follow its external forms. [Embassy notice](https://www.ng.emb-japan.go.jp/itpr_en/edu.html) · [MOFA Legal Matters](https://www.mofa.go.jp/about/legalmatters.html) · [Public Data License](https://www.digital.go.jp/en/resources/open_data/public_data_license_v1.0)
- ISTA's imprint allows its covered website content to be downloaded and used on attribution terms. Its robots file did not disallow the internship notice path. The saved HTML includes text that differs from the earlier catalogue evidence, so its current salary, prerequisite timing and steps are evaluated against the captured edition. [ISTA internship notice](https://phd.pages.ista.ac.at/scientific-internships/) · [ISTA imprint](https://ist.ac.at/en/imprint/) · [Robots policy](https://phd.pages.ista.ac.at/robots.txt)
- The sampled GOV.UK notices each carry the Open Government Licence footer. Their paths are outside the general exclusions in the host's robots file. Crown copyright text is subject to the licence's attribution and exceptions. We used the publisher's notices and did not retrieve linked forms, partner sites or browser assets. [GOV.UK terms](https://www.gov.uk/help/terms-conditions) · [Open Government Licence](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) · [Robots policy](https://www.gov.uk/robots.txt)
- Other organisers' site expression was absent from the reconstructions. Their prior public evidence supports a factual annotation, with no automated reads of those individual notice pages in this benchmark. Site-specific reuse, collection or availability issues described by the source register still require review before real automation. [Acquisition register](ACQUISITION.md) · [Intake rights review](../telegram-intake.md#rights-review)

All capture and result files containing source content stay outside version control. We recorded source links, licences and fingerprints for provenance. The one-time research used the basic retrieval proxy with an existing account allowance and consumed 34 gross included credits across the search, terms and capture calls. No metered paid request or publishing cost was incurred for the offline benchmark. No source permission was changed. An offline replay substitutes one known page response and establishes no permission for recurring collection or publishing.

## Scoring

A **ready** result returns a high-confidence candidate without editorial intervention. In the actual owner workflow, the candidate still requires SQL checks and human approval. A **partial** result returns a review candidate, which may contain only a title and review flags. A **held** result throws the intake's inspection error. Unexpected failures fail the runner. Reviewer-designated review cases include expired cutoffs, missing fees or required documents, and inapplicable regional or route conditions. Each split was labelled before comparison. There are no gold-ready notices in this convenience sample, so a real-notice false-reject rate is undefined. The existing deterministic test suite separately checks the known-good test notice.

We compare manually annotated opportunity kind, student cutoff and time precision where known, and application fee state. An explicit unknown is scored separately from an affirmative fact. For example, an expired deadline can be captured as historical evidence in a review draft, but it cannot support a ready result. A matched deadline date earns no credit for a mismatched time or role. The runner also records the number of draft steps and the names of fields linked to source lines. Those counts measure what an editor can inspect. Manual comparison is still needed to establish whether each line supports the claim, whether a condition was omitted and whether every step is actionable.

## Reproduce

Use the 29 December working captures and their manifests. Each manifest contains `split`, the UTC `clock`, and `cases`. Each case records an ID, opportunity kind, organiser, official URL, sibling HTML file and SHA-256, input basis, expected disposition and any annotated fields. Capture fingerprints must match before replay. Start with the same checkout and installed dependencies used by the application's Node tests.

```sh
node scripts/test/intake-extraction-benchmark.ts PATH_TO_MANIFEST --draft \
  --implementation PATH_TO_PR19_CHECKOUT/supabase/functions/automation/verified.ts
node scripts/test/intake-extraction-benchmark.ts PATH_TO_MANIFEST --draft
```

The original JavaScript function ignores the additional draft option. Use `--details` when inspecting candidates privately. It can contain licensed source excerpts. The replay masks transport details other than a single successful HTML response and its bytes. It is not a test of DNS, redirects, source registration, portal handoffs or deadline re-check before publication.

## Baseline

The PR 19 source was `fb11d0073e884948bfdbdee8b7a46d98993e866b`, merged as `7abb798eb493b91402c55cc78f6e3208ea14b97c`. All 24 replays were held. On raw HTML, strict type detection and the broad eligibility, exclusions or availability guard were the first failure on five and three notices respectively. On reconstruction, the first failures also included affirmative audience wording and repeated title recognition. A first failure masks any later missing evidence or route blocker.

## Frozen extractor results

The parser was frozen before holdout replay. Each row reports dispositions in ready, partial, held order. A usable review draft needs at least one source-cited action beyond the deadline that names an actor, destination, material or distinct prerequisite supported by the replay input. A title, a suggested reading cue with no specifics, or a reminder to meet the deadline does not meet that threshold.

| Replay input | PR 19 ready / partial / held | Revised ready / partial / held | Proposed steps across drafts | Usable drafts |
| --- | ---: | ---: | ---: | ---: |
| Raw official development | 0 / 0 / 4 | 0 / 4 / 0 | 2 across 1 of 4 | 1 of 4 |
| Raw official holdout | 0 / 0 / 4 | 0 / 4 / 0 | 0 across 0 of 4 | 0 of 4 |
| Factual reconstruction development | 0 / 0 / 8 | 0 / 8 / 0 | 4 across 3 of 8 | 1 of 8 |
| Factual reconstruction holdout | 0 / 0 / 8 | 0 / 8 / 0 | 1 across 1 of 8 | 0 of 8 |

Neither extractor issued a ready result. The revised parser recovered 6 of 7 known audited fields on raw development and 3 of 9 on raw holdout. The three holdout matches were opportunity types. All four raw holdout notices had closed windows. The parser correctly withheld an actionable deadline, but failed to recover the historical cutoffs, and the sample provides no evidence of guide quality for open holdout notices. All 9 audited unknowns on raw HTML stayed unconfirmed. On the reconstructed holdout, the parser recovered 7 of 18 known fields and preserved 9 of 9 unknowns. There were zero conflicts on those scored fields. The reconstruction development set was used for qualitative review without a comparable field score.

ISTA's raw development draft identifies the research group and how to find the scientist's email instructions. It leaves the required materials, rolling schedule and conditional benefit for review. MEXT still needs a human check of application details absent from HTML text. The two GOV.UK training controls preserve historical deadline dates without producing application actions. The reconstructed holdout generated one valid date-only reminder for DESY. It missed the first action and important qualification conditions.

Other draft hints lost information outside the narrow field score. The raw holdout fellowship surfaced a project expense cap without identifying it as a cap for approved costs. The reconstructed holdout dropped the daily unit from the DESY allowance, surfaced Radboud's supplementary award without its dependency, and gave only the floor of a typical Pulitzer award range. A Rufford review hint blurred where a project takes place with an applicant's nationality. These review drafts require source inspection for cost scope, eligibility, route, restrictions and current dates before editorial use. The results support returning an inspectable draft. They do not demonstrate complete application instructions or a real publication success rate.

### Provenance

| Private replay manifest | SHA-256 |
| --- | --- |
| Development reconstruction | `3acd110bdbefe36ab93537fc80c72d1c7f8fe4517630e2e7acaef3d2547edff1` |
| Development official HTML | `689419baf8b7f496517ac9e1ea3a4a819c4956d4dbd726e1bd67f96a996fa96e` |
| Holdout reconstruction | `97546c551b08761008666f41f9d7ac159bb19684d88edf3620a8a6913fa25dcb` |
| Holdout official HTML | `f2eba556c9bc1f4481a3a7176a0f33235fa54ecf34e100cc4f9efc9212ab8bc1` |

The frozen verifier fingerprint was `f9f85776f0b1cc9547f9090c7459cd8160e04057c52d898eabfbb07d951689c3`. Its HTML reader fingerprint was `29d299240a10314b2f05aaadb4087f95ede7d1e3f7c8592aa13dfe1a6b9587d6` and its prose rules fingerprint was `71256be08c71330a8633e7e66c7801a8825051024c04dacbfa05f7429545858d`. A changed capture hash was rejected before text inspection.

| Raw split | Opportunity | Baseline first hold | Official notice |
| --- | --- | --- | --- |
| Development | MEXT teacher training | Type unclear | [Embassy of Japan in Nigeria](https://www.ng.emb-japan.go.jp/itpr_en/edu.html) |
| Development | Scientific internships | Type unclear | [ISTA](https://phd.pages.ista.ac.at/scientific-internships/) |
| Development | Nigeria development funding | Type unclear | [British High Commission Abuja](https://www.gov.uk/government/news/funding-opportunity-for-projects-to-support-development-activity-in-nigeria) |
| Development | DSIT Fellowship | Eligibility, exclusions or availability unclear | [Department for Science, Innovation and Technology](https://www.gov.uk/government/publications/dsit-fellowship-closed-for-applications) |
| Holdout | Chevening in Ghana | Type unclear | [British High Commission Accra](https://www.gov.uk/government/news/applications-for-the-uks-chevening-scholarships-are-now-open) |
| Holdout | Hong Kong project funding | Type unclear | [British Consulate General Hong Kong](https://www.gov.uk/government/news/british-consulate-general-hong-kong-funding-opportunities-2026) |
| Holdout | Lima embassy internship | Eligibility, exclusions or availability unclear | [British Embassy Lima](https://www.gov.uk/government/news/internship-opportunity-at-the-british-embassy-in-lima) |
| Holdout | British Library Fellowship | Eligibility, exclusions or availability unclear | [Foreign, Commonwealth & Development Office](https://www.gov.uk/government/news/chevening-british-library-fellowship-202627-applications-open) |

### Private review suggestions

The separate review-task stage adds source-cited checks to the owner view for partial drafts. It does not make a field authoritative or change the underlying extraction. With the same clock and inputs, the candidate and its disposition, fields and blockers were identical in the runs with and without this stage.

| Replay input | Partial drafts with private suggestions | Total suggestions | Two or more specific actions on distinct source lines, excluding the final deadline | Usable drafts with the suggestions |
| --- | ---: | ---: | ---: | ---: |
| Raw official development | 2 of 4 | 6 | 1 of 4 | 2 of 4 |
| Raw official holdout | 0 of 4 | 0 | 0 of 4 | 0 of 4 |
| Factual reconstruction development | 5 of 8 | 8 | 1 of 8 | 5 of 8 |
| Factual reconstruction holdout | 1 of 8 | 1 | 0 of 8 | 0 of 8 |

The additional raw development evidence is a template and instruction check for MEXT, plus specific ISTA checks for group-specific instructions, start timing and CV format. The stage offered no additional action on the raw holdout and repeated only the date check on the reconstructed holdout. These counts describe suggestions an owner can investigate. They establish neither published application guidance nor a reduction in review time.

```sh
node scripts/test/intake-extraction-benchmark.ts PATH_TO_MANIFEST --draft \
  --review-tasks supabase/functions/automation/review-tasks.ts
```

The review-task helper fingerprint was `6891499898dee4463b6122cfad5111ffdf42211f5b0454b60294ae66b753f7cd`.

## Final replay and owner-workflow controls

The final HTML reader (`f740ad14f0b3bbd9a6a1008adc7228925e9bde08f814c2c823b2880f0894ddc5`) includes footer and navigation text during policy checks. Notice evidence still excludes those regions. All four sample manifests were replayed after that change. Dispositions, reasons, field scores, source-line coverage, action counts and task citations matched the frozen results.

The [isolated Telegram rehearsal](../../scripts/test/intake-browser.mjs) starts with zero registered intake sources. It uses an invented directory and official notice to verify a real database transaction and rendered staging build. A subject confirmation creates the approval card, a temporary error leaves it pending and a changed notice invalidates it. A fresh submission and separate approval produce exactly one version and one build request. The verifier rejects six altered versions before accepting the correct page. The test also checks a sibling paid application, an expired notice, an out-of-scope path, duplicate delivery and revocation. All database changes roll back. The receipt clock is fixed for reproducibility and measures no live latency.

The next useful sample is a separately selected set of currently open, permitted notices with a known eligible Nigerian audience, independently confirmed applicant cutoffs and actionable instructions. Keep the closed controls to measure false accepts. Treat missing real positive coverage as an open release question.

## Source admission is a separate measurement

Running the same eight URLs through the owner queue's URL guard, without storing any of them, gave two admissible URLs and six holds. All six GOV.UK examples share a host whose normalised domain is a public suffix under the existing database rules. GrantBase cannot treat that entire government platform as one verified organiser. MEXT and ISTA cleared URL syntax checks. No recurring source grants were issued. Neither their research licences nor these replays count as an approved chat source.

Five of the government headlines also exposed an overly broad length limit in the URL reader during a later integration check. The extractor scores above were frozen earlier. The final URL guard recognises long lowercase, hyphen-separated headlines while still rejecting opaque identifiers, private paths and public-suffix domains. The end-to-end control covers a fresh, long headline on the approved folder. This adjustment does not grant access to the government host.
