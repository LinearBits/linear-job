# Scripts Index (`linear-job/scripts/`)

| Path | Purpose |
| --- | --- |
| `check-arch.mjs` | Web layer boundaries, module isolation, frozen host imports, cycle detection, and file-size ratchet (`make web-arch`) |
| `check-sqlc-unused.mjs` | Verifies every `-- name:` query in `backend/db/sqlc/queries/` has a production Go caller (`make sqlc-unused`) |
| `export-companies-radar.mjs` | Exports structured company radar datasets |
| `fileSizeRatchet.mjs` | Shrink-only ceiling table for Jobs production web files (>600 LOC) |
| `hostImportBaseline.json` | Frozen legacy host `@/` import baseline (shrink-only via `--prune-frozen-imports`) |
