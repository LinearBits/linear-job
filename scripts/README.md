# Scripts

Checks and tools for this repository. Run them from its root with Node.js `24.19.0`. The two checks run
in continuous integration and as part of `make arch`.

| File | Command | Writes files |
| --- | --- | --- |
| [`check-arch.mjs`](check-arch.mjs) | `make web-arch` | Only with `--prune-frozen-imports` |
| [`check-sqlc-unused.mjs`](check-sqlc-unused.mjs) | `make sqlc-unused` | No |
| [`jobs-chrome.mjs`](jobs-chrome.mjs) | [Chrome workflow checks](../docs/DEVELOPMENT.md#chrome-workflow-checks) | Uses a disposable local account and temporary downloads |
| [`export-companies-radar.mjs`](export-companies-radar.mjs) | `node scripts/export-companies-radar.mjs` | Yes |
| [`company-kinds.json`](company-kinds.json) | Data for `export-companies-radar.mjs` | |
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

## Regenerating the company directory

[Companies & Jobs](../docs/ARCHITECTURE.md#companies--jobs-and-the-offer--comp-lab) lists employers and
their careers boards from two generated copies of one list:
`web/apps/jobs/lib/radar/companies-radar.json` for the app and
`backend/internal/careersite/companies.json` for the server.

The list has two sources:

- the Jobs seed file, `backend/db/seeds/jobtrace_seed.sql`
- [`company-kinds.json`](company-kinds.json), which marks employers as `consulting`, `government` or
  `staffing` by slug, and adds employers the seed does not have under `add`

`export-companies-radar.mjs` also assigns each employer its business field (`i`, such as `medical`,
`financial`, `staffing`, `business`, or `technology`) from explicit overrides, kind tags, and name
heuristics.

To change an employer's kind or add one, edit `company-kinds.json`. After either source changes, run:

```bash
node scripts/export-companies-radar.mjs
```

The script overwrites both JSON files and prints the number of employers for each careers system. It
stops when `company-kinds.json` names a slug that is not listed. It writes minified JSON, while the
committed copies are formatted, so format them before you commit:

```bash
../linear-bits/node_modules/.bin/oxfmt -c .oxfmtrc.jsonc web/apps/jobs/lib/radar/companies-radar.json backend/internal/careersite/companies.json
```

Do not edit the JSON by hand. The tests in `web/apps/jobs/lib/radar/radarIndex.test.ts` and
`web/apps/jobs/shell/dashboard/useHomeDiscover.test.tsx` assert the total, so update them, and the
number in the [README](../README.md#features), when it changes.
