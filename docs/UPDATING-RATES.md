# Updating rates

All tariff and tax values are data, validated with zod when the app loads. A wrong file fails the
tests and the build instead of silently producing numbers.

| File | Contents |
|---|---|
| `src/rules/tariffs.json` | ETV DGB/GVP hourly tables (one entry per valid-from date) with `firstPossibleTermination`, TV BZ Chemie steps, IGBCE Chemie Berlin West table |
| `src/rules/s3b.json` | § 3b EStG tax-free caps and the Grundlohn cap |
| `src/rules/holidays.json` | Public holidays per state (fixed dates and Easter offsets) |

Each table carries `source` (where the value comes from), `sourceUrl` (the exact public URL),
`asOf` (date checked) and `verified` (`false` shows an "unconfirmed" badge in the UI). A table with
`verified: true` must have an `https://` `sourceUrl`; the app refuses to load the file otherwise.

Checked on 2026-12-29 (SL-32), public sources only:

| Table | Result | Public source |
|---|---|---|
| ETV DGB/GVP, tables from 01.01.2026, 01.09.2026 and 01.04.2027 | all 30 rates confirmed, none changed | https://www.dgb.de/fileadmin/download_center/Uploads/2025-09-12_Entgelttarifvertrag_DGB-GVP_ab_01012026.pdf |
| ETV first possible termination, 30.09.2027 (§ 5) | stored as `firstPossibleTermination` | same DGB PDF |
| TV BZ Chemie steps | all 18 percentages confirmed, now verified | https://igbce.de/igbce/leiharbeit and the GVP text https://a.storyblok.com/f/196836/x/ff71731ba0/2024-11-14_gvp_tv_bz_chemie_2024.pdf |
| IGBCE Chemie Berlin West from 01.01.2027 | +2.1 % confirmed; the amounts were not found in a public IGBCE publication, so they stay unconfirmed | https://igbce.de/resource/blob/271258/cd90e4ecdf33340526a5ec915a03b209/20260325-tarifinfo-data.pdf |
| § 3b EStG caps and § 1 SvEV 25 EUR | confirmed, none changed | https://www.gesetze-im-internet.de/estg/__3b.html and https://www.gesetze-im-internet.de/svev/__1.html |

From October 2027 (the month after `firstPossibleTermination`) the Pay page and the Data page say
that the rate shown is the last known tariff rate and should be checked against a newer agreement.
The calculation does not change. When a newer ETV is published, add its table and update
`firstPossibleTermination`.

To add a new ETV table: append an entry with its `validFrom` date; the app picks the table valid
for each shift date. Do not edit old tables, so past months still compute as they were paid.

Then: `npm test`, bump `version` in `package.json`, add a line to `CHANGELOG.md`, deploy.
Stored user data is not touched; if the stored data shape changes, raise `SCHEMA_VERSION` in
`src/lib/model.ts` and add a migration to `MIGRATIONS` in `src/lib/storage.ts` (never wipe data).
