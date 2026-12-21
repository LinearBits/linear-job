# Scripts

Checks and tools for this repository. Run them from its root with Node.js `24.19.0`. The two checks run
in continuous integration and as part of `make arch`.

| File | Command | Writes files |
| --- | --- | --- |
| [`check-arch.mjs`](check-arch.mjs) | `make web-arch` | Only with `--prune-frozen-imports` |
| [`check-sqlc-unused.mjs`](check-sqlc-unused.mjs) | `make sqlc-unused` | No |
| [`export-companies-radar.mjs`](export-companies-radar.mjs) | `node scripts/export-companies-radar.mjs` | Yes |
| [`fileSizeRatchet.mjs`](fileSizeRatchet.mjs) | Data for `check-arch.mjs` | |
| [`hostImportBaseline.json`](hostImportBaseline.json) | Data for `check-arch.mjs` | |

## Web architecture check

`check-arch.mjs` reads the files in `web/` and fails on:

- a module manifest or operator console file that imports from outside its allowed area
- an import that crosses the app's layers in the wrong direction (`LAYER_ALLOW` in the script)
- a new host import outside `@/lib`, `@/platform` and `@/shell`
- an import cycle
- a production file over 600 lines without a ceiling in `fileSizeRatchet.mjs`, or over its ceiling

It needs `linear-bits` checked out beside this repository, because the shared parts of the gate live in
`../linear-bits/packages/arch-tools`. It does not need an npm install.

Older host imports are listed in `hostImportBaseline.json`. The list may only shrink. After you remove
some, drop their entries:

```bash
node scripts/check-arch.mjs --prune-frozen-imports
```

When you make an oversized file smaller, lower its number in `fileSizeRatchet.mjs`. Do not raise one.

## Unused query check

`check-sqlc-unused.mjs` reads the `-- name:` lines in `backend/db/sqlc/queries/` and fails when no
production Go file calls the generated function. Calls from tests do not count. Delete the query it
names, then run `make sqlc-generate`.

## Regenerating the Company Radar

The Company Radar is a static list of employers and their careers boards. The app loads it from
`web/apps/jobs/lib/radar/companies-radar.json` and makes no request to those boards.

The source is the host's seed file, `../linear-bits/backend/db/seeds/jobtrace_seed.sql`. After the seed
changes, run:

```bash
node scripts/export-companies-radar.mjs
```

The script overwrites the JSON file and prints the number of employers for each careers system. It
writes minified JSON, while the committed copy is formatted, so format the file before you commit it:

```bash
../linear-bits/node_modules/.bin/oxfmt -c .oxfmtrc.jsonc web/apps/jobs/lib/radar/companies-radar.json
```

Do not edit the JSON by hand. The tests in `web/apps/jobs/lib/radar/radarIndex.test.ts` and
`web/apps/jobs/shell/companies/CompaniesPage.test.tsx` assert the total, so update them, and the number in
the [README](../README.md#features), when it changes.
