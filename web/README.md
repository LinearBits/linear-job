# Jobs web code

React and TypeScript source for Linear Jobs (`@linearbits/jobs-web`), imported by the
[LinearBits](https://github.com/LinearBits/linear-bits) web host (`-tags jobs_embedded` / `@jobs/*`)
and also runnable standalone via `web/package.json`, `web/vite.config.ts`, `web/standalone/`, and
`web/host-contracts/`.

| Path                            | Import name        | Contents                                       |
| ------------------------------- | ------------------ | ---------------------------------------------- |
| `apps/jobs/`                    | `@jobs/*`          | The Jobs app, mounted at `/jobs`               |
| `jobsPlatform/`                 | `@jobs-platform/*` | The [operator console](jobsPlatform/README.md) |
| `modules/career/career-jobs/`   | found by the host  | Adds the Jobs pages to the host's navigation   |
| `modules/career/resume-parser/` | found by the host  | Adds the résumé parser page                    |
| `standalone/`                   | `@/*`              | Standalone runtime, auth, shell, and surfaces  |

## Run and test

From the root of this repository (Node `24.19.0`):

```bash
npm --prefix web run dev
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
make web-arch
```

When developing against the host app (`linear-bits`), run the embedded suite from the root of this repository:

```bash
npm --prefix ../linear-bits/web run test:jobs -- <file>
npm --prefix ../linear-bits/web run typecheck
make web-arch
```

## App layers

Inside `apps/jobs/`, a folder may import only from the ones listed, and code in any of them may also use
`jobsPaths.ts` and the host's `@/lib`. `make web-arch` enforces this from `LAYER_ALLOW` in
`scripts/check-arch.mjs`, which lists every host folder each layer may use.

| Folder         | Contents                                                         | May import                 |
| -------------- | ---------------------------------------------------------------- | -------------------------- |
| `jobsPaths.ts` | Every Jobs URL                                                   | host `@/lib`               |
| `lib/`         | Types, formatting, routing and radar helpers without React state | `jobsPaths`                |
| `design/`      | Shared presentation: command row, dialog header, empty states    | `lib`                      |
| `platform/`    | API clients                                                      | `lib`, host `@/platform`   |
| `store/`       | State kept in the browser                                        | `platform`, `lib`          |
| `hooks/`       | React hooks over the store and API                               | `store`, `platform`, `lib` |
| `components/`  | Small shared components                                          | `design`, `lib`            |
| `shell/`       | Screens, by workspace                                            | everything above           |
| `styles/`      | CSS                                                              | nothing                    |

`JobsApp.tsx` holds the route tree.

## Where the screens are

| Folder                                                                                     | Screens                                                             |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `apps/jobs/shell/dashboard/`, `apps/jobs/shell/onboarding/`                                | Home and guided setup                                               |
| `apps/jobs/shell/pipeline/`, `apps/jobs/shell/hub/applications/`                           | Applications, follow-ups, inbox, interviews, scheduler and contacts |
| `apps/jobs/shell/find-jobs/`, `apps/jobs/shell/market/`, `apps/jobs/shell/salaries/`       | Companies & Jobs, and Salaries & offers                             |
| `apps/jobs/shell/resumes/`, `apps/jobs/shell/resume-parser/`                               | Résumé Studio and the parser page                                   |
| `apps/jobs/shell/apply/`                                                                   | AI Apply, profile, letters, templates and kits                      |
| `apps/jobs/shell/hub/workSearch/`                                                          | Work-search record                                                  |
| `apps/jobs/shell/employer/`                                                                | Hiring                                                              |
| `apps/jobs/shell/settings/`, `apps/jobs/shell/privateWorkspace/`, `apps/jobs/shell/legal/` | Settings, the private workspace and public pages                    |
| `apps/jobs/shell/nav/`, `apps/jobs/shell/layout/`, `apps/jobs/shell/studio/`               | Navigation map, page frame and header                               |

Some components of the former job board remain in `apps/jobs/shell/hub/job-search/` and
`apps/jobs/shell/salaries/` without a route. See
[Retired catalog ingest](../docs/ARCHITECTURE.md#retired-catalog-ingest) before you reuse them.

## Conventions

- Add or rename a page in `apps/jobs/shell/nav/jobsNav.ts`. The header, menus, titles and quick
  navigation read from it.
- Build links with `JOBS_PATHS` from `jobsPaths.ts`, not with literal strings.
- Import host code through `@/lib`, `@/platform` and `@/shell` only. Older imports are frozen in
  `scripts/hostImportBaseline.json`.
- Use the shared [design rules](../docs/ARCHITECTURE.md#design-rules) for color, dialogs and command rows.
- Report unsaved edits with `useReportUnsavedEdits`, so leaving the page asks first.
- Canvas files in the résumé editor have [separate license terms](../LICENSE-MAP.md#canvas).
