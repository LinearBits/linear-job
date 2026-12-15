# Linear Jobs license map

Linear Bits LLC operates LinearBits. See [NOTICE](NOTICE) for attribution and existing AGPL section 7 notices.

## Application code

[BUSL-1.1](LICENSE) covers this version of the first-party application software that Linear Bits LLC has authority to license. The application includes the Go API, ingest, matching, AI Apply and résumé services in `backend/` and the client, career module and operator console in `web/`, including premium features. The separate extension and worker are outside this grant.

Exclude [Canvas](#canvas), separately licensed files and packages, creative and educational content, data, brand assets, third-party material and contributions for which the licensor lacks the necessary rights. Apply those materials’ own terms, including any applicable terms for embedded or generated material. Where rights are unresolved, obtain clearance before distribution.

The additional production permission is limited to personal noncommercial study and the specified no-fee nonprofit classes. Other production uses require independent permission before conversion. For each version the change to [AGPL-3.0-only](LICENSE-AGPL) occurs on the earlier of December 15, 2030 and four years from first public distribution of that version under BSL. See [commercial licensing](COMMERCIAL-LICENSE.md) and [earlier grants](#earlier-grants).

## Canvas

The [Canvas license](LICENSE-CANVAS.md) applies to the first-party material in these paths. The license identifier is `LicenseRef-LinearBits-Canvas`. Paths are case sensitive and relative to the repository root. A trailing slash includes descendants and an asterisk matches within one path segment. File-specific licenses, third-party rights and prior grants remain in effect.

| License | Feature | Paths |
| --- | --- | --- |
| Canvas | Interactive résumé layout editor and inspector | `web/apps/jobs/shell/resumes/customize/*Canvas*` |

The Canvas license grants no AGPL exception. For a combined edition, review [commercial licensing](COMMERCIAL-LICENSE.md) and obtain separate rights for every affected component. An AGPL-only build must exclude proprietary code unless independent rights allow its release under the AGPL.

## Other components

| Material | License |
| --- | --- |
| First-party application, including AI drafting, résumé optimization, orchestration, queue, credits, ranking, feeds, alerts and market intelligence, subject to the exceptions above | [BUSL-1.1](LICENSE) |
| Independent [build tools](scripts/) outside the application | [AGPL-3.0-or-later](LICENSE-AGPL) |
| Separately licensed components, content and artwork | Their respective license notices |
| LinearBits and Linear Jobs names, logos and icons | All rights reserved. See the [trademark policy](TRADEMARKS.md). |
| State-agency forms, job postings and third-party source, npm and Go dependencies | Their respective terms. See [third-party notices](ATTRIBUTIONS.md). |

The Job Companion extension and AI Apply worker retain their own grants. Hosted services, job feeds, applicant records, forms and [location services](ATTRIBUTIONS.md#location-services) require separate access or permissions. A file or component with its own license retains that grant. Earlier permissions remain in effect.

The [Go](backend/internal/jobai/LICENSE) and [web](web/apps/jobs/shell/apply/ai-apply/LICENSE) notices refer to files above their source trees. For a standalone copy, preserve this map, the full [BSL](LICENSE), [AGPL](LICENSE-AGPL), [NOTICE](NOTICE), [attributions](ATTRIBUTIONS.md) and applicable component notices, including [Canvas terms](LICENSE-CANVAS.md) for the designated editor. Keep the directory layout so that the references resolve.

See [commercial licensing](COMMERCIAL-LICENSE.md) for separate agreements and the [Contributor Assignment Agreement](CLA.md) for contributions.

## Earlier grants

The [initial license map](https://github.com/LinearBits/linear-job-oss/blob/cc0b02e1ca4997b5e4ef056f0c4f9a572ae98a09/LICENSE-MAP.md) included Canvas under AGPL-3.0-or-later. The [pre-BSL map](https://github.com/LinearBits/linear-job-oss/blob/f3b13685b930108701e39dd68dcd897d9bb6c221/LICENSE-MAP.md) records later exceptions. All four résumé Canvas source files in the pre-BSL revision were byte-identical to the initial revision. These references identify revisions in the original repository and may require access. Anyone who received material under an earlier grant keeps those rights subject to its conditions. Check the exact material, version and notice. A new label does not cancel earlier permissions or extend them to new code.

Job Companion uses snapshots of the [policy rules](backend/jobs/policyrules/rules.json) and [reference cases](backend/jobs/policyrules/testdata/policy_golden.json). The copies from [the pre-BSL revision](https://github.com/LinearBits/linear-job-oss/tree/f3b13685b930108701e39dd68dcd897d9bb6c221/backend/jobs/policyrules) retain their AGPL-3.0-or-later grant. Verify the source revision and applicable permissions before refreshing either file.

The [AGPL text](LICENSE-AGPL) serves two purposes. Existing AGPL-3.0-or-later components retain the option to use a later version and the applicable [section 7 notices](NOTICE). BSL conversion grants AGPL-3.0-only for the covered version. The earlier attribution terms do not attach by default to that conversion.
