# ![Linear Jobs](docs/showcase/cover.svg)

**Zero-Crawl Career OS & Browser-Native Scout.** Open live ATS boards directly from the static 2,325-employer Company Radar, capture roles via URL/JD or Job Companion, model total compensation in the Offer & Comp Lab, and run Assisted AI Apply, Résumé Studio, Apply Inbox, and interview prep in one workspace.

[**Compare salaries**](https://linearbits.com/jobs/market/salaries) · [Features](#features) · [First contribution](#first-contribution) · [Run locally](#host-contract-and-workspace-dependencies)

<a href="https://linearbits.com/jobs/market/salaries">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/narrow.png">
    <img src="docs/showcase/salary.png" alt="Linear Jobs salary explorer with role medians, supporting job counts and a salary comparison slider" width="100%">
  </picture>
</a>

## Features

- <img src="docs/showcase/search.svg" width="22" height="22" alt=""> **Scout & capture roles directly.** Pin target companies on the client-side Company Radar (2,325 tech employers), open live ATS boards, or paste any job URL/JD into your pipeline.
- <img src="docs/showcase/file.svg" width="22" height="22" alt=""> **Prepare & submit applications.** Parse a résumé, tailor versions, keep cover letters and reusable templates in the Writing Kit, and queue saved roles with Assisted AI Apply.
- <img src="docs/showcase/briefcase.svg" width="22" height="22" alt=""> **Stay organized.** Follow applications, Apply Inbox updates, interviews, offers, and contacts in the pipeline.
- <img src="docs/showcase/chart.svg" width="22" height="22" alt=""> **Model offers & pay bands.** Compare total compensation (base, bonus, equity, PTO) against static quarterly BLS/H-1B official reference bands with zero crawling cost.

<a href="docs/showcase/workflow.svg">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/steps.svg">
    <img src="docs/showcase/workflow.svg" alt="Find a role → Tailor a résumé → Track interviews" width="100%">
  </picture>
</a>

<details>
<summary><strong>Discovery and application tools</strong></summary>

- Search companies and listings, save a search and revisit recently viewed roles. Review matches against a résumé and check whether a listing still accepts applications.
- Keep an application profile, reusable answers, job-specific kits and letter templates. Review the selected documents before applying.
- Connect [Job Companion](https://github.com/LinearBits/linear-browser-extension) for posting capture and form filling. Assisted applications and AI Apply depend on configured services and account access.

</details>

<details>
<summary><strong>Pipeline, interviews and work records</strong></summary>

- Track stages and messages, schedule interviews, practice with mock interviews and organize networking contacts.
- Record activity in the Work Search Log and generate supported forms when the optional templates are installed.
- Review previous submissions even after applications close. The [eligibility rules](docs/ARCHITECTURE.md) explain how the platform handles old and unavailable listings.

</details>

<details>
<summary><strong>Employer and operator tools</strong></summary>

- Use the hiring workspace for employer-side recruiting and applicant tracking integrations.
- Manage sources and ingestion through the [operator console](web/jobsPlatform). The [architecture guide](docs/ARCHITECTURE.md) covers location services, alerts and authorization for integrations.

</details>

<details>
<summary><strong>See job search and filters</strong></summary>

[Job search](https://linearbits.com/jobs/search) lets you narrow the list by location, work mode, posting date and employment type. Listings change over time.

![Job search lets you narrow the list by location, work mode, posting date and employment type. Listings change over time.](docs/showcase/joblist.png)

</details>

## First contribution

Pick a link from Learn into Jobs. Compare its destination with the [route table](web/apps/jobs/jobsPaths.ts), then add a small example to the [routing test](web/apps/jobs/jobsPaths.test.ts). Use a fictional role and company. With the [host checkout](#host-contract-and-workspace-dependencies) installed, run this from `linear-job`.

```sh
npm --prefix ../linear-bits/web run test:jobs -- jobsPaths.test.ts
```

[Contributing](CONTRIBUTING.md) · [Open an issue](https://github.com/LinearBits/linear-job/issues/new/choose) · [Support](SUPPORT.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [License map](LICENSE-MAP.md)

<details>
<summary><strong>Setup help</strong></summary>

For an empty local catalog, set `VITE_JOBS_DEMO_DATA=1` in the host development environment. See the [community setup](https://github.com/LinearBits/linear-bits/blob/main/docs/DEVELOPMENT.md#standalone-contributor-setup) for sample data and prerequisites.

</details>

## Overview

Standalone sibling suite repository for LinearBits Career OS — Company Radar, Direct URL/JD Intake, Résumé Studio, Assisted AI Apply, Apply Inbox, Writing Kit, Offer & Comp Lab, Work Search Log, and Employer Hiring — cleanly decoupled from the core `linear-bits` platform and injected back into the enterprise application via a minimal Go contract and Vite/TypeScript overlay. Zero central job-board crawling or embedding pipelines run on the server.

## Release and deployment

Check the license map at the exact revision you use. The web app, admin console and API ship with the LinearBits host. To identify the live Jobs version, look up `linear-job` in `.github/workspace-revisions.json` at the deployed host commit. See the [host deployment guide](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `docs/ARCHITECTURE.md` | Canonical Jobs design reference: eligibility rules, ingest, résumés, AI Apply, Telegram, MCP/OAuth and the Jobs design system |
| `backend/` | Standalone Go module (`github.com/LinearBits/linear-job`) implementing `github.com/LinearBits/linear-bits/shared/jobcontract.Runtime` and self-registering via `jobcontract.RegisterProvider` in `init()`. |
| `backend/db/sqlc/queries/` | sqlc query definitions (`jobtrace*.sql`, `resumes.sql`) compiled against the canonical migrations in `../linear-bits/backend/db/migrations/` into `backend/internal/jobdb/postgres/`. Every query needs a production caller: `scripts/check-sqlc-unused.mjs` (`make sqlc-unused`, part of `make arch`) fails on one that has none. |
| `web/apps/jobs/` | Sealed Jobs React/Vite surface (`@jobs/*`, entrypoint `JobsApp.tsx` and `shell/legal/JobsPublicPage.tsx`). |
| `web/jobsPlatform/` | Jobs operator admin console (`@jobs-platform/*`, entrypoint `JobsPlatformConsole.tsx`), rendered inside the host Admin console via `JobsAdminHostProvider`. |
| `web/modules/career/career-jobs/` | `@linearbits/sdk` module manifest (`module.ts`) discovered automatically by `linear-bits/web`. |

## Host contract and workspace dependencies

Clone both repositories with their workspace directory names. For the full app, clone [ERP](https://github.com/LinearBits/linear-erp) into `linear-erp` beside them.

```bash
git clone https://github.com/LinearBits/linear-bits.git
git clone https://github.com/LinearBits/linear-job.git
cd linear-job
make check
```

For a Jobs-only frontend, run `make -C ../linear-bits LINEARBITS_PROFILE=oss install` before the web checks. The Go build in this repository uses the host's shared module directly.

- **Go contract:** `github.com/LinearBits/linear-bits/shared/jobcontract` (resolved locally via `replace => ../../linear-bits/backend/shared` in `backend/go.mod`).
- **Database schema:** canonical SQL migrations live in `../linear-bits/backend/db/migrations/` (`006_jobs_and_resumes.sql` and subsequent timestamped migrations).
- **Web host seams:** `@jobs/*` imports `@/*`, `@linearbits/design`, `@linearbits/shared`, and `@linearbits/sdk` from the host `linear-bits/web` workspace.
- **Web architecture gate:** `node scripts/check-arch.mjs` (`make web-arch`) is `runSuiteArchGate` from `@linearbits/arch-tools` (`./suite-gate`), loaded through the package's export map in `../linear-bits/packages/arch-tools`. It supplies the import graph, zero-cycle check, file-size ratchet and frozen host-import ratchet. Only the Jobs layer rules, the `scripts/fileSizeRatchet.mjs` ceilings and the `scripts/hostImportBaseline.json` allowlist of older `@/components`, `@/store`, `@/surfaces`, `@/hooks` and `@/content` imports live here; `node scripts/check-arch.mjs --prune-frozen-imports` drops entries you have removed, and the baseline never grows.

## Injecting `linear-job` into `linear-bits`

### Backend (Go)

1. Point `github.com/LinearBits/linear-job` at this checkout in `linear-bits/backend/go.mod`:
   ```go
   replace github.com/LinearBits/linear-job => ../../linear-job/backend
   ```
2. Build with the opt-in `jobs_embedded` build tag:
   ```bash
   GOWORK=off go -C backend build -tags "erp_embedded ext_study_journal jobs_embedded" ./cmd/server
   ```
   Without `-tags jobs_embedded` (or with `-tags no_jobs`), `linear-bits/backend` builds cleanly without depending on `linear-job`. Control runtime mounting with `JOBS_ENABLED=auto|true|false`.

### Frontend (Vite / TypeScript)

`linear-bits/web` automatically resolves `@jobs/*` to `../../linear-job/web/apps/jobs/*`, `@jobs-platform/*` to `../../linear-job/web/jobsPlatform/*`, and loads `../../linear-job/web/modules/career/career-jobs/module.ts` when this sibling repository is present. When absent, `linear-bits/web` falls back to `src/lib/jobsPlatform/unavailableJobs/`. Production builds enforce presence via `LINEARBITS_REQUIRE_JOBS_SOURCE=1`.

## Location services

To show a place name for **Near me**, set `JOBS_BIGDATACLOUD_API_KEY` in the Go server’s environment using a key authorized for BigDataCloud’s [server API](https://www.bigdatacloud.com/docs/reverse-geocoding/reverse-geocode-to-city-api). Leave it unset to keep the coordinates-only radius search without sending device coordinates to BigDataCloud. Keep provider keys out of the frontend and source control.

Job coordinates and place suggestions use a separate forward geocoder. The default Open-Meteo endpoint permits noncommercial use only. For a commercial deployment, set `JOBS_GEOCODER_URL` and `JOBS_GEOCODER_API_KEY` for an authorized service or set `JOBS_GEOCODER=off` to disable forward lookups. See [location service terms](ATTRIBUTIONS.md#location-services).

## Verification

```bash
# Backend vet, unit tests, and build
make backend-vet
make backend-test
make backend-build

# Regenerate sqlc queries against ../linear-bits/backend/db/migrations
sqlc generate -f backend/sqlc.yaml

# Frontend Jobs test suite from the root of this checkout
npm --prefix ../linear-bits/web run test:jobs
```

### Integration tests

Run `make test-feeds` to check 11 job feeds and two applicant tracking
systems without provider accounts. It uses the sibling host checkout, Node,
OpenSSL, Go and native PostgreSQL 18. Set `LINEAR_TEST_POSTGRES_BIN` to
the PostgreSQL binary directory if needed. The test starts a temporary
loopback cluster, routes requests to local fixtures and verifies two poll
cycles against the migrated database. It checks that each job stays active
and keeps its identity. It does not measure provider availability.

Use the [host migration tool](https://github.com/LinearBits/linear-bits/blob/main/docs/TESTING.md)
to prepare a disposable PostgreSQL database named `linear_learn_audit_test`
on loopback. The tests write and erase data. Point `TEST_DATABASE_URL` at
that database and `JOBTRACE_WRITE_COST_TEST_DATABASE_URL` at a second,
empty loopback database named `linear_pad_cost_test_jobs`.

```bash
GOWORK=off go -C backend test -tags=integration -count=1 -p=1 ./...
```

Live feed checks are separate. Set `LIVE_JOB_SOURCE_TEST=1` only when
you intend to contact providers. A live poll writes results to the
disposable database. Some providers require credentials. Keep them out
of the checkout.

### Optional work search forms

This checkout uses generic PDF and CSV exports by default. Tests for [state-agency forms](ATTRIBUTIONS.md) use optional blank PDFs. To run those assertions, point `WORK_SEARCH_FORMS_DIR` at a local folder containing the 20 blank PDFs named in [templateAssets.ts](web/apps/jobs/shell/hub/workSearch/forms/templateAssets.ts). A missing file in that folder fails the tests. This variable only affects tests. Keep templates outside the checkout and never use completed forms.

```bash
WORK_SEARCH_FORMS_DIR=/absolute/path/to/blank-forms npm --prefix ../linear-bits/web run test:jobs
```

## Licensing

The [Business Source License 1.1](LICENSE) (`BUSL-1.1`) covers the [designated application code](LICENSE-MAP.md#application-code). It permits copying, modification, redistribution and non-production use. The production grant covers personal, noncommercial study and closed, no-fee courses at nonprofit educational institutions for their students and teaching staff. For other production uses, including a competing hosted service, you need [separate permission](COMMERCIAL-LICENSE.md) unless you already hold the necessary rights.

Each covered version becomes available under [GNU AGPL version 3 only](LICENSE-AGPL) on December 15, 2030 or the fourth anniversary of its first public BSL distribution, whichever comes first. Until then the covered code is source available. [Canvas](LICENSE-CANVAS.md), separate packages, content, artwork, [marks](TRADEMARKS.md) and [third-party materials](ATTRIBUTIONS.md) have their own terms. [Earlier grants](LICENSE-MAP.md#earlier-grants) remain in effect.

See [NOTICE](NOTICE), the [contributor agreement](CLA.md) and the [source release checklist](RELEASE_CHECKLIST.md).
