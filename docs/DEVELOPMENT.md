# Development

How to set up a checkout, run Linear Jobs inside LinearBits, test it, and fix common setup problems.
Read [ARCHITECTURE.md](ARCHITECTURE.md) before you change behavior and
[CONFIGURATION.md](CONFIGURATION.md) for environment variables.

- [How the repositories fit together](#how-the-repositories-fit-together)
- [Prerequisites](#prerequisites)
- [Clone and check](#clone-and-check)
- [Run the app](#run-the-app)
- [Injecting Jobs into LinearBits](#injecting-jobs-into-linearbits)
- [Make targets](#make-targets)
- [Web tests and type checks](#web-tests-and-type-checks)
- [Chrome workflow checks](#chrome-workflow-checks)
- [Go tests](#go-tests)
- [Architecture checks](#architecture-checks)
- [Database and SQL changes](#database-and-sql-changes)
- [Integration tests](#integration-tests)
- [Work-search form tests](#work-search-form-tests)
- [Continuous integration](#continuous-integration)
- [Shipping a change](#shipping-a-change)
- [Troubleshooting](#troubleshooting)

## How the repositories fit together

Linear Jobs runs both embedded inside the [LinearBits](https://github.com/LinearBits/linear-bits) host and standalone via `backend/cmd/server` and `backend/cmd/migrate` (`backend/Dockerfile`):

- Embedded: the host's Go server links `backend/` when built with `-tags jobs_embedded`.
- Standalone: `jobs-server` serves `/api/jobs/*`, `/api/employer/*`, `/healthz`, and `/readyz` against its own Postgres database and Core's `/api/internal/v1/*` HTTP API (run `jobs-migrate` as a pre-deploy step).
- Web: the host's Vite project imports `web/` through the aliases `@jobs/*` and `@jobs-platform/*`.

Relative paths tie the checkouts together, so the directory names and their position matter:

```text
workspace/
├── linear-bits/               host: Core API, web build, shared contracts
├── linear-erp/                needed for the full server build
└── linear-job/                this repository, including Job Companion and the worker
```

| Dependency | Where it comes from |
| --- | --- |
| Go contract | `github.com/LinearBits/linear-bits/shared/jobcontract`, resolved by the `replace` line in `backend/go.mod` to `../../linear-bits/backend/shared` |
| Database schema | Co-located SQL migrations in `backend/db/migrations/jobs/` (composed into Core's tree during unified migration runs, and with `shared/migrate/basebootstrap` standalone) |
| Web host seams | `@/*`, `@linearbits/design`, `@linearbits/shared` and `@linearbits/sdk` from the host's npm workspace |
| Web architecture gate | `runSuiteArchGate` from `../linear-bits/packages/arch-tools` |

## Browser packages

Run `npm ci`, `npm run check`, `npm test` and `npm run build` inside `browser/`. The [extension](../browser/extensions/job-companion/README.md) and [worker](../browser/services/ai-apply-worker/README.md) use the same form engine. Install the worker dependencies separately with `npm ci --prefix browser/services/ai-apply-worker`. The host stages browser inputs from its pinned Jobs revision.

## Prerequisites

- Node.js `24.19.0`, pinned in `.nvmrc`
- Go `1.26.11`, pinned in `backend/go.mod`
- Git
- To run the app: Docker with Compose v2, Python 3, `openssl`, `curl` and `lsof`, or your own
  PostgreSQL 18 server
- To run the résumé parser: [`uv`](https://docs.astral.sh/uv/)
- To regenerate queries: [`sqlc`](https://sqlc.dev/)
- Optional: `golangci-lint`, which reads `backend/.golangci.yml`

## Clone and check

```bash
git clone https://github.com/LinearBits/linear-bits.git
git clone https://github.com/LinearBits/linear-erp.git
git clone https://github.com/LinearBits/linear-job.git
cd linear-job
make check
```

`make check` vets, builds and tests the Go module and runs the architecture checks. It needs Go,
Node and the `linear-bits` checkout. It does not need a database or an npm install.

For the web tests, install the host's packages once:

```bash
make -C ../linear-bits install
```

This also clones `linear-courses` and `linear-encyclopedia` beside the others when they are missing.

If you did not clone `linear-erp`, use `make -C ../linear-bits LINEARBITS_PROFILE=oss install`. That is
enough for this repository's web tests, but the `oss` profile builds the API without Jobs.

## Run the app

Jobs runs at `/jobs` inside the host. Start the host with one of these commands:

| Command | What it starts | Open |
| --- | --- | --- |
| `make -C ../linear-bits community-dev` | Web app, API and a local PostgreSQL 18 container, with nothing to configure | `http://127.0.0.1:4431/jobs` |
| `make -C ../linear-bits start` | Web app and API against the database in `backend/.env` | `http://localhost:4321/jobs` |
| `make -C ../linear-bits dev` | Web app only | `http://localhost:4321/jobs` |

The `community-dev` target compiles Jobs in when it finds this checkout. The host's
[contributor setup](https://github.com/LinearBits/linear-bits/blob/main/docs/DEVELOPMENT.md#standalone-contributor-setup)
explains the generated sign-in, ports and reset steps.

Without the API, signed-out pages still work with data kept in the browser. Anything saved to an
account needs the API.

**Résumé parsing.** A Python service beside the API reads the text of uploaded files, and an AI provider
then sorts that text into sections, so importing a file also needs an AI key. Without the service, a
built-in reader handles PDF, DOCX and TXT files up to 2 MiB. Start the service with
`make -C ../linear-bits resume-parser-dev`, which needs `uv`. It listens on port 8091, which is the address Jobs uses
unless you set `RESUME_PARSER_API_URL`.

**Job Companion.** To test posting capture or AI Apply, load the extension from
[Job Companion](../browser/extensions/job-companion/README.md) and connect it
from **Settings → Connections**.

## Injecting Jobs into LinearBits

You need this section only when you change how the two repositories connect or build the server
yourself.

### Backend

1. `linear-bits/backend/go.mod` points the module at this checkout:

   ```go
   replace github.com/LinearBits/linear-job => ../../linear-job/backend
   ```

2. Build the server from `linear-bits` with the `jobs_embedded` tag:

   ```bash
   GOWORK=off go -C backend build -tags "erp_embedded ext_study_journal jobs_embedded" ./cmd/server
   ```

The tag compiles `../linear-bits/backend/internal/app/subsystem_jobs_embedded.go`, which imports this
module. Its `init` function in `backend/register.go` calls `jobcontract.RegisterProvider`, and the
host then opens the runtime with its database pool, session checks, mail and AI clients. Without the
tag, or with `-tags no_jobs`, the server contains no Jobs code. `JOBS_ENABLED` decides whether a
compiled runtime is started; see [Configuration](CONFIGURATION.md#turning-jobs-on).

### Frontend

When this repository sits beside `linear-bits`, the host's Vite and TypeScript configuration
resolves:

| Import | Source |
| --- | --- |
| `@jobs/*` | `web/apps/jobs/*` |
| `@jobs-platform/*` | `web/jobsPlatform/*` |
| Module manifests | `web/modules/career/*/module.ts` |

When it is absent, the host uses the placeholders in
`../linear-bits/web/src/lib/jobsPlatform/unavailableJobs/`. Set
`LINEARBITS_REQUIRE_JOBS_SOURCE=1` to make a build fail instead, as production builds do.

## Make targets

For a pull request that changes the database schema, push the matching linear-bits branch first. The backend checks use the host branch with the same name as the Jobs branch, falling back to `main`.

Run these from the root of this repository. Each Go target sets `GOWORK=off`, so the host's Go
workspace file does not change what is built.

| Target | What it does |
| --- | --- |
| `make check` | Runs `backend-vet`, `backend-build`, `arch`, `backend-test` and `browser-check` |
| `make browser-check` | Checks, tests and builds the browser packages |
| `make backend-vet` | `go vet ./...` |
| `make backend-build` | `go build ./...` |
| `make backend-test` | Go tests with `-short` |
| `make backend-arch` | Go architecture tests in `backend/internal/archtest` |
| `make sqlc-unused` | Fails when a SQL query has no caller |
| `make web-arch` | Web boundaries, import cycles and file sizes |
| `make arch` | `backend-arch`, `sqlc-unused` and `web-arch` |
| `make sqlc-generate` | Regenerates `backend/internal/jobdb/postgres/` |
| `make help` | Lists the targets |

## Web tests and type checks

Use the host's Vitest configuration for a focused test. Run the full Jobs suite to check coverage.

```bash
(cd ../linear-bits/web && ../node_modules/.bin/vitest run --config vitest.jobs.config.ts jobsPaths.test.ts)
npm --prefix ../linear-bits/web run test:jobs
npm --prefix ../linear-bits/web run typecheck
npm --prefix ../linear-bits run lint:ratchet:jobs
```

The last command runs the lint rules and fails when a count rises above
`.github/oxlint-rule-baselines.json`. Formatting rules are in `.oxfmtrc.jsonc`.

`jobLabels.test.ts` checks the source filters against the company source constraint in
`backend/db/migrations/jobs/001_jobs_schema.sql` (registered into `shared/migrate` alongside the host's core migrations). It needs the host checkout
even when you run the test on its own.

Jobs supports a dedicated `JOBS_DATABASE_URL` pool, standalone `backend/cmd/server` and
`backend/cmd/migrate` entry points, and `make backend-lint` (`golangci-lint`).

## Chrome workflow checks

Install Google Chrome and the host workspace dependencies. From `linear-job`, start a disposable
community stack with the default local owner. Use an empty loopback PostgreSQL database for each
full run. The journey creates synthetic records, including a résumé, an application, an offer
and an unpublished employer draft. Keep external providers disabled.

```bash
export PAD_DEV_STATE_DIR="$(mktemp -d)"
printf '%s\n' "$PAD_DEV_STATE_DIR"
createdb -h 127.0.0.1 -p 5432 jobs_chrome_test
export PAD_DEV_DATABASE_URL="postgres://$USER@127.0.0.1:5432/jobs_chrome_test"
export PAD_DEV_API_RATE_LIMIT=10000
make -C ../linear-bits community-dev
```

Set the database URL to match your disposable database. In a second terminal, use the same absolute
`PAD_DEV_STATE_DIR` and any custom `PAD_DEV_WEB_PORT` and `PAD_DEV_API_PORT`. Run from `linear-job`.

```bash
node scripts/jobs-chrome.mjs
```

Use `--routes-only` to check public pages, signed-in navigation, phone and desktop widths and
the operator console. Use `--journey-only` to run just the workflow with a fresh account. The
runner reads the local password from the stack directory and launches an isolated Chrome profile.

## Go tests

```bash
make backend-test
GOWORK=off go -C backend test ./jobs -run TestName -count=1
```

Handlers read data through store interfaces, so most tests use fakes and need no database. Files that
need PostgreSQL start with `//go:build integration` and are described
[below](#integration-tests).

## Architecture checks

`make arch` protects three kinds of boundary. Its baselines may only shrink.

**Go** (`backend/internal/archtest`). Tests check package imports, file sizes, tenant isolation bypasses
and which package may query which table. Two shortcuts are frozen in
`backend/internal/archtest/testdata/`: reaching past a store interface, and SQL that names the
host's public tables. After you remove one, rewrite the baseline and commit it:

```bash
UPDATE_STORE_ACCESS_BASELINE=1 make backend-arch
UPDATE_CORE_PUBLIC_TABLES_BASELINE=1 make backend-arch
```

The run that rewrites a baseline fails on purpose, with a message that asks you to review the file.
Run it again without the variable to confirm it passes.

**SQL** (`scripts/check-sqlc-unused.mjs`). Every named query in `backend/db/sqlc/queries/` needs a
caller in production Go code. Delete an unused query and run `make sqlc-generate`.

**Web** (`scripts/check-arch.mjs`). The gate loads `runSuiteArchGate` from the host's
`@linearbits/arch-tools` and adds the Jobs rules:

- Layers import only downward: `shell` may use `hooks`, `hooks` may use `store`, and so on. The table is
  `LAYER_ALLOW` in the script.
- Module manifests and the operator console stay inside their folders.
- New host imports go through `@/lib`, `@/platform` and `@/shell`. Older ones are frozen in
  `scripts/hostImportBaseline.json`. After you remove some, run
  `node scripts/check-arch.mjs --prune-frozen-imports`.
- There are no import cycles, and files stay under 600 lines except those with a ceiling in
  `scripts/fileSizeRatchet.mjs`.

## Database and SQL changes

Linear Jobs owns the `jobs` schema via migrations in this repository. To change it:

1. Add a timestamped migration in `backend/db/migrations/jobs/`, following the host's
   [database guide](https://github.com/LinearBits/linear-bits/blob/main/docs/DATABASE.md).
2. If the queries here need the new columns, add the file to the `schema` list in `backend/sqlc.yaml`.
   The list is explicit, so sqlc does not see a migration you leave out.
3. Edit the queries in `backend/db/sqlc/queries/`.
4. Run `make sqlc-generate`, then `make sqlc-unused` and `make backend-arch`.

Do not edit `backend/internal/jobdb/postgres/` by hand.

## Integration tests

These tests write and erase data. Use a disposable PostgreSQL 18 database on your own machine, never a
development or production one. Name it `linear_learn_audit_test`; the tests refuse most other names.

```bash
createdb linear_learn_audit_test
export TEST_DATABASE_URL='postgres://USER@127.0.0.1:5432/linear_learn_audit_test?sslmode=disable'
DATABASE_URL="$TEST_DATABASE_URL" ../linear-bits/scripts/migrate-db.sh
GOWORK=off go -C backend test -tags=integration -count=1 -p=1 ./...
```

Replace `USER` with your local PostgreSQL role. `migrate-db.sh` applies the host's migrations and
seeds and needs Go and `psql`. `-p=1` keeps packages from changing the same database at the same time.
The host's [testing guide](https://github.com/LinearBits/linear-bits/blob/main/docs/TESTING.md) covers
its own integration lane.

## Work-search form tests

The work-search record exports a generic PDF log and CSV by default. It can also fill the forms of
some state agencies, but the blank templates are not in this repository; see
[third-party notices](../ATTRIBUTIONS.md#work-search-forms). Tests for them are skipped unless you
supply the files.

To run them, put the 20 blank PDFs named in
[`templateAssets.ts`](../web/apps/jobs/shell/hub/workSearch/forms/templateAssets.ts) in a folder
outside this checkout:

```bash
WORK_SEARCH_FORMS_DIR=/absolute/path/to/blank-forms npm --prefix ../linear-bits/web run test:jobs
```

A missing file in that folder fails the tests. The variable affects tests only. Never use completed
forms.

## Continuous integration

`.github/workflows/check.yml` checks out this repository beside the host's `main` branch and runs:

- `go vet` with and without the `integration` tag, `go build`, the architecture tests and the short Go
  tests
- `golangci-lint` on pull requests, for new issues only
- `check-sqlc-unused.mjs`, `check-arch.mjs` and the host's check for file names that differ only by
  letter case

Other workflows check spelling, the contributor agreement, pull request details and workflow security.
Web tests, type checks and integration tests do not run in this repository's workflow, so run them
yourself and list the results in the pull request.

## Shipping a change

Jobs ships with the host. After a change merges here, update the pinned commit in
`../linear-bits/.github/workspace-revisions.json` by running `make -C ../linear-bits workspace-sync`,
and commit it in `linear-bits`.

To see which version of Jobs a deployment runs, look up `linear-job` in that file at the deployed host
commit. Deployment itself is covered by the host's
[deployment guide](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md).

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `linear-job web arch check needs linear-bits checked out beside linear-job` | The host checkout is missing or has another name | Clone `linear-bits` next to this directory |
| `@linearbits/arch-tools … has no "./suite-gate" export; update linear-bits.` | The host checkout is older than this one | Update `linear-bits` |
| Go reports that `../../linear-bits/backend/shared` or `../../linear-erp/backend` does not exist | A `replace` line points at a missing sibling | Clone the missing repository beside this one |
| `Only one of ../linear-erp and ../linear-job is checked out.` | The host's Makefile builds with both suites or neither | Clone `linear-erp` too, or set `LINEARBITS_PROFILE=oss` for work that does not need the Jobs API |
| `jobs: embedded runtime not compiled into this binary` | `JOBS_ENABLED=true` with a server built without `-tags jobs_embedded` | Rebuild with the tag |
| The log says `jobs subsystem not compiled into this binary` and Jobs pages cannot load data | The same, with `JOBS_ENABLED` unset | Rebuild with the tag |
| The log says `jobs subsystem failed to open; serving Pad without Jobs` | The runtime failed to start under `JOBS_ENABLED=auto` | Read the `error` field on that line. Set `JOBS_ENABLED=true` to stop the server instead of continuing |
| `/jobs` shows an unavailable page in the browser | The host's web build did not find this repository | Check the directory name, then restart the dev server |
| API answers 503 `feature temporarily unavailable` | A `jobs_*` module flag is off | Turn it on at `/admin/flags` |
| API answers 403 `Jobs is in admin preview` | The `jobs_customers` flag is off and you are not an admin | Turn the flag on, or sign in as an admin |
| `Jobs release tests require the linear-job source` | `test:jobs` could not find the web folders | Check that this repository is beside `linear-bits` |
| `sqlc queries with no production caller` | A named query is unused | Delete it, or call it, then run `make sqlc-generate` |
| `refusing to use non-test database` | `TEST_DATABASE_URL` names a database that is not disposable | Use `linear_learn_audit_test` on loopback |
| `WORK_SEARCH_FORMS_DIR is missing <file>` | The folder does not hold all the blank forms | Add the file, or unset the variable to skip those tests |
| `inbound mail webhook not configured` | `RESEND_WEBHOOK_SECRET` is unset | Set it on the API server |
| Résumé uploads over 2 MiB, or in formats other than PDF, DOCX and TXT, are refused | The parser service is not running | Run `make -C ../linear-bits resume-parser-dev` or set `RESUME_PARSER_API_URL` |
