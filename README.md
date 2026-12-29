# ![Linear Jobs](docs/showcase/cover.svg)

A job search workspace that tracks applications, follow-ups, résumés and interviews in one place, and fills in applications for the jobs you choose.

[**Open Linear Jobs**](https://linearbits.com/jobs) · [Features](#features) · [First contribution](#first-contribution) · [Run locally](#host-contract-and-workspace-dependencies) · [Documentation](#documentation) · [Support](SUPPORT.md)

[![License: BUSL-1.1](https://img.shields.io/badge/license-BUSL--1.1-blue)](LICENSE)
[![Node.js 24.19.0](https://img.shields.io/badge/node-24.19.0-339933)](.nvmrc)
[![Go 1.26.11](https://img.shields.io/badge/go-1.26.11-00ADD8)](backend/go.mod)

<a href="https://linearbits.com/jobs">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/steps.svg">
    <img src="docs/showcase/workflow.svg" alt="Find a role, tailor a résumé, track interviews" width="100%">
  </picture>
</a>

Linear Jobs opens on what needs your attention today: the follow-ups that are due, beside a pipeline of every application by stage. The [Job Companion](browser/extensions/job-companion/README.md) browser extension adds jobs to that pipeline from the postings you open, either asking first or automatically. You can also add a job by hand. Linear Jobs does not collect postings itself.

This repository holds the source of Jobs: a Go backend, a React app and an operator console. They are compiled into [LinearBits](https://github.com/LinearBits/linear-bits), which provides sign-in, the database and the server.

## Features

- <img src="docs/showcase/search.svg" width="22" height="22" alt=""> **Find roles.** Filter a [bundled list](web/apps/jobs/lib/radar/companies-radar.json) of 2,414 technology employers by consulting, government services, staffing or direct employer, see how many roles each has open, search their titles, or run the same search on eight job sites. Job Companion can save the postings you open. ([How it works](docs/ARCHITECTURE.md#companies--jobs-and-salaries--offers))
- <img src="docs/showcase/briefcase.svg" width="22" height="22" alt=""> **Track applications.** See applications as a table or board. Each one keeps its posting, contacts, messages, interviews and next follow-up. ([Pipeline](docs/ARCHITECTURE.md#pipeline-table-and-board))
- <img src="docs/showcase/file.svg" width="22" height="22" alt=""> **Prepare documents.** Import a résumé, edit it on the page, tailor a version to a posting and export it. Keep cover letters, saved answers and application kits beside it. ([Résumé Studio](docs/ARCHITECTURE.md#résumé-studio))
- <img src="docs/showcase/chart.svg" width="22" height="22" alt=""> **Compare offers.** Total up base, bonus, equity and benefits, see the hourly rate after paid time off, and compare up to three offers side by side. The reference pay bands are fixed figures, not live data. ([Salaries & offers](docs/ARCHITECTURE.md#companies--jobs-and-salaries--offers))

<details>
<summary><strong>Applying</strong></summary>

- **AI Apply** fills and submits applications on employer sites from your own browser. You choose every job. It stops and asks when a question needs you, such as a signature, a legal declaration or a fact it does not have. Free includes five browser submissions once per account. Pro includes 200 monthly credits by default. New drafts require your approval before submission. ([Design](docs/ARCHITECTURE.md#ai-apply))
- **Application kits** turn a pasted job description into a tailored résumé, a cover letter and a follow-up email. ([Design](docs/ARCHITECTURE.md#application-kits))
- **Your own AI key.** AI features use a provider key you connect in settings. Rule-based tools work without one. ([Design](docs/ARCHITECTURE.md#ai-providers))

</details>

<details>
<summary><strong>Mail, interviews and records</strong></summary>

- **Apply inbox.** Members get an address for applications. Replies arrive in Jobs, get a label such as interview or rejection, and can move the matching application to its next stage. ([Design](docs/ARCHITECTURE.md#apply-inbox))
- **Interviews.** Keep times and preparation checklists, get reminders, share a booking page and practice with mock interviews built from the role and your résumé. ([Design](docs/ARCHITECTURE.md#mock-interviews))
- **Work-search record.** Keep the log that US unemployment agencies ask for, and export it as PDF or CSV. ([Design](docs/ARCHITECTURE.md#work-search-record))

</details>

<details>
<summary><strong>Connections</strong></summary>

- **AI assistants** can read your pipeline and résumés, and save jobs with your permission, through [LinearBits MCP](docs/ARCHITECTURE.md#connected-assistants). MCP (Model Context Protocol) is the standard assistants use to call outside tools.
- **Telegram** can send a daily summary, when the server has a bot configured. ([Design](docs/ARCHITECTURE.md#telegram))

</details>

<details>
<summary><strong>Employer and operator tools</strong></summary>

- **Hiring** gives employers a workspace for roles, candidates, messages and team members, with an optional link to [LinearBits ERP](https://github.com/LinearBits/linear-erp).
- **Operator console.** Staff review mail failures, employer verification, extension access, AI providers and defaults in the [Jobs console](web/jobsPlatform/README.md).

</details>

<details>
<summary><strong>Screenshots from an earlier version</strong></summary>

These pictures show the job board and salary explorer that Jobs had before it moved to postings you save yourself. Those two screens are no longer in the app.

![Earlier version: a job board filtered by location, work mode, posting date and employment type](docs/showcase/joblist.png)

![Earlier version: a salary explorer with medians for each role and a comparison slider](docs/showcase/salary.png)

</details>

## Host contract and workspace dependencies

Jobs builds and runs inside LinearBits, so clone the repositories side by side and keep their directory names. [ERP](https://github.com/LinearBits/linear-erp) is needed because the full LinearBits server is built with both.

**You need** Node.js `24.19.0`, Go `1.26.11` and Git. To run the app you also need Docker with Compose v2, Python 3, `openssl`, `curl` and `lsof`.

```bash
git clone https://github.com/LinearBits/linear-bits.git
git clone https://github.com/LinearBits/linear-erp.git
git clone https://github.com/LinearBits/linear-job.git
cd linear-job
make check
```

`make check` builds and tests the backend without a database. It ends with a list of Go packages marked `ok`.

To use the app, start LinearBits with its local database:

```bash
make -C ../linear-bits community-dev
```

The first start installs packages and builds the server. Then open `http://127.0.0.1:4431/jobs`. You should see the Jobs home page. To save data, sign in with the generated account described in the [host's contributor setup](https://github.com/LinearBits/linear-bits/blob/main/docs/DEVELOPMENT.md#standalone-contributor-setup).

The [development guide](docs/DEVELOPMENT.md) covers other run modes, how [Jobs is compiled into the host](docs/DEVELOPMENT.md#injecting-jobs-into-linearbits), and the résumé parser.

## How it works

```mermaid
flowchart LR
  person["You, in the browser"] --> app["Jobs app<br/>web/apps/jobs"]
  person --> companion["Job Companion<br/>browser extension"]
  staff["Operators"] --> console["Operator console<br/>web/jobsPlatform"]
  subgraph host["LinearBits server"]
    contract["jobcontract<br/>(Go interfaces)"]
    jobs["Jobs backend<br/>backend/"]
  end
  app --> jobs
  companion --> jobs
  console --> jobs
  contract --- jobs
  jobs --> db[("PostgreSQL<br/>jobs schema")]
```

The backend is a Go module that registers itself with the host through a small set of interfaces, `shared/jobcontract`. The host links it when the server is built with the `jobs_embedded` tag, and passes in the database pool, sign-in checks, mail and AI clients. The host also owns the database migrations.

The app and the console are React source that the host's web build imports as `@jobs/*` and `@jobs-platform/*`. If this repository is missing, the host builds without Jobs and shows a placeholder. The [architecture document](docs/ARCHITECTURE.md) describes each part in detail.

## Commands

Run these from the root of this repository.

| Command | What it does |
| --- | --- |
| `make check` | Vets, builds and tests the backend, and runs every architecture check |
| `make backend-test` | Runs the short Go tests |
| `make arch` | Checks Go and web boundaries, unused SQL queries and file sizes |
| `make sqlc-generate` | Regenerates the database code from the SQL queries |
| `npm --prefix ../linear-bits/web run test:jobs -- <file>` | Runs web tests |
| `npm --prefix ../linear-bits/web run typecheck` | Type checks the web code with the host |

<a id="location-services"></a>

## Configuration

Jobs reads its settings from the LinearBits server's environment. `JOBS_ENABLED` turns the module on or off, and everything else has a default or stays off until you set it. The [configuration reference](docs/CONFIGURATION.md) lists every variable.

Jobs no longer uses a location service. The geocoder settings from earlier versions [have no effect](docs/CONFIGURATION.md#settings-that-no-longer-have-an-effect).

## Repository layout

| Path | Contents |
| --- | --- |
| [`backend/`](backend/README.md) | Go module `github.com/LinearBits/linear-job`: API routes, background workers and rules |
| `backend/db/sqlc/queries/` | SQL queries, compiled against the host's migrations into `backend/internal/jobdb/postgres/` |
| [`web/apps/jobs/`](web/README.md) | The Jobs app, mounted at `/jobs` |
| [`web/jobsPlatform/`](web/jobsPlatform/README.md) | The operator console, shown inside the host's admin area |
| `web/modules/career/` | Manifests that add Jobs and the résumé parser to the host's navigation |
| [`scripts/`](scripts/README.md) | Architecture checks and the company directory export |
| [`docs/`](docs/README.md) | Guides and images |

## Documentation

| Document | Read it for |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | How every feature behaves and why |
| [Development](docs/DEVELOPMENT.md) | Setup, tests, database changes and troubleshooting |
| [Configuration](docs/CONFIGURATION.md) | Environment variables |
| [Documentation index](docs/README.md) | All documents in one list |
| [Backend](backend/README.md), [web](web/README.md), [operator console](web/jobsPlatform/README.md), [scripts](scripts/README.md) | Where code lives |
| [Agent contract](AGENTS.md) | Rules for automated contributors |
| [Release checklist](RELEASE_CHECKLIST.md) | Checks before publishing source |
| [Job Companion API](browser/extensions/job-companion/API.md) | The contract between the extension and this backend |

## First contribution

Pick a link from Learn into Jobs. Compare its destination with the [route table](web/apps/jobs/jobsPaths.ts), then add a small example to the [routing test](web/apps/jobs/jobsPaths.test.ts). Use a fictional role and company. With the [workspace](#host-contract-and-workspace-dependencies) cloned, install the host's packages once and run the test from `linear-job`:

```bash
make -C ../linear-bits install
npm --prefix ../linear-bits/web run test:jobs -- jobsPaths.test.ts
```

[Contributing](CONTRIBUTING.md) explains reviews and the contributor agreement. [Open an issue](https://github.com/LinearBits/linear-job/issues/new/choose) if a step is missing. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Testing

`make check` covers the backend. Web tests, type checks and database integration tests run separately and are not part of this repository's CI, so run the ones that match your change:

- [Web tests and type checks](docs/DEVELOPMENT.md#web-tests-and-type-checks)
- [Integration tests](docs/DEVELOPMENT.md#integration-tests), which need a disposable PostgreSQL database
- [Work-search form tests](docs/DEVELOPMENT.md#work-search-form-tests), which need blank agency forms

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `needs linear-bits checked out beside linear-job` | The host checkout is missing or renamed | Clone `linear-bits` next to this directory |
| `Only one of ../linear-erp and ../linear-job is checked out.` | LinearBits builds with both or neither | Clone `linear-erp` too |
| `jobs: embedded runtime not compiled into this binary` | The server was built without Jobs | Rebuild with `-tags jobs_embedded` |
| `feature temporarily unavailable` | A Jobs feature flag is off | Turn it on at `/admin/flags` |

The development guide has the [full list](docs/DEVELOPMENT.md#troubleshooting). For anything else, see [Support](SUPPORT.md).

## Security

Report vulnerabilities privately, as described in the [security policy](SECURITY.md). Never include real résumés, applicant records or keys in an issue.

## Release and deployment

The web app, console and API ship with the LinearBits host. To identify the live Jobs version, look up `linear-job` in the host's [workspace revisions file](https://github.com/LinearBits/linear-bits/blob/main/.github/workspace-revisions.json) at the deployed host commit. Check the license map at the exact revision you use. See the [host deployment guide](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md).

## Licensing

The [Business Source License 1.1](LICENSE) (`BUSL-1.1`) covers the [designated application code](LICENSE-MAP.md#application-code). It permits copying, modification, redistribution and non-production use. The production grant covers personal, noncommercial study and closed, no-fee courses at nonprofit educational institutions for their students and teaching staff. For other production uses, including a competing hosted service, you need [separate permission](COMMERCIAL-LICENSE.md) unless you already hold the necessary rights.

Each covered version becomes available under [GNU AGPL version 3 only](LICENSE-AGPL) on December 15, 2030 or the fourth anniversary of its first public BSL distribution, whichever comes first. Until then the covered code is source available. [Canvas](LICENSE-CANVAS.md), separate packages, content, artwork, [marks](TRADEMARKS.md) and [third-party materials](ATTRIBUTIONS.md) have their own terms. [Earlier grants](LICENSE-MAP.md#earlier-grants) remain in effect.

See [NOTICE](NOTICE), the [contributor agreement](CLA.md) and the [source release checklist](RELEASE_CHECKLIST.md).
