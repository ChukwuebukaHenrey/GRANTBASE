# 08 · Taxonomy

> Generated from `db/migrations/0004_seed_taxonomy.sql` by `scripts/gen-taxonomy-doc.sh`. Do not edit by hand: change the migration (add a new migration for changes after launch) and regenerate.

Rules that apply to every list:

- Codes are permanent. A code is never renamed or reused, because saved filters, URLs and analytics reference it. To retire one, stop offering it in the editor and leave existing rows alone.
- Labels are display copy and may change at any time.
- A programme has 1 to 5 disciplines (DB check). `general` means "open to any field" and matches every discipline filter.
- The public site shows a discipline in filters only if it has at least 15 live listings, or 3 added in the last 14 days (`disciplineVisible` in `packages/catalogue`). This stops empty-looking categories at launch.
- Empty `levels` or `eligible_states` on a cycle means "no restriction", never "unknown". Unknown eligibility is expressed in the eligibility rule (docs/06-eligibility.md), not by leaving a field empty.

## Disciplines (17)

| Code | Label | Parent |
|---|---|---|
| `general` | Open to all disciplines |  |
| `medicine_health` | Medicine and health |  |
| `law` | Law and legal studies |  |
| `engineering` | Engineering |  |
| `computing` | Software and computing |  |
| `ai_data` | AI and data science |  |
| `web3` | Web3 and blockchain |  |
| `business` | Business, finance and entrepreneurship |  |
| `agriculture` | Agriculture and food |  |
| `sciences` | Natural sciences |  |
| `environment` | Environment and climate |  |
| `education` | Education |  |
| `social_sciences` | Social sciences and policy |  |
| `arts_design` | Arts, design and media |  |
| `humanities` | Humanities and languages |  |
| `development` | Social impact and development |  |
| `vocational` | Vocational trades and artisans |  |

## Opportunity types (18)

| Code | Label |
|---|---|
| `scholarship` | Scholarship |
| `fellowship` | Fellowship |
| `internship` | Internship |
| `siwes` | SIWES / industrial training |
| `graduate_programme` | Graduate programme |
| `job` | Job |
| `grant` | Grant |
| `competition` | Competition |
| `hackathon` | Hackathon |
| `conference` | Conference |
| `training` | Training |
| `bootcamp` | Bootcamp |
| `award` | Award |
| `exchange` | Exchange programme |
| `research` | Research position |
| `accelerator` | Accelerator / incubator |
| `volunteer` | Volunteering |
| `other` | Other |

## Study levels (17)

Ordered from earliest to latest. `any` matches every level filter.

| Order | Code | Label |
|---|---|---|
| 10 | `secondary` | Secondary school |
| 15 | `pre_university` | Awaiting university admission |
| 20 | `100L` | 100 level |
| 30 | `200L` | 200 level |
| 40 | `300L` | 300 level |
| 50 | `400L` | 400 level |
| 60 | `500L` | 500 level |
| 70 | `600L` | 600 level |
| 75 | `final_year` | Final year |
| 80 | `graduate` | Graduate |
| 85 | `nysc` | NYSC corps member |
| 90 | `masters` | Master's |
| 100 | `phd` | PhD |
| 110 | `postdoc` | Postdoctoral |
| 120 | `early_career` | Early-career professional |
| 130 | `professional` | Experienced professional |
| 999 | `any` | Any level |

## Nigerian states (37: 36 states + FCT)

Codes are ISO 3166-2:NG without the `NG-` prefix. Zones are the six geopolitical zones, used for regional filters.

| Code | State | Zone |
|---|---|---|
| `BE` | Benue | North Central |
| `FC` | Federal Capital Territory | North Central |
| `KO` | Kogi | North Central |
| `KW` | Kwara | North Central |
| `NA` | Nasarawa | North Central |
| `NI` | Niger | North Central |
| `PL` | Plateau | North Central |
| `AD` | Adamawa | North East |
| `BA` | Bauchi | North East |
| `BO` | Borno | North East |
| `GO` | Gombe | North East |
| `TA` | Taraba | North East |
| `YO` | Yobe | North East |
| `JI` | Jigawa | North West |
| `KD` | Kaduna | North West |
| `KN` | Kano | North West |
| `KT` | Katsina | North West |
| `KE` | Kebbi | North West |
| `SO` | Sokoto | North West |
| `ZA` | Zamfara | North West |
| `AB` | Abia | South East |
| `AN` | Anambra | South East |
| `EB` | Ebonyi | South East |
| `EN` | Enugu | South East |
| `IM` | Imo | South East |
| `AK` | Akwa Ibom | South South |
| `BY` | Bayelsa | South South |
| `CR` | Cross River | South South |
| `DE` | Delta | South South |
| `ED` | Edo | South South |
| `RI` | Rivers | South South |
| `EK` | Ekiti | South West |
| `LA` | Lagos | South West |
| `OG` | Ogun | South West |
| `ON` | Ondo | South West |
| `OS` | Osun | South West |
| `OY` | Oyo | South West |
