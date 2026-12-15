# linear-job agent contract

These instructions apply to every AI or automation agent working in this repository. The host platform's contract in [LinearBits](https://github.com/LinearBits/linear-bits-oss/blob/main/AGENTS.md) also applies.

This repository owns Linear Jobs:

- `backend/`: the Go module `github.com/LinearBits/linear-job`, injected into the host with `-tags jobs_embedded`
- `web/apps/jobs/`: the sealed Jobs app (`@jobs/*`)
- `web/jobsPlatform/`: the operator console (`@jobs-platform/*`)
- `web/modules/career/career-jobs/`: the module manifest

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before changing Jobs behavior; it is the canonical design reference, and the host keeps only the integration contract.

## Cross-repository boundaries

- Keep this checkout beside `../linear-bits-oss`.
- **Go:** import only `github.com/LinearBits/linear-bits/shared/*`, never the host's `internal/` packages. The host reaches Jobs only through `shared/jobcontract` and `backend/internal/app/subsystem_jobs_embedded.go`.
- **Schema:** Jobs tables are migrated from `../linear-bits-oss/backend/db/migrations/` (`006_jobs_and_resumes.sql` and later `*_jobs_*` files), and `make sqlc-generate` compiles `backend/db/sqlc/queries/` against them. Add migrations there under the host's Database rules.
- **Web:** import only the host seams (`@/lib`, `@/platform`, `@/shell/<slice>`) plus `@linearbits/design`, `@linearbits/shared` and `@linearbits/sdk`. Don't add new imports from the host's `@/components`, `@/surfaces`, `@/store` or `@/hooks`; promote what you need into a seam instead.
- The job-companion extension contract lives in `../linear-browser-extension-oss/extensions/job-companion/API.md`. The self-hosted AI Apply worker lives in `../linear-browser-extension-oss/services/ai-apply-worker/`. Keep both in step with `backend/jobs/`.
- After committing a change the host consumes, update `../linear-bits-oss/.github/workspace-revisions.json` (`make workspace-sync` in `../linear-bits-oss`).

## Verification

- `make check` runs vet, build, architecture checks and short tests. The architecture checks include `scripts/check-sqlc-unused.mjs` (`make sqlc-unused`), which fails when a `-- name:` query in `backend/db/sqlc/queries` has no caller in production Go: delete the query and run `sqlc generate` instead of keeping it for tests.
- Web tests and typecheck run from the host: `npm --prefix ../linear-bits-oss/web run test:jobs -- <files>` and `npm --prefix ../linear-bits-oss/web run typecheck`. Run the web ratchet with `node scripts/check-arch.mjs`; it fails on any new `@/` import outside the host seams (older ones are frozen in `scripts/hostImportBaseline.json`).
- Handlers reach data through store interfaces. `internal/archtest` freezes two shortcuts in shrink-only baselines under `backend/internal/archtest/testdata/`. One is asserting a store back to `*Repository`; the other is calling `Pool()` outside repository files. A third baseline freezes SQL that names Linear Learn's public tables. Lower the counts; never raise them.
- Test only against local or disposable databases, never production data.
- Preserve unrelated work, and never commit secrets.
