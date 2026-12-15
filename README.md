<img align="right" src=".github/icon.svg" width="84" height="84" alt="A briefcase with a bright four-point clasp">

# Linear Jobs (`linear-job-oss`)

[Contributing](CONTRIBUTING.md) · [Support](SUPPORT.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)

## Licensing

The [Business Source License 1.1](LICENSE) (`BUSL-1.1`) covers the [designated application code](LICENSE-MAP.md#application-code). It permits copying, modification, redistribution and non-production use. The production grant covers personal, noncommercial study and closed, no-fee courses at nonprofit educational institutions for their students and teaching staff. For other production uses, including a competing hosted service, you need [separate permission](COMMERCIAL-LICENSE.md) unless you already hold the necessary rights.

Each covered version becomes available under [GNU AGPL version 3 only](LICENSE-AGPL) on December 15, 2030 or the fourth anniversary of its first public BSL distribution, whichever comes first. Until then the covered code is source available. [Canvas](LICENSE-CANVAS.md), separate packages, content, artwork, [marks](TRADEMARKS.md) and [third-party materials](ATTRIBUTIONS.md) have their own terms. [Earlier grants](LICENSE-MAP.md#earlier-grants) remain in effect.

See [NOTICE](NOTICE), the [contributor agreement](CLA.md) and the [source release checklist](RELEASE_CHECKLIST.md).

## Overview

Standalone sibling suite repository for LinearBits Jobs, Résumés Studio, AI Apply, Writing Kit, Market & Salaries, Work Search Log, and Employer Hiring — cleanly decoupled from the core `linear-bits-oss` platform and injected back into the enterprise application via a minimal Go contract and Vite/TypeScript overlay.

## Release and deployment

The December 15, 2026 private prerelease predates the BSL terms. Check the license map at the exact revision you use. The web app, admin console and API ship with the LinearBits host. To identify the live Jobs version, look up `linear-job-oss` in `.github/workspace-revisions.json` at the deployed host commit. See the [host deployment guide](https://github.com/LinearBits/linear-bits-oss/blob/main/docs/DEPLOYMENT.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `docs/ARCHITECTURE.md` | Canonical Jobs design reference: eligibility rules, ingest, résumés, AI Apply, Telegram, MCP/OAuth and the Jobs design system |
| `backend/` | Standalone Go module (`github.com/LinearBits/linear-job`) implementing `github.com/LinearBits/linear-bits/shared/jobcontract.Runtime` and self-registering via `jobcontract.RegisterProvider` in `init()`. |
| `backend/db/sqlc/queries/` | sqlc query definitions (`jobtrace*.sql`, `company_registry.sql`, `resumes.sql`) compiled against the canonical migrations in `../linear-bits-oss/backend/db/migrations/` into `backend/internal/jobdb/postgres/`. Every query needs a production caller: `scripts/check-sqlc-unused.mjs` (`make sqlc-unused`, part of `make arch`) fails on one that has none. |
| `web/apps/jobs/` | Sealed Jobs React/Vite surface (`@jobs/*`, entrypoint `JobsApp.tsx` and `shell/legal/JobsPublicPage.tsx`). |
| `web/jobsPlatform/` | Jobs operator admin console (`@jobs-platform/*`, entrypoint `JobsPlatformConsole.tsx`), rendered inside the host Admin console via `JobsAdminHostProvider`. |
| `web/modules/career/career-jobs/` | `@linearbits/sdk` module manifest (`module.ts`) discovered automatically by `linear-bits-oss/web`. |

## Host contract and workspace dependencies

Clone both repositories with their workspace directory names. For the full app, clone [ERP](https://github.com/LinearBits/linear-erp-oss) into `linear-erp-oss` beside them.

```bash
git clone https://github.com/LinearBits/linear-bits-oss.git
git clone https://github.com/LinearBits/linear-job-oss.git
cd linear-job-oss
make check
```

For a Jobs-only frontend, run `make -C ../linear-bits-oss LINEARBITS_PROFILE=oss install` before the web checks. The Go build in this repository uses the host's shared module directly.

- **Go contract:** `github.com/LinearBits/linear-bits/shared/jobcontract` (resolved locally via `replace => ../../linear-bits-oss/backend/shared` in `backend/go.mod`).
- **Database schema:** canonical SQL migrations live in `../linear-bits-oss/backend/db/migrations/` (`006_jobs_and_resumes.sql` and subsequent timestamped migrations).
- **Web host seams:** `@jobs/*` imports `@/*`, `@linearbits/design`, `@linearbits/shared`, and `@linearbits/sdk` from the host `linear-bits-oss/web` workspace.
- **Web architecture gate:** `node scripts/check-arch.mjs` (`make web-arch`) is `runSuiteArchGate` from `@linearbits/arch-tools` (`./suite-gate`), loaded through the package's export map in `../linear-bits-oss/packages/arch-tools`. It supplies the import graph, zero-cycle check, file-size ratchet and frozen host-import ratchet. Only the Jobs layer rules, the `scripts/fileSizeRatchet.mjs` ceilings and the `scripts/hostImportBaseline.json` allowlist of older `@/components`, `@/store`, `@/surfaces`, `@/hooks` and `@/content` imports live here; `node scripts/check-arch.mjs --prune-frozen-imports` drops entries you have removed, and the baseline never grows.

## Injecting `linear-job-oss` into `linear-bits-oss`

### Backend (Go)

1. Point `github.com/LinearBits/linear-job` at this checkout in `linear-bits-oss/backend/go.mod`:
   ```go
   replace github.com/LinearBits/linear-job => ../../linear-job-oss/backend
   ```
2. Build with the opt-in `jobs_embedded` build tag:
   ```bash
   GOWORK=off go -C backend build -tags "erp_embedded ext_study_journal jobs_embedded" ./cmd/server
   ```
   Without `-tags jobs_embedded` (or with `-tags no_jobs`), `linear-bits-oss/backend` builds cleanly without depending on `linear-job-oss`. Control runtime mounting with `JOBS_ENABLED=auto|true|false`.

### Frontend (Vite / TypeScript)

`linear-bits-oss/web` automatically resolves `@jobs/*` to `../../linear-job-oss/web/apps/jobs/*`, `@jobs-platform/*` to `../../linear-job-oss/web/jobsPlatform/*`, and loads `../../linear-job-oss/web/modules/career/career-jobs/module.ts` when this sibling repository is present. When absent, `linear-bits-oss/web` falls back to `src/lib/jobsPlatform/unavailableJobs/`. Production builds enforce presence via `LINEARBITS_REQUIRE_JOBS_SOURCE=1`.

## Location services

To show a place name for **Near me**, set `JOBS_BIGDATACLOUD_API_KEY` in the Go server’s environment using a key authorized for BigDataCloud’s [server API](https://www.bigdatacloud.com/docs/reverse-geocoding/reverse-geocode-to-city-api). Leave it unset to keep the coordinates-only radius search without sending device coordinates to BigDataCloud. Keep provider keys out of the frontend and source control.

Job coordinates and place suggestions use a separate forward geocoder. The default Open-Meteo endpoint permits noncommercial use only. For a commercial deployment, set `JOBS_GEOCODER_URL` and `JOBS_GEOCODER_API_KEY` for an authorized service or set `JOBS_GEOCODER=off` to disable forward lookups. See [location service terms](ATTRIBUTIONS.md#location-services).

## Verification

```bash
# Backend vet, unit tests, and build
make backend-vet
make backend-test
make backend-build

# Regenerate sqlc queries against ../linear-bits-oss/backend/db/migrations
sqlc generate -f backend/sqlc.yaml

# Frontend Jobs test suite from the root of this checkout
npm --prefix ../linear-bits-oss/web run test:jobs
```

### Integration tests

Run `make test-feeds` to check 11 job feeds and two applicant tracking
systems without provider accounts. It uses the sibling host checkout, Node,
OpenSSL, Go and native PostgreSQL 18. Set `LINEAR_TEST_POSTGRES_BIN` to
the PostgreSQL binary directory if needed. The test starts a temporary
loopback cluster, routes requests to local fixtures and verifies two poll
cycles against the migrated database. It checks that each job stays active
and keeps its identity. It does not measure provider availability.

Use the [host migration tool](https://github.com/LinearBits/linear-bits-oss/blob/main/docs/TESTING.md)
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
WORK_SEARCH_FORMS_DIR=/absolute/path/to/blank-forms npm --prefix ../linear-bits-oss/web run test:jobs
```
