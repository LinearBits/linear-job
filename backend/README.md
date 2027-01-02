# Jobs backend

The Go module `github.com/LinearBits/linear-job`. It runs both standalone (`backend/cmd/server` for
`jobs-server` and `backend/cmd/migrate` for `jobs-migrate`) and embedded inside the
[LinearBits](https://github.com/LinearBits/linear-bits) server when built with `-tags jobs_embedded`.
See [Injecting Jobs into LinearBits](../docs/DEVELOPMENT.md#injecting-jobs-into-linearbits) and
[Standalone server](../docs/CONFIGURATION.md#standalone-server).

## Check a change

From the root of the repository:

```bash
make backend-vet backend-build
make backend-test
make backend-lint
make backend-arch sqlc-unused
```

`GOWORK=off` keeps the host's Go workspace file out of the build. The module finds the host's shared
packages at `../../linear-bits/backend/shared`, so keep `linear-bits` beside this repository.

## Packages

| Path | Contents |
| --- | --- |
| `cmd/server/`, `cmd/migrate/` | Standalone `jobs-server` and `jobs-migrate` entrypoints |
| `register.go` | Registers this module with the host |
| `hub.go` | Builds the handlers and mounts their routes |
| `guard.go` | Release flags, audience and impersonation checks in front of every route |
| `workers.go` | Background loops |
| `route_budgets.go` | Request timeouts by path |
| `export.go`, `ownership.go`, `search.go`, `crossmodule_metrics.go` | Answers the host asks of Jobs: account export, ownership of a linked application, career search and usage counts |
| `jobs/` | Applications, follow-ups, AI Apply, the extension API, kits, letters, mock interviews, Telegram, assistant tools and operator endpoints |
| `jobs/policyrules/` | Sponsorship, clearance, citizenship and scam wording shared with Job Companion |
| `resume/` | Résumé storage, parsing, tailoring, templates, exports, sharing and trash |
| `employer/` | Hiring workspace, postings, applicants and the ERP link |
| `mailinbound/` | Inbound mail webhook, labels and forwarding |
| `notify/` | In-app notifications and queued notification email |
| `privacy/` | Which `jobs` rows an account export contains and an erasure deletes |
| `access/`, `eligibility/` | Plan checks, and rules for how old a posting may be |
| `internal/jobdb/` | Database pool and the code sqlc generates |
| `internal/jobai/` | Prompts for résumé edits, letters and mail labels |
| `internal/jobparse/` | Reads titles, places, pay and policy wording out of posting text |
| `internal/archtest/` | Architecture tests and their baselines |
| `db/sqlc/queries/` | SQL that sqlc compiles |

## Add a route

1. Write the handler in the package that owns the feature. Read data through that package's store
   interface, not a concrete repository, so tests can use a fake.
2. Register it in that package's route list.
3. Check `guard.go`. If the path belongs to a feature with its own flag, or reads private mail or acts
   for the member, it needs an entry there. `module_flags_test.go` and `guard_impersonation_test.go` show
   what is expected.
4. If the handler writes new rows for a member, add the table to the plan in `privacy/`.

## Add or change a query

Edit `db/sqlc/queries/`, run `make sqlc-generate`, and call the new function from production code. New
columns need a migration in the host first. The steps are in
[Database and SQL changes](../docs/DEVELOPMENT.md#database-and-sql-changes).

## Read next

- [Request path](../docs/ARCHITECTURE.md#request-path) and
  [background workers](../docs/ARCHITECTURE.md#background-workers)
- [Configuration](../docs/CONFIGURATION.md)
- [Integration tests](../docs/DEVELOPMENT.md#integration-tests)
