# Documentation Index — `linear-job`

Canonical documentation map for the LinearBits Jobs suite (`backend/`, `web/apps/jobs/`, `web/jobsPlatform/`, `web/modules/`).

## Core Guides

| Concern | Document |
| --- | --- |
| Suite overview & setup | [README.md](../README.md) |
| Canonical architecture design | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Agent & cross-repo contract | [AGENTS.md](../AGENTS.md) |
| Release checklist | [RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md) |
| Contributing guidelines | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| License mapping | [LICENSE-MAP.md](../LICENSE-MAP.md) |
| Security policy | [SECURITY.md](../SECURITY.md) |

## Verification Commands

Run `make help` from the repository root for all targets:

- `make arch` — Go architecture baselines (`backend-arch`), unused SQLC query check (`sqlc-unused`), and web layer/ratchet gate (`web-arch`)
- `make check` — Go vet, Go build, all architecture checks, and short Go tests
- `make sqlc-generate` — regenerate `backend/internal/jobdb/postgres/` from `backend/db/sqlc/queries/`
- Host web checks: `npm --prefix ../linear-bits/web run typecheck` and `npm --prefix ../linear-bits/web run test:jobs`

## Visual Assets

- `docs/screenshots/` — Jobs board, search, and salaries captures
- `docs/showcase/` — repository showcase illustrations
