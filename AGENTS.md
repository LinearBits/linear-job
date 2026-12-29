# linear-job agent contract

These instructions apply to every AI or automation agent working in this repository. The host platform's contract in [LinearBits](https://github.com/LinearBits/linear-bits/blob/main/AGENTS.md) also applies.

This repository owns Linear Jobs:

- `backend/`: the Go module `github.com/LinearBits/linear-job`, injected into the host with `-tags jobs_embedded`
- `web/apps/jobs/`: the sealed Jobs app (`@jobs/*`)
- `web/jobsPlatform/`: the operator console (`@jobs-platform/*`)
- `web/modules/career/{career-jobs,resume-parser}/`: career module manifests

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before changing Jobs behavior; it is the canonical design reference, and the host keeps only the integration contract. Setup, tests and troubleshooting are in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md), environment variables in [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md), and every other document in [`docs/README.md`](docs/README.md). Update the matching document in the same change.

## Task → skill routing

Skills are installed locally under `.agents/skills/`, which Git ignores. If a skill is missing, follow this file and the linked documents.

| Task | Load / read first | Focused check |
| --- | --- | --- |
| Go style, errors, security | `.agents/skills/golang-code-style`, `golang-error-handling`, `security-audit` | `make backend-vet && golangci-lint run` (in `backend/`) |
| Go unit & integration tests | `.agents/skills/golang-testing` | `GOWORK=off go -C backend test <pkg> -count=1` |
| SQL & sqlc queries | `.agents/skills/supabase-postgres-best-practices` | `make sqlc-unused && make backend-arch` |
| React components & Vitest | `.agents/skills/vercel-react-best-practices`, `vitest` | `npm --prefix ../linear-bits/web run test:jobs -- <file>` |

## Cross-repository boundaries

- Keep this checkout beside `../linear-bits`.
- **Go:** import only `github.com/LinearBits/linear-bits/shared/*`, never the host's `internal/` packages. The host reaches Jobs only through `shared/jobcontract` and `../linear-bits/backend/internal/app/subsystem_jobs_embedded.go`.
- **Schema:** Jobs tables are migrated from `backend/db/migrations/jobs/`, and `make sqlc-generate` compiles `backend/db/sqlc/queries/` against them. Add Jobs migrations here and preserve the host migration order.
- **Web:** import only the host seams (`@/lib`, `@/platform`, `@/shell/<slice>`) plus `@linearbits/design`, `@linearbits/shared` and `@linearbits/sdk`. Don't add new imports from the host's `@/components`, `@/surfaces`, `@/store` or `@/hooks`; promote what you need into a seam instead.
- The job-companion extension contract lives in `browser/extensions/job-companion/API.md`. The self-hosted AI Apply worker lives in `browser/services/ai-apply-worker/`. Keep both in step with `backend/jobs/`.
- After committing a change the host consumes, update `../linear-bits/.github/workspace-revisions.json` (`make -C ../linear-bits workspace-sync`).

## Verification

- `make check` runs vet, build, architecture checks and short tests. The architecture checks include `scripts/check-sqlc-unused.mjs` (`make sqlc-unused`), which fails when a `-- name:` query in `backend/db/sqlc/queries` has no caller in production Go: delete the query and run `sqlc generate` instead of keeping it for tests.
- Web tests and typecheck run from the host: `npm --prefix ../linear-bits/web run test:jobs -- <files>` and `npm --prefix ../linear-bits/web run typecheck`. Run the web ratchet with `node scripts/check-arch.mjs`; it fails on any new `@/` import outside the host seams (older ones are frozen in `scripts/hostImportBaseline.json`).
- Handlers reach data through store interfaces. `internal/archtest` freezes two shortcuts in shrink-only baselines under `backend/internal/archtest/testdata/`. One is asserting a store back to `*Repository`; the other is calling `Pool()` outside repository files. A third baseline freezes SQL that names Linear Learn's public tables. Lower the counts; never raise them.
- Test only against local or disposable databases, never production data.
- Preserve unrelated work, and never commit secrets.

## Cross-repo engineering standards

Follow the canonical [LinearBits cross-repo standards](https://github.com/LinearBits/.github/blob/main/standards/INDEX.md) (local sibling path: `../.github/standards/INDEX.md`).

- Before any non-trivial change or refactor (>1 file, core/shared code, public contract, DB schema, or dependency), read `LLM-PLAYBOOK.md` and write the pre-refactor Change Contract.
- Follow the matching `languages/*.md` guide, `ARCHITECTURE-AND-EXTENSIBILITY.md`, `LOGGING-ERRORS-AND-OBSERVABILITY.md`, and `CANONICAL-LIBRARIES.md`.
- Repo-specific rules in this file narrow or override org defaults only where explicitly stated. Never add unapproved libraries, bypass extension points, or drive-by rewrite unrelated files.
