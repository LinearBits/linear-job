# Linear Jobs architecture

This is the canonical design reference for Linear Jobs. The host platform's
[architecture](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#jobs) keeps
only the integration contract (build tags, `shared/jobcontract`, OSS stubs, schema ownership). Paths
below are relative to this repository unless they start with `../linear-bits/` (the host checkout).

For setup, tests and troubleshooting, read [Development](DEVELOPMENT.md). For environment variables,
read [Configuration](CONFIGURATION.md).

## Contents

- [System overview](#system-overview): [components](#components), [request path](#request-path), [backend packages](#backend-packages), [background workers](#background-workers)
- [Product and runtime behavior](#product-and-runtime-behavior)
  - Foundations: [the Jobs surface](#the-jobs-surface), [application eligibility](#application-eligibility), [release flags and access](#release-flags-and-access), [workspaces and routes](#workspaces-and-routes), [account data and credits](#account-data-and-credits), [links between Learn and Jobs](#links-between-learn-and-jobs)
  - Private data: [private workspace](#private-workspace), [private tracker and follow-ups](#private-tracker-and-follow-ups)
  - Résumé Studio: [the editor](#résumé-studio), [library and starters](#résumé-library-and-starters), [original files](#original-résumé-files), [upload budgets](#upload-budgets), [deleting and restoring](#deleting-and-restoring-a-résumé), [saving and importing](#saving-and-importing-a-résumé), [reprocessing](#reprocessing-a-saved-résumé), [source layout](#source-layout), [templates](#résumé-templates)
  - Pipeline: [table and board](#pipeline-table-and-board), [live updates](#live-updates), [lifecycle rules](#pipeline-lifecycle-rules), [forwarded recruiter mail](#forwarded-recruiter-mail), [changing and deleting applications](#changing-and-deleting-applications), [work-search record](#work-search-record), [one application per job](#one-application-per-job), [lead details, follow-ups and fast-track](#lead-details-follow-ups-and-fast-track)
  - Interface: [design rules](#design-rules), [navigation](#navigation), [shared controls and unsaved edits](#shared-controls-and-unsaved-edits), [ready text in forms](#ready-text-in-forms), [page frame and header](#page-frame-and-header), [Home and data freshness](#home-and-data-freshness)
  - Finding jobs: [Companies & Jobs and Salaries & offers](#companies--jobs-and-salaries--offers), [Job Companion captures](#job-companion-captures)
  - AI Apply: [how it submits](#ai-apply), [pacing](#ai-apply-pacing), [plan and review](#ai-apply-plan-and-review), [learning from the candidate](#ai-apply-learning), [queue and activity](#ai-apply-queue-and-activity), [AI providers](#ai-providers), [answers and runner safety](#answers-and-runner-safety), [apply identity](#apply-identity)
  - Mail, documents and preparation: [mock interviews](#mock-interviews), [apply inbox](#apply-inbox), [apply preferences and applicant profile](#apply-preferences-and-applicant-profile), [application kits](#application-kits), [sharing and translating a résumé](#sharing-and-translating-a-résumé), [role searches](#role-searches), [daily limits](#daily-limits)
  - Connections and settings: [connected assistants](#connected-assistants), [Telegram](#telegram), [settings and guided setup](#settings-and-guided-setup)
  - Operations: [what Jobs shares with Learn](#what-jobs-shares-with-learn), [operator console](#operator-console), [policy rules](#policy-rules), [retired catalog ingest](#retired-catalog-ingest)

## System overview

Linear Jobs can run embedded inside the LinearBits host (`linear-bits`) or standalone via
`backend/cmd/server` and `backend/cmd/migrate`. When embedded, the host compiles the Go backend into
its API binary and bundles the React app into its web client. This repository owns the Jobs routes,
workers, screens, rules, and co-located `backend/db/migrations/jobs/` migrations. It supports a
dedicated `JOBS_DATABASE_URL` pool, transport-agnostic ports over `shared/jobcontract/httpport`,
unified top-level RFC 7807 `Problem` errors (`shared/httputil`), and structured logging
(`shared/logging`, `ScopeJobs`). The host owns sign-in, core schemas, billing, mail delivery, file
storage and release flags.

```mermaid
flowchart LR
  subgraph browser["Member's browser"]
    app["Jobs app (web/apps/jobs)"]
    companion["Job Companion extension"]
  end
  operator["Operator console (web/jobsPlatform)"]
  assistant["Connected assistant (MCP)"]
  recruiter["Employer and recruiter mail"]
  subgraph host["linear-bits API process"]
    contract["shared/jobcontract"]
    mcp["Host MCP and OAuth server"]
    hub["Jobs hub (backend/hub.go)"]
    workers["Jobs background workers"]
  end
  db[("PostgreSQL: jobs schema")]
  files["Host file storage"]
  mail["Host mail service"]
  parser["Résumé file service (optional)"]

  app -->|"/api/jobs, /api/resumes, /api/employer"| hub
  companion -->|"/api/extension/v1"| hub
  operator -->|"/api/jobs/admin"| hub
  assistant --> mcp
  mcp -->|"tools and resources"| hub
  recruiter -->|"inbound webhook"| hub
  contract --- hub
  hub --> db
  hub --> files
  hub --> parser
  workers --> db
  workers --> mail
```

### Components

| Component           | Location                                                | Role                                                                                                                                                                |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Go runtime          | `backend/`                                              | Module `github.com/LinearBits/linear-job`. `backend/register.go` registers it with `jobcontract.RegisterProvider` when the host is built with `-tags jobs_embedded` |
| Jobs app            | `web/apps/jobs/`                                        | React app under `/jobs`, imported by the host as `@jobs/*`                                                                                                          |
| Operator console    | `web/jobsPlatform/`                                     | Jobs tab of the host's admin console, imported as `@jobs-platform/*`                                                                                                |
| Module manifests    | `web/modules/career/`                                   | `module.ts` files the host discovers at build time                                                                                                                  |
| Host contract       | `../linear-bits/backend/shared/jobcontract/`            | Go interfaces both sides compile against: `Runtime`, `Deps`, `Config`, `Worker`                                                                                     |
| Database migrations | `backend/db/migrations/jobs/`                             | Co-located `jobs` schema migrations registered into `shared/migrate` alongside the host's core migrations                                                                           |
| Job Companion       | `browser/extensions/job-companion/` | Browser extension that captures postings and runs AI Apply in the member's own Chrome                                                                               |

### Request path

`Hub.Register` in `backend/hub.go` mounts every route behind up to four checks, in this order:

1. The `jobs` release flag. While it is off, the API answers 503 with `Retry-After: 60`.
2. The audience. While `jobs_customers` is off, only the platform owner and admins get through.
   Others get 403 with `Jobs is in admin preview`.
3. The module flag for the route's feature, such as `jobs_inbox`. A switched-off module answers 503
   with `feature temporarily unavailable`.
4. An impersonation check. Routes that read private mail or act for the member refuse a support
   session with 403.

Connector routes, public résumé pages, the inbound mail webhook, the redemption of a Job Companion
pairing code and the private workspace skip the audience check. The private workspace checks for its
one designated account instead. The rules live in `backend/guard.go` and `Hub.Register`.

### Backend packages

| Package                                   | Contents                                                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/` (package `jobhub`)             | Composition root: hub, provider registration, guards, workers, account export, search and ownership checks                             |
| `backend/jobs/`                           | Applications, follow-ups, AI Apply, extension API, credits, kits, letters, mock interviews, Telegram, MCP tools and operator endpoints |
| `backend/jobs/policyrules/`               | Sponsorship, clearance, citizenship and scam wording shared with Job Companion                                                         |
| `backend/resume/`                         | Résumé storage, parsing, tailoring, templates, exports, sharing and trash                                                              |
| `backend/employer/`                       | Hiring workspace, postings, applicants and the ERP link                                                                                |
| `backend/mailinbound/`                    | Inbound mail webhook, classification and forwarding                                                                                    |
| `backend/notify/`                         | In-app notifications and the notification email outbox                                                                                 |
| `backend/privacy/`                        | Account export and erasure plans for the `jobs` schema                                                                                 |
| `backend/access/`, `backend/eligibility/` | Plan checks and posting-age rules                                                                                                      |
| `backend/internal/`                       | Helpers that only this module may import: database access, AI prompts, posting parsing, the private workspace and architecture tests   |

The tests in `backend/internal/archtest` (`make backend-arch`) fail when a package imports one it
should not, when a production file grows past 600 lines without an existing exception, or when a
query reaches a table outside its owner.

### Background workers

`Hub.Workers` lists the loops the host runs. Each one skips its pass while its flag is off.

| Worker                       | What it does                                                                                                    | Flag              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------- |
| `jobs-pipeline-lifecycle`    | Closes silent applications hourly and prunes expired usage rows and tokens                                      | `jobs`            |
| `jobs-email-apply`           | Sends applications that go out by email and retries failures                                                    | `jobs_ai_apply`   |
| `jobs-ai-apply-sweep`        | Releases expired runner leases and fails runs that waited too long for the candidate, so neither holds a credit | `jobs_ai_apply`   |
| `jobs-apply-identity`        | Gives members an apply address and username                                                                     | `jobs_ai_apply`   |
| `jobs-interview-reminders`   | Reminds candidates about upcoming interviews                                                                    | `jobs_interviews` |
| `jobs-in-progress-reminders` | Reminds candidates about applications left in progress for a day or more, at most three times each              | `jobs`            |
| `jobs-company-stats-sync`    | Gently refreshes open-role summary stats across readable company boards on a weekly cadence (stats only)        | `jobs`            |
| `jobs-mail-forward`          | Copies apply mail to the member's account address                                                               | `jobs_inbox`      |
| `jobs-telegram`              | Sends the daily Telegram summary                                                                                | `jobs_connectors` |
| `jobs-resume-recovery`       | Recovers interrupted résumé processing every minute and purges expired trash every hour                         | none              |
| `jobs-erp-sync`              | Reconciles linked hiring teams with the ERP                                                                     | `jobs_hiring`     |
| `jobs-notification-email`    | Delivers queued notification email. Runs only when mail is configured                                           | `jobs`            |
| `jobs-admin-tasks`           | Lets running background tasks finish at shutdown                                                                | none              |

## Product and runtime behavior

### The Jobs surface

Jobs (`/jobs`) is LinearBits' job-hunting workspace. Members collect roles from any website, track
them through a pipeline, prepare résumés and letters, and follow up on time. It is a sealed app
surface like the admin console: `web/apps/jobs/` (alias `@jobs`, with OSS stubs in
`../linear-bits/web/src/lib/jobsPlatform/unavailableJobs/`) owns its own router under `/jobs`
(`web/apps/jobs/JobsApp.tsx`, with paths in `web/apps/jobs/jobsPaths.ts`). The learner app reaches
it only through the lazy imports in `../linear-bits/web/src/shell/routing/pages/JobsRoute.tsx`. It
renders inside Learn's chrome with Learn's session, components, design tokens, toasts, analytics,
and checkout; its own styles are scoped under `.jobs-app`. The API is `backend/`
(`github.com/LinearBits/linear-job`, injected via `-tags jobs_embedded` through
`../linear-bits/backend/shared/jobcontract`) on the `jobs` schema (see
[DATABASE.md](https://github.com/LinearBits/linear-bits/blob/main/docs/DATABASE.md)). Jobs pages
remount on a session or account change so in-memory application, letter, and profile data cannot
carry into another account; shared provider settings remount on account change as well.

In Hiring, the activity bell keeps the latest 20 events for the selected organization. All and
Unread show the counts for this feed. Search matches the title, message or destination, and opening
an update takes the employer to the relevant workspace and marks that event read.

The server does not crawl job boards. It asks an employer's public board for its list of titles only
when a member looks at that employer, and never keeps a description (see
[Companies & Jobs](#companies--jobs-and-salaries--offers)). Roles enter the pipeline from Job Companion, a pasted link, a
form filled in by hand, a forwarded recruiter email or an employer posting made in Hiring.

### Application eligibility

Application eligibility is separate from source availability. `backend/eligibility/eligibility.go`
decides it, and `web/apps/jobs/shell/jobs/data/jobEligibility.ts` mirrors the rules in the browser.

| Category     | When                                                                                              | New applications                                |
| ------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `current`    | Active and under 30 days old                                                                      | Allowed                                         |
| `evergreen`  | Active, 30 to 89 days old, confirmed within the past 48 hours and at least 7 days after discovery | Allowed                                         |
| `old`        | Active, 30 to 59 days old, not evergreen                                                          | Blocked                                         |
| `very_old`   | Active, 60 days or older, not evergreen                                                           | Blocked                                         |
| `unknown`    | Active, with no publication date or one in the future, and first seen under 30 days ago           | Allowed, with a note to check with the employer |
| `unverified` | The source can no longer be checked                                                               | Blocked                                         |
| `closed`     | Any other status                                                                                  | Blocked                                         |

A confirmation dated in the future is invalid. At 90 elapsed days all new applications are blocked.
These rules cover assisted, first-party, email, and AI Apply. Queue execution and email delivery
recheck availability; existing submissions and pipeline history remain readable. Age uses the
earliest known publication or first-seen timestamp, so changing a posting date cannot reset its age.
A missing publication date stays labeled unknown. The first-seen date still controls eligibility.
The browser also evaluates elapsed age, so an older response cannot reopen an expired posting.

### Release flags and access

Jobs is open to everyone by default. The `jobs` flag closes the whole module, admins included.
Turning **Jobs for everyone** (`jobs_customers`, on by default) off at `/admin/flags` makes it an
admin preview again: only the platform owner and admins who are not impersonating can open `/jobs`,
see its navigation, or call its API (others get a 404 page and a 403 from the API). Each major part
has its own flag in the Jobs group, on by default; see [FEATURE-FLAGS.md § Jobs module
flags](https://github.com/LinearBits/linear-bits/blob/main/docs/FEATURE-FLAGS.md#jobs-module-flags).

| Flag               | Part                                                   |
| ------------------ | ------------------------------------------------------ |
| `jobs_resumes`     | Résumé Studio                                          |
| `jobs_ai_apply`    | AI Apply and match preferences                         |
| `jobs_inbox`       | Apply inbox                                            |
| `jobs_interviews`  | Interviews and the scheduler                           |
| `jobs_market`      | Salaries & offers                                      |
| `jobs_writing_kit` | Profile and answers, cover letters, templates and kits |
| `jobs_hiring`      | Hiring workspace                                       |
| `jobs_extension`   | Job Companion                                          |
| `jobs_connectors`  | Connected assistants and Telegram                      |

AI résumé tools follow the `ai_resume` entitlement (`GET /api/jobs/access`, whose `unknown` state
means the plan could not be read and the client asks again).

### Workspaces and routes

| Workspace     | Routes                                                                                                                                                                                                          | What is there                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home          | `/jobs`                                                                                                                                                                                                         | **Follow-ups** (what is due and why, with Done and Snooze, then what comes next) beside **Pipeline** (every stage with its count, the weekly goal, and the latest jobs with their source website and match). Below them: next steps, customizable cards for interviews, résumé, watchlist and inbox, then the Job Companion switch (Ask me or Automatic; neither until the member picks one). The signed-out host opens the public overview with links to search and the pipeline |
| Pipeline      | `/jobs/pipeline`, `/jobs/pipeline/follow-ups`, `/jobs/pipeline/inbox`, `/jobs/pipeline/interviews`, `/jobs/pipeline/interviews/mock`, `/jobs/pipeline/scheduler`, `/jobs/pipeline/network`, `/jobs/work-search` | Applications as a table or board, follow-ups, the apply inbox, interviews with a persistent prep checklist, mock interviews, the scheduler, contacts, and US unemployment work-search records                                                                                                                                                                                                                                                                                     |
| Find jobs     | `/jobs/search`, `/jobs/companies`, `/jobs/market`, `/jobs/market/salaries`                                                                                                                                      | Companies & Jobs: the employer directory, open-role counts and titles, links that run your search on other job sites, and a form for adding a job by hand. Then Salaries & offers (the offer calculator and official pay bands). `/jobs/companies` redirects to `/jobs/search`                                                                                                                                                                                                    |
| Apply Kit     | `/jobs/resumes`, `/jobs/apply/profile`, `/jobs/apply/cover-letters`, `/jobs/apply/templates`, `/jobs/apply/kits`, `/jobs/apply/ai`                                                                              | Résumé Studio, the Writing Kit and AI Apply, in the order a search uses them. `/jobs/apply` opens AI Apply                                                                                                                                                                                                                                                                                                                                                                        |
| Hiring        | `/jobs/employer/*`                                                                                                                                                                                              | Roles, candidates, messages, team and settings for employers (see [hiring with the ERP](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#people-and-hiring-across-learn-jobs-and-the-erp))                                                                                                                                                                                                                                                                |
| Utility pages | `/jobs/settings/*`, `/jobs/get-started`, `/jobs/overview`, `/jobs/connect`, `/jobs/private-workspace`                                                                                                           | Settings, guided setup, the product overview, an [assistant consent page](#connected-assistants) and the private workspace                                                                                                                                                                                                                                                                                                                                                        |
| Public pages  | `/jobs/r/{slug}`, `/jobs/offers/s/{slug}`, `/jobs/legal/browser-extension-privacy`, `/jobs/support/browser-extension` | A shared résumé, a shared offer comparison, and the Job Companion privacy and support pages. They load without the Jobs bundle |

The Hiring activity feed subscribes for domain-verified and manually verified organizations. It shows earlier events as read and marks new arrivals unread. Switching organizations clears the previous activity.

The Hiring workspace shows a KPI strip, stage balance bars and role status pills. Candidates can be
triaged from the keyboard (`j`, `k`, `Enter`), compared, and opened directly with `?applicant=<id>`.
Adding a teammate, by email or by account, always sends an invitation: the invitee accepts or
declines it in Hiring Studio (`GET /api/employer/invitations`,
`POST /api/employer/invitations/{memberId}/accept` or `/decline`, refused while impersonating), and
only an address its account has confirmed can answer it. One account creates at most 10 companies;
operators are exempt.

### Account data and credits

Private role notes and the interview prep pad are saved to the account
(`backend/jobs/device_notes.go`: `GET|PUT /api/jobs/role-notes/{jobId}` and
`GET|PUT /api/jobs/interview-pad`). The browser keeps a copy under an account key and retries a failed
save (`web/apps/jobs/shell/deviceNotes/deviceNotesSync.ts`). Guest notes stay on the device and are
uploaded after sign-up. An operator impersonating a member can read these notes but not change them.
Older notes without an account key are not imported automatically because their owner cannot be
established; in Job Companion (`Settings → Manage local data`), an owner can explicitly preview,
download, restore into their connected account, or discard any `legacy:unidentified` browser archive.

Role-readiness snapshots also use account-and-job keys; older unscoped snapshots are not imported.
Résumé enrichment fills blank preferences without replacing explicit choices, identifies current
employment only from ongoing roles, and scopes cached candidate details to the owning profile.
Delayed language suggestions cannot override a manual selection or survive an account change. AI
Apply stops queueing when a configured reapply-history check fails. Negotiation drafts mention a
competing offer only when the candidate provides its amount. Public résumé credential opt-outs
acknowledge successful persistence; failed writes return an error. Billing and résumé day-streak
summaries count distinct consecutive activity dates, not consecutive correct answers.

Apply credits refill on the 1st of each UTC month (`monthlyCreditPeriodRef`) for plans with a
monthly allowance; staff see their real monthly allowance (200), and only a plan with no
`job_applies` cap reads "Unlimited". Legacy staff monthly grants of the unlimited sentinel
are corrected to a total of 200 for each affected calendar month, preserving other ledger entries
and keeping balances nonnegative. The first balance is on the ledger as `initial_grant`, so the
ledger adds up to the balance. The badge shows spendable credits and the credits open AI Apply runs
hold. A job's drawer excludes its own run from that reservation check. The credits endpoint reads
the balance, reservations, and recent ledger from one snapshot and keeps the balance visible if the
activity read fails. Open Jobs tabs refresh after local credit changes, when brought into focus, and
at the UTC month boundary. Assisted Apply opens a browser tab and records the action without using a
credit. The user finishes and submits the form on the employer’s site. An inbox outage leaves AI
Apply history, cancellation, and held email review accessible. The overview reports an unavailable
credit balance explicitly, and inbox provisioning moves through members by their last attempt so
persistent failures cannot hold up newer accounts.

### Links between Learn and Jobs

Learn links into Jobs without importing `@jobs`:
`../linear-bits/web/src/lib/navigation/jobsRoute.ts` holds the Jobs paths Learn may link to
(`jobsLink`, `jobsAtCompanyLink`, `jobsForSkillLink`), pinned to `web/apps/jobs/jobsPaths.ts` by
`web/apps/jobs/jobsPaths.test.ts`. Learn's command palette and Profile page use those links.
`../linear-bits/web/src/platform/api/jobsSummaryApi.ts` reads Jobs data for Learn's header, which
uses the résumé summary to suggest a programming language. The other direction goes through Learn's
own stores: Job tracker › Interviews offers the next scheduled interview as Learn's interview
(`web/apps/jobs/shell/pipeline/interviews/learnInterviewBridge.ts` writes the learn profile's
`interviewDate`, and `targetCompanyId` when the employer is one of Learn's interview companies), so
the dashboard countdowns and company practice plan follow the real loop.

### Private workspace

The optional **Private workspace** at `/jobs/private-workspace` opens from the workspace menu. It
combines a separate read-only archive with an encrypted, editable tracker. The menu checks
`GET /api/jobs/private-workspace/access`. The index and `/files/{id}` endpoints independently
require a signed-in, verified platform owner or admin matching the configured email. Other admins,
impersonated sessions, suspended accounts and extension credentials have no access. The host injects
a dedicated archive reader and key through `jobcontract.PrivateWorkspace`. Development on loopback
can use a read-only local directory. Missing configuration
disables the workspace. Its files are never part of résumé storage, public profiles, account
exports, AI context, search indexing or the browser extension.

The encrypted manifest holds the original relative paths and opaque file IDs. Each read
authenticates the object with AES-256-GCM using its storage key as associated data. Downloads must
also match the manifest size and SHA-256. Responses prohibit caching. The app displays the archive
inside an analytics-blocked section and resets its in-memory state on account changes. Returning
tabs must revalidate access before revealing content again. Imported HTML contributes only text,
permitted links and structured fields. Saved scripts and spreadsheet formulas never run. The records
browser opens combined PDFs at the referenced page, searches original metadata and displays archived
correspondence without sending mail. DOCX, ODT and RTF previews use the in-browser document reader.
HEIC and TIFF previews depend on browser support. Every entry retains its original download.

### Private tracker and follow-ups

On the first authorized Jobs visit, the app reads the archive's unique tracker, opens any existing
encrypted browser draft through `POST /api/jobs/private-workspace/tracker/{id}/open` and creates a
private tracker in Jobs. A draft is removed only after its exact contents are imported successfully.
A separate draft found after initialization stays on its original device and the tracker displays a
warning. The archive stays unchanged. The tracker still uses its original column definitions, other
sheets and document links. The queue and reminders operate on the saved Jobs data after
initialization.

`GET` and `POST /api/jobs/private-workspace/follow-ups` load and save application rows, review
dates, next steps, activity history and the other sheets' edits. Applying a record saves it
immediately. The calculator has its own save action. Summaries and pay comparisons are recomputed
locally. **Reset to original** requires typing `reset tracker` and replaces the synced tracker on
every device. **Download XLSX** makes an unencrypted values-only snapshot. The original file remains
available separately.

The server rechecks the current designated administrator, the session's profile ID against
`X-Jobs-Profile` and the authenticated archive index on every read and write. The
`jobs.private_follow_ups` table holds a single ciphertext per profile. A dedicated
HKDF-derived AES-GCM key authenticates the data against the profile, file ID, workbook hash and
revision. SQL checks the previous revision atomically, including initial creation. A stale write
returns 409. A changed archive or key cannot silently replace an existing tracker. The account
erasure plan deletes this row.

The Jobs bell and Home show counts from
`GET /api/jobs/private-workspace/reminders?today=YYYY-MM-DD`. A visible session checks every minute,
after edits and upon return to the tab. Changes broadcast a wake-up signal without record data. The
queue at `/jobs/pipeline?followups=1` shows due and overdue reviews alongside normal items.
**Private** also shows upcoming and completed reminders. Private rows never enter the shared queue
API, Companion, MCP, AI drafting, inbox, emails, reports or general account exports. Marking inbox
notifications read does not complete a private reminder. These are in-app reminders only. When Jobs
is closed, missed reviews appear on the next authorized visit.

- Explicit review dates win. An undated New or Verify lead starts today, Interview and Offer
  tomorrow, and Waiting in three days. Applied uses the application date when available and
  otherwise today, plus three days for contract, part-time or First priority, and seven days for
  other roles.
- **Snooze 3d** moves the review three calendar days from today. **Log outreach** records contact
  and schedules another review in five days. It sends no message.
- **Done** stops reminders until a new date, stage or next step is saved. Closing an application
  removes it from the queue. Reopening it in the tracker resumes scheduling.

### Résumé Studio

New blank drafts and imports without a more specific design open in Modern. The Sections tab lets users override the template bullet style with round, square or dash markers. Resetting a section restores the template default. The editor, PDF and Word exports use the saved section styles. Existing documents retain their saved design.

Résumé Studio is one page for editing and tailoring (`web/apps/jobs/shell/resumes/ResumeEditor.tsx`,
`web/apps/jobs/shell/resumes/studio/studio-compact.css` and
`web/apps/jobs/shell/resumes/encyclopedia/`). The résumé page fills the center and is edited in
place (`EditableResumeCanvas` `variant="studio"`, a true 8.5in page fitted with CSS `zoom`).

The account library defaults to four live source résumés on Free and twenty on Pro and for the active platform owner. The Jobs migration updates the previous Pro default in the shared catalog. A positive configured slot limit applies to the member’s uploads, drafts, restores and quota display. The database enforces this quota for uploads, drafts, and restores; the owner's
studio reads the current limit from `GET /api/resumes/quota`.

**Layout**

- A single 36px command bar sits above the page: back, inline title and résumé switcher, the **Your
  file | Editable** switch, a status chip, strength, the active target job, a variant switcher,
  Export, a ⋯ menu and Save.
- A slim block-tools bar appears only while a block is selected. It offers the Bullet Booster
  (`web/apps/jobs/shell/resumes/customize/BulletBoosterStrip.tsx`, which uses no AI tokens) and a
  one-click AI rewrite.
- The left outline rail (`[`, 36px, opens to 216px) shows completeness, coach notes, unbacked
  skills, how much page space each section uses, and move, copy and hide controls.
- The right edge pairs a drag-resizable inspector (280 to 440px, persisted, `]`) with a 40px strip
  of seven tools: **Edit · Improve · Tailor · Prepare · Encyclopedia · Design · History** (`⌥1–7`).
  Improve also holds Insights, and Tailor also holds Matches. **File**, the import report, opens
  from the page rather than the strip. The order is `DOCK_ORDER` in
  `web/apps/jobs/shell/resumes/studio/StudioDock.tsx`.
- A 26px bottom bar holds words, pages, density presets (Tight, Std, Airy), Shrink to fit, token
  savings, lenses (page breaks, 6-second scan, ATS text), zoom, save state and settings.

**Hover to explain.** Any term on a résumé explains itself: what it is, questions about it, and
where this résumé uses it. Linear Job owns the shared reader, vocabulary and hover cards in
`web/apps/jobs/shell/resume-insight/`. The host provides the live skills and loading hook through
`@/shell/resume-insight` and imports `ResumeDocument` for its interview console.
`ResumeInsightLayer` wraps any drawing of a résumé
and takes an `audience`. A `candidate` (the studio, the parser) sees what to be ready to answer; an
`interviewer` (the recruiter's candidate drawer, the interview console, a shared résumé) sees what
to ask, and can add a question to their list where there is one. Each encyclopedia prompt links
to Practice and Interviewer in Learn using the skill and question IDs. Résumé evidence and
personal questions stay in the reader. Hovering makes no AI call: the text
comes from the Tech Encyclopedia while its `tech` flag is on, and otherwise from the `glossary` the
upload's one reading left in the mapping. Terms are either marked in the page or, on **Your file**
and in the editor, read from the word under the pointer; a PDF page carries its own words over the
picture for this (`web/apps/jobs/shell/resumes/source/PdfTextLayer.tsx`). An ordinary word that is
also a product ("rest", "monitoring") counts only when it is written as a name. The studio adds job
market data to the cards (`web/apps/jobs/shell/resumes/intel/SkillIntelCard.tsx`).

**Tech Encyclopedia.** The studio also reads the `@linearbits/encyclopedia` package to let owners
browse skills, flag listed skills no bullet supports, normalize aliases, suggest adjacent skills for a target job, and write practice
questions (`web/apps/jobs/shell/resumes/prepare/SkillInterviewPrep.tsx`). These checks run without
AI.

**Tailoring** never leaves the page and reuses earlier work to save tokens
(`backend/resume/jd_distill.go`, `backend/resume/tailor_reuse.go`,
`backend/resume/repository_ai_cache.go`):

- The job description is distilled first. Equal-opportunity and benefits text is removed and tech
  aliases are normalized, so small wording changes still hit the cache.
- A cached tailoring for the same résumé revision whose job description is at least 85% similar is
  reused without a model call. **Run fresh AI pass** overrides it.
- A fresh call puts the fixed rules and résumé chunks in a prefix the provider can cache, ahead of
  the distilled job description. The depth modes are **Instant 0-tok**, **Lean Delta** and **Full
  RAG**.
- Each bullet can be compared and reverted in place
  (`web/apps/jobs/shell/resumes/studio/DraftDiffPicker.tsx`). The batch queue
  (`web/apps/jobs/shell/resumes/studio/TailorBatchQueue.tsx`) takes up to five tracked jobs. It loads the saved application description first and falls back to the linked posting when needed.

`?panel=tailor` opens Tailor, `?panel=encyclopedia` opens Encyclopedia and `?panel=matches` opens
Matches. Matches no longer ranks openings on the server. To score a résumé,
open Compare skills on the job card, paste a job description or open the posting with Job Companion. Compare skills loads the selected résumé and role version with the saved description, shows the evidence for matching skills and distinguishes missing evidence from confirmed gaps.

On a saved or in-progress application, choose the base résumé or one of its saved versions. The board scores each role with that selection and reads each distinct document once per response. A submitted card links to the receipt and exact file in AI Apply activity. The runner checks the queued document hash before upload.

Uploads are read field by field ([Reading an upload](#reading-an-upload)): contact headline and
tagline, each role's and school's location, a project's role and link, skills one per item with
their category, and the headings the résumé itself prints. `adoptParsedSectionTitlesOver` moves
those headings into `presentation.sectionTitles` and keeps the user's own renames, so templates and
exports print the same words. AI that is not set up opens an in-place connect dialog
(`web/apps/jobs/shell/resumes/ai/ConnectAIProviderDialog.tsx`). The studio also has a `⌘/` palette,
find and replace, snapshots, and Markdown and JSON Resume export.

### Résumé library and starters

Résumé Studio opens on the library at `/jobs/resumes`
(`web/apps/jobs/shell/resumes/library/ResumeHub.tsx`). An empty library offers file upload, pasted
text, a blank draft and 19 role starters: four drawn ones, then 15 that show the page they create
(`library/roleBlueprints.ts`, `library/moreRoleBlueprints.ts`). The library shows eight and a button
for the rest. Preview shows the real template and sample data without using a slot. After the first
save, the starters become compact preview links and New résumé groups creation actions. Filter, sort
and compare appear with a second résumé. Card and list views share the filter, order and default
résumé across editor visits. At capacity, creation actions disappear. The cover art stays out of the
document and its exports.

On phones, editable drafts open to the form with a section picker and a Preview button. Explicit
tool links and uploaded file previews take priority. Export remains available on small screens, and
Save appears while edits are pending. Text and JSON exports, reading statistics and read-aloud
follow the draft on screen. PDF and Word exports of a tailored draft require applying it or saving a
variant.

The LLM Engineer starter covers retrieval, tool calling and prompt evaluation. Every starter keeps
employers, dates, degrees and results in brackets, as examples to replace. `listResumePlaceholders`
(`ai/resumeAiDiff.ts`) lists every bracket left in the headline, dates, bullets, education,
certificates and papers, and Export warns about them. Guest drafts stay on the device until sign-in.

In the editor form, Add from a template puts one of 15 bullet formulas under a role or project, and
Summary templates fills the summary. A person can save their own bullet or summary and use it in any
résumé (`customize/resumeSnippets.ts`; surfaces `resume-bullets` and `resume-summaries`). A whole
section is not saved as a template.

### Original résumé files

Uploads (`backend/resume/original_file.go`, `backend/resume/source_storage.go`,
`backend/resume/source_compaction.go`) initially keep `jobs.resumes.file_bytes` and a private
object at `private/resumes/{owner}/{résumé}/{sha256}{ext}`, indexed by `identity.user_files`. Owner
downloads, parsing retries, variant attachments and employer submissions resolve private sources
through the same owner-scoped repository. Reads verify size and SHA-256 before returning any object
bytes, falling back to legacy database bytes when available. An unavailable object without a
database copy returns an error, never an empty attachment. Downloads remain `private, no-store`;
public résumé visibility does not expose the source.

`RESUME_OBJECT_STORAGE_PRIMARY=true` enables verified release of database copies only for durable S3
storage; local disk never qualifies. Uploads verify after indexing; a bounded housekeeping pass
checks at most 25 linked originals per minute with a two-minute deadline, advancing past failures so
one broken object cannot starve other files. A conditional update requires the same owner, object
id, key, size and SHA-256 of the actual database bytes. `original_file_verified_at` records
successful release and `file_size_bytes` retains the original size. Failed verification preserves
the database copy. The flag defaults off; see
[DEPLOYMENT.md](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md) before
activation or rollback.

Deleting a résumé keeps its object throughout the recovery window. Purging removes the object and
then its unlinked metadata; failures retain the metadata for a later attempt. Object cleanup has its
own two-minute budget after database cleanup, pages through 100-row batches, and uses at most four
concurrent five-second deletion attempts. A failed object does not stop later pages. Each deletion
locks its metadata and rechecks references before touching storage; another replica skips the lock,
and new foreign-key links cannot appear during deletion. Self-serve closure and admin erasure purge
stored objects before deleting résumé and file-index rows. Employer submissions keep their own
immutable application snapshots.

### Upload budgets

Each signed-in account (`backend/resume/upload_budget.go`) may start 50 preview/upload/reprocessing
attempts totaling 256 MiB per UTC day. The shared PostgreSQL counter reserves before extraction and
does not refund failed attempts; deleting a résumé cannot reset it. Accounting failures stop new
processing with 503, and exhausted daily budgets return 429 with `Retry-After`. The existing
per-address/session API and guest-signup limits remain in force. At most four
preview/upload/reprocessing intakes run per API replica; excess requests receive `extraction_busy`
with a retry delay before multipart bodies are read into memory. This is separate from the existing
two-worker background-processing limit. A database trigger serializes source writes with the
existing owner quota lock and caps all retained originals, including trash, at 512 MiB and 64
documents. The four-live-résumé limit remains separate. Existing files, editing and restoration stay
available; new sources exceeding retained limits receive a specific 409 response. Compaction retains
logical file sizes, so switching to object storage does not erase storage accounting. Upload
counters contain no document content and are erased on account closure.

### Deleting and restoring a résumé

A deleted résumé can be restored (`backend/resume/trash.go`). `DELETE /api/resumes/{id}` sets
`resumes.deleted_at`; every read treats the row as gone (library, Home, matching, kits, share links,
AI Apply, the extension, employer applications), while its file, edits, tailored versions and
history stay. Only live résumés count toward the four-résumé limit (the quota trigger counts
`deleted_at is null` and also guards a restore). `GET /api/resumes/deleted` lists the owner's
deleted résumés for 30 days and `POST /api/resumes/{id}/restore` brings one back, or answers 409
`resume_limit_reached` when four live résumés fill the library. The résumé housekeeping worker
(`jobs-resume-recovery`) purges rows past the window every hour (their chunks, variants, snapshots,
AI cache and scores cascade; links from applications and searches clear) and then the stored
originals no résumé links. The studio offers Undo on the deletion notice and a Recently deleted list
under the slots.

### Saving and importing a résumé

**Saves cannot overwrite newer edits.** The studio sends the `mappingVersion` it last read as
`expectedVersion` on `PUT /api/resumes/{id}`; when another tab or device has saved since, the server
answers 409 `resume_version_conflict` and writes nothing. The editor then stops autosave and offers
**Reload** (the server's copy) or **Keep mine** (save again without the version).

**File imports require an active AI key** (`backend/resume/api_upload.go`). The library, pasted text
and update dialog check `GET /api/resumes/ai-route` before accepting input. `POST /api/resumes` and
`POST /api/resumes/preview` independently resolve the signed-in owner's personal provider or an
eligible staff platform provider before reading the multipart body or reserving budget. A missing
key returns 403 (`resume_ai_key_required`). The document reader extracts text and the selected LLM
[reads it once](#reading-an-upload). Extraction errors, provider failures and empty readings leave the library
unchanged. The reader rejects a date range in place of an employer or job title, including
year-month ranges such as 2026-06 to Present. A successful import saves the original and the AI
mapping together. A preview returns the sections for review without saving.
`POST /api/resumes/drafts` saves structured manual drafts, starters and copies without uploading a
file or using AI. Guests can edit local drafts. Older guest source files stay on-device until a key
is available.

### Reading an upload

An LLM is the only thing that turns résumé text into sections, in Jobs and in Learn alike. Both use
`../linear-bits/backend/shared/resumeread` (here through `readResume` in
`backend/resume/reading.go`); no rule-based parser stands behind it, so a failed reading is an error
the person sees, never a guess. One call does everything:

- The file goes in as numbered lines, and the reply points at line numbers instead of repeating the
  text, so bullets and summaries come back exactly as written and cost almost no output tokens.
- The instructions come first and never vary, so a provider can cache them.
- Lines no section claimed are listed for the person (`diagnostics.unplaced`) rather than dropped.
- The reply also explains the résumé's terms for the hover cards (`glossary`: what a term is and two
  questions about its use here). While the `tech` flag is on, the encyclopedia covers common tools
  and the glossary holds up to 10 specialist terms. While it is off, the glossary also covers the
  languages, frameworks and tools, up to 16 terms, which makes the reply roughly half as long again.
  Turning the flag on or off affects later readings only.
- The same file read again with the same model reuses the last reading, so preview then save is one
  call. An explicit retry always asks again.

### Reprocessing a saved résumé

A retry (`backend/resume/processing.go`, `proposal.go`, `grounding.go`) checks the key again before
spending an attempt. An initial AI reading can populate a legacy unedited draft. For subsequent
readings the server offers a proposal for review. It stores the proposal as `resumes.parse_proposal`
(`{mapping, parseMode, diagnostics, reviewReason, basedOnVersion, createdAt}`, owner-only; list rows
carry `hasParseProposal`); the mapping, its version and its chunks stay as they were. A reading that
says the same thing on the page (tags, weights, template and look ignored) leaves no proposal. A
save while the file is read keeps `parse_status = 'processing'` and the reading still lands (the
proposal write has no version guard); a failed run that lost the version race only settles the
status. Every proposal runs an exact-text check (`groundMapping`): any parsed value not found in the
extracted text as whole words ("Java" is not found in "JavaScript") is listed in
`diagnostics.ungrounded` as `{path, text}`, with dot paths into the mapping
(`experience.2.bullets.3`); case, whitespace, wrapped lines, NFKC forms, typographic quotes/dashes,
ligatures and list glyphs are ignored, and a multi-word value also matches letter-spaced text.
`POST /api/resumes/{id}/parse-proposal/accept` (`{mapping, expectedVersion, proposalCreatedAt}`, 409
when stale or when a different reading is waiting) applies the reviewed mapping with the résumé's
current template and look (the reading's section titles only fill unnamed sections), re-runs the
check, rebuilds the chunks and saves the previous mapping as a history snapshot in the same
transaction; `…/parse-proposal/dismiss` (`{proposalCreatedAt}`) drops it.
`POST /api/resumes/{id}/process` runs this background processing. If the reading fails, the saved
résumé stays as it was and the failure is shown. In Résumé Studio
(`web/apps/jobs/shell/resumes/source/OriginalFileView.tsx`, `web/apps/jobs/shell/resumes/proposal/`)
an owner's uploaded résumé opens on **Your file** — the PDF from `/source` drawn page by page with
pdf.js (`web/apps/jobs/shell/resumes/source/PdfPages.tsx`; `pdfjs-dist` and its worker load on first
use through `web/apps/jobs/shell/resumes/source/pdfjsLoader.ts`, outside every route chunk and the
precache; a file pdf.js cannot open falls back to the browser's viewer, or an Open/Download card
where `navigator.pdfViewerEnabled` is false), a Word file drawn from `/source/layout` — with
**Editable version** beside it (choice kept per résumé in `jobs.resume.view.v1.<id>`); Export offers
"Original file (as uploaded)". A waiting proposal shows a banner and a review dialog comparing it
with the current version section by section, flagged lines marked "Not in your file" with per-line
Remove; the library card shows "Review reading".

Studio-created placeholders (`resume.txt` and legacy `seed.txt`, case-insensitive) open the full
editable résumé directly. The library, File panel, import report and Export menu do not present
these placeholders as uploaded originals. The public directory and Jobs résumé selectors also hide
placeholder names. Guest sign-in sync saves structured drafts through the same endpoint when source
bytes are missing. Application email, runner downloads and Job Companion downloads render an owned
résumé's current saved mapping (DOCX for email, PDF or DOCX for the companion). They do not attach
the seed or stale original bytes; a rendering failure blocks the attachment. The owner-only
`/source` route still returns the unchanged original for viewing and reprocessing.

Changing or unlinking an application's base résumé clears its previous tailored variant unless the
request explicitly supplies a matching pair. Selecting a variant alone also selects its base résumé.
Repository updates reject mismatched pairs, other owners' documents, and deleted bases; both the web
tracker and Job Companion report invalid selections without changing the attachment. Guest tracker
updates also clear an old variant when changing or unlinking the base résumé. A capture from the
extension (`PUT /api/extension/v1/applications/by-url`, `POST …/ai-apply/import-and-queue`) replaces
a linked résumé or variant only with `resumeChosen: true`; without it the ids fill an application
that has none, since older extension versions send the default résumé with every capture.

### Source layout

A new PDF or DOCX upload (`backend/resume/source_layout*.go` and the shared
`../linear-bits/backend/shared/resumekit/pdflayout.go`) starts in template `original`: the layout
reader takes each line's font, size, color and position (PDF) or resolved Word styles (DOCX),
classifies lines (name, contact, heading, entry, bullet…), and stores the distilled design in
`presentation.sourceStyle` plus the matching coarse knobs. `GET /api/resumes/{id}/source/layout`
(owner only) returns that reading for the studio; `POST /api/resumes/preview` returns it as
`sourceLayout` beside, not inside, the mapping, so update-from-file keeps the résumé's design. The
DOCX and PDF exports redraw `original` (and Classic Serif) from one hand-set layout walker
(`backend/resume/handset.go`): the DOCX with the file's named fonts, the PDF with the base-14 family
nearest each, both with its sizes, colors, rules, flush-right dates, bullet and contact separator.
In the studio (`web/apps/jobs/shell/resumes/source/`) the `original` template draws from
`sourceStyle` through `--rs-*` CSS variables, letting a Design change win over the measured value it
replaces; the File panel tells the import as seven steps, redraws each page from the layout reading
with every line tinted by its role, and restores the original look in one click.

### Résumé templates

Twenty-six templates (`web/apps/jobs/shell/resumes/templates/`) are data in `catalog.json` (layout,
header, heading treatment, dates, entry order, faces, sizes, color roles, panel, margins, spacing,
contact order); `backend/resume/template_catalog.json` is a byte-identical embedded copy, and tests
on both sides fail when they drift. `resolveTemplateDesign` applies a résumé's Design choices to a
template (a knob moved off the template's own bucket wins) and is mirrored by the Go exports and the
browser PDF, so the page, the PDF and the DOCX draw the same design. The page renders every template
through one neutral markup driven by `--rs-*`/`--rt-*` variables and `data-rt-*` attributes
(`web/apps/jobs/shell/resumes/templates/resume-templates.css`). Eighteen single-column, ATS-first
templates are public; the multi-column and niche ones carry `public: false` and show only to staff
(`ResumeAiRoute.staff`) or to a résumé already using them, until released by flipping the flag.

Six of the public designs are made for one purpose: Executive Brief, New Graduate, Research CV,
Government, Career Change and Principal Engineer. `templates/templateGuide.ts` says who each design
suits and which sections it is meant to open with. The Design panel's gallery
(`workspace/ResumeTemplatePicker.tsx`) searches those words, filters by purpose, and keeps starred
and recent designs (surface `resume-designs`). Picking a design never moves a section; a button
offers the order the design is made for. The Go side reads its list of templates from the catalog,
so a new design needs a catalog entry in both copies, the id in `templateCatalog.ts`, a guide entry,
and the hint in the AI redesign prompt (`backend/internal/jobai/resume_patch.go`).

### Pipeline table and board

The Applications page has a command row (title, a Table or Board switch, a More menu with CSV and
JSON export, CSV import, insights, refresh and the pipeline rules, and Add application) over a filter
row: search, a Stage pill that lists every stage with its count, Filters, and a Signals menu for
follow-ups, stale and snoozed roles. The board opens with three active stages and reveals the saved and closed
columns on request. Cards show company, location, employment details, time in stage, the next move
and a ⋯ menu. A role can be snoozed for 3 days, 1 week or 2 weeks, and several roles can change
stage together.

Saved roles offer AI Apply in the table, board and application detail when a posting ID or
usable link is available. A recruiter lead without either can still be tracked manually.

The Pipeline table paginates at 25, 50, or 100 rows, with first/previous/next/last controls, a page
jump, a range announcement, and page/size in the URL. Selecting all selects only the current page.
The table scrolls within a bounded area with sticky headings; Board columns scroll independently and
reveal 20 more cards at a time. Loading uses the existing 100-record server batches: a requested
page fetches the rows it needs, while filtering, nondefault sorting, or Board view loads the
remaining batches sequentially. Failed reads stop automatic loading and expose Retry. Loaded counts
remain visible until the account is complete; partial Insights never presents a loaded subset's
response rate as the account headline.

Table, Board, Home and the navigation badge default to active work. **Show history** adds
rejected, withdrawn, unanswered, archived and inactive roles to the list (`?history=1`).
Closed and individual closed-outcome filters also reveal those records. History keeps the
original stage, dates, notes, and contribution to submission totals. Account exports include
history. The server returns `historyReason` per row and `counts.history` by stage for pagination
and the active count. The client subtracts device snoozes separately.

The 60-day inactivity rule covers Saved, In progress and Applied. It uses the application date,
pipeline activity or an explicit restoration. Open reminders, follow-up dates, scheduled or
action-required interviews and active AI Apply runs keep the role visible. Tentative, Interviewing
and Offer stay visible. A stage change or new pipeline activity restores an archived role.
The owner's versioned application PATCH accepts `archived: true` to archive and `archived: false`
to restore or review an inactive role. Restoring a closed role preserves its outcome.
Guest records use local storage. Archive state and review dates are included in account exports.

Pipeline filters retain notes presence, recorded AIApply import notes, rejected versus withdrawn,
inclusive UTC applied-date boundaries, unread email, employer-last mail, and waiting-for-reply mail
in the URL alongside search and stage. Filter/sort/size changes reset pagination; Clear all filters
retains the chosen size. Applied-date sorting puts missing dates last and all sorts break ties by
application id. CSV exports distinguish the current page from all loaded matching rows. Mail badges
read every loaded application in batches of 100 with at most three requests in flight. Loading
another page keeps pending reads. Window focus and explicit refresh reload the badges. Private mail
controls remain hidden for guests and impersonated sessions. Detail sheets add section jumps, exact
applied/update times, import provenance where recorded, a shareable application link, a
single-record CSV, expandable notes, dated-note insertion, and message refresh. Note saving blocks
close/previous/next until it finishes. Long titles wrap, and centered Pipeline dialogs keep their
scroll inside the viewport.

A shared link can open, edit or remove a record beyond the loaded pages. Quick Add saves a selected
résumé on a catalog application using its returned version. If the résumé update fails, the tracker
keeps the job, reports the partial save and stops before queuing AI Apply.

### Live updates

Each visible signed-in tab opens one event stream. The first connection establishes a cursor even
for an empty tracker. Reconnects replay up to 32 changes from the last two minutes. An incomplete
replay sends `application.resync` so the tracker reloads. The tracker combines changed IDs and reads
up to 100 at once with `GET /api/jobs/applications?applicationIds=…`. The `byId` map contains the
member’s applications and an explicit null for each missing or inaccessible ID. A failed read or
omitted key leaves the displayed record intact. If a tab is waiting for a stream slot, another
tab's live event signals it to read fresh data from its own authenticated API. Only the signal
crosses tabs. Interview changes refresh the tracker, requests, calendar and interview-stage list.
When an event overlaps a local save on the same application, the tracker reads the row again
after the save settles so a later edit from another tab wins.

### Pipeline lifecycle rules

Pipeline lifecycle rules (`backend/jobs/pipeline_lifecycle.go`) default to closing Applied entries
as **No response** after 60 days of silence, checked hourly in bounded, row-locked batches. The
signed-in owner can disable this or choose 14–365 days in Settings → Pipeline rules or through
Applications › More › Pipeline rules. Applied needs a known application date. Interviewing closes after half that
window (at least 14 days, so 30 by default), counted from its last stage move, meaningful mail or
interview slot. A late recruiter reply preserves the closed outcome. Silence never reads
`updated_at`: note edits, drafts, catalog matches and automatic acknowledgements do not reset it.
Meaningful recruiter replies and outbound application mail advance activity. Future reminders,
pending interviews and active AI Apply runs hold entries open; Saved, Tentative and Offer are never
aged out. The tracker flags Applied and Interviewing rows quiet for 7 days (follow up) and 14 days
(stale), and times later stages from `pipelineActivityAt`. Explicit reopening restarts the clock
without replacing the original applied date. Automatic transitions and closure reasons enter the
application timeline. No response counts as a submitted application, never an employer reply.

### Forwarded recruiter mail

Forwarding an original recruiter email to the owner's Apply Inbox from their own account or
applicant-vault email (never an apply alias) creates an unsubmitted **Tentative** entry in Saved; a
forward from any other sender is stored as ordinary mail. `backend/jobs/pipeline_forward.go` reads
original From/Subject/Date headers from text or HTML-only forwards and retains them as unverified
provenance separate from editable notes. Exact posting URLs or LinearBits job IDs can fill role,
company, location and description from the visible catalog; arbitrary email URLs are never fetched.
Missing details stay blank. Imports deduplicate by owner and original-message fingerprint, existing
posting URL or catalog job; mail is attached without changing an existing application's stage. The
review endpoint requires role, company, stage and, for submitted stages, the actual application
date. Ordinary application creation rejects the reserved Tentative stage. Tentative entries cannot
bypass review via web or Companion stage changes and are excluded from submission statistics and
work-search records. Both clients stop a stage update if the current application cannot be read, and
Companion stage changes add the same timeline event as web changes. Linking a résumé or variant
requires an available ownership-checking service; unlinking remains available. Forwarded content
cannot automatically change stages or create interviews; automatic direct-mail stage transitions and
interview events (with their scheduling link) require the mail's `In-Reply-To`/`References` to quote
a message the candidate sent on that thread (not an earlier inbound Message-ID, which its sender
chooses) and a meaningful classification. Other interview invites still land in Interviews, but
without the scheduling link, the application or a stage move. Reminder emails never carry a
scheduling link; Interviews shows it in-app. Closed applications keep their outcome unless the user reopens them. Older messages cannot override a newer stage. A meaningful reply clears pending follow-ups. Closing an application cancels pending reminders and interview tasks while keeping their history.

### Changing and deleting applications

Bulk changes use the same stage checks, daily allowance, timeline and live notifications as
single edits. A failed batch read stops all writes. After a successful read, failed items are
reported individually, including forwarded applications that still need review.
Accepting an offer can optionally withdraw every other Saved, In progress, Applied, Interviewing
and Offer role. A late reply leaves a No response role closed until the member reopens it.
Interview debriefs allow past dates but reject local times skipped by a daylight saving change.

Deleting a tracked application returns a conflict while an AI Apply run is queued, running, or
waiting for user input, or while email delivery remains unresolved. Stop the run or resolve the
delivery first; this preserves pending delivery payloads and reconciliation records. The tracker
restores the card after a rejected deletion and displays the server's resolution message.

Re-tracking an existing application checks its current stage under a database row lock before
advancing it, so concurrent pipeline edits cannot be rolled back or terminal stages reopened.
Timeline events use the stage observed under that lock. Creating a tracked application with a
historical applied date saves the row and date atomically. A date-write failure leaves no partial
application; replaying an existing import preserves its original applied date.
Manual tracking, including MCP imports, retains an explicitly supplied historical application date
for completed stages such as Rejected or Withdrawn. Saved and In progress entries remain unsubmitted.

Every application response (list, changed rows, detail, create and patch) carries what the capture
read off the posting, `companyWebsite`, `applyUrl` and `postedAt`, plus `fit`: the main résumé
scored against the saved description (`backend/jobs/application_fit.go`, the scorer behind the
Companion's `POST /api/extension/v1/job-fit`, so both show one number). `fit` is computed on read,
never stored, and is absent when there is no description or the résumé is empty. The pipeline table
sorts on it, cards and Home show it, and the role's detail lists matched and missing skills beside
**AI Apply** and **Apply manually** (the employer form when known, else the listing; the role
becomes Applied only when the user confirms). A manual add may send `description`, which is scored
the same way. A score of 65 or more counts as a strong fit (`STRONG_FIT_SCORE` in
`web/apps/jobs/shell/jobs/data/fitThresholds.ts`).

### Work-search record

The work-search record (`/jobs/work-search`) counts tracked applications plus activities logged by
hand. A signed-in member's hand-logged activities live in
`jobs.jobtrace_work_search_activities` (`/api/jobs/work-search/activities`, at most 2,000 per
member), addressed by the browser-made `wsa_…` id so saves and the one-time upload of a device's log
are idempotent; `web/apps/jobs/shell/hub/workSearch/workSearchStore.ts` applies changes at once,
keeps unsent ones in a per-account device outbox and resends them. Guests keep theirs in
localStorage. The old shared pre-account log is only offered to a signed-in account, never adopted
silently.

By default a member exports the record as a generic PDF or CSV. State-agency forms need optional
blank templates; see [Development](DEVELOPMENT.md#work-search-form-tests).

### One application per job

The pipeline is the record of which jobs a person has already saved or applied to, whichever website
they were found on. `Repository.FindExtensionCapture` answers "is this page already in my pipeline?"
for the status lookup, the by-URL save and the search-card badges. It matches the page address, the
applicant-system id, the employer apply link and addresses in `seenOn` first. When none match, it
matches the job itself: `jobparse.SameJobKey` (employer and title, without legal suffixes, level
spellings, places and requisition numbers) plus `jobparse.CompareJobPlaces`
(`backend/jobs/extension_same_job_repository.go`).

- A sure match (`matchedBy: "sameJob"`) never creates a second application. The first website stays
  the source; the new page fills only blank fields and joins `capture_payload.seenOn` (12 at most),
  which `Application.seenOn` returns.
- An unsure match comes back as `possibleDuplicate` with a `reason`: `another_posting` (a second ad
  on the same website, or another requisition id), `unclear_place` (remote against a city, or
  several saved places), or `older` (last touched over 180 days ago). Nothing is merged; the person
  decides.
- `separate: true` on a by-URL save keeps the page as its own application.
- A capture with `applicationId` joins the page to that application ("same job"), and
  `PATCH /api/extension/v1/applications/{id}` with `undoCapture: true` takes back a job Job
  Companion just added: only while it is under 30 minutes old and nothing has been done with it
  (still saved, no notes, tags, priority or follow-up). The check and the delete share one row lock.
- LinkedIn and Indeed ads opened beside search results are saved under the ad's own address
  (`jobparse.BoardAdURL`), and `jobparse.SameJobSite` treats a board's country hosts, or one
  employer's board on two hosts of an applicant system, as one website.
- Tracking a catalog job (`POST /api/jobs/applications`) returns the application already saved for
  it from another website (`FindSavedSameJob`).
- A job typed in by hand (`POST /api/jobs/applications/manual`) that is already saved answers 409
  `already_tracked` with that application, and the form shows it. `separate: true` adds a different
  opening on purpose; a link that is already saved is still refused.

### Lead details, follow-ups and fast-track

Applications store server-synced lead details: `priority` 1–3, `lead_source`, `employment_type`,
`contract_type`, `work_mode`, `comp_min`, `comp_max`, `comp_currency`, `comp_unit`, `tags`,
`next_follow_up_at`, `next_action` and `snoozed_until`. Employment types are `full_time`,
`part_time`, `contract`, `temporary` and `internship`. Contract subtypes are `w2`, `c2c`, `1099`,
`contract_to_hire`, `freelance` and `fractional`. A lead from a recruiter can be entered without a
public URL (`POST /api/jobs/applications/manual`).

Contacts (`jobtrace_contacts`) track `staffing_agency` and `founder` relationships, `lead_status`,
`next_follow_up_at`, `tags`, and `extension` or `linkedin` as the capture source.

Follow-ups (`GET /api/jobs/follow-ups`, `POST /api/jobs/follow-ups/act`) combine explicit dates, a
default cadence (three days for contract, part-time and first-priority leads), and contacts that are
due. Done, snooze, logged outreach and email sent from the apply inbox sync across devices (each one
on an application publishes `application.changed` to its open tabs), and a draft can be polished with
AI. The follow-up list sends the scheduled date with Done and Snooze. Snoozing an upcoming
application follow-up adds the requested days to its due date. A closed application must
be reopened before a follow-up can be snoozed. The web app, Job Companion and MCP use the
same scheduling rules. Done clears the selected
reminder and preserves other future commitments.

Fast-track planning (`GET /api/jobs/fast-track/daily-plan`, `POST /api/jobs/fast-track/playbook`)
returns a daily plan, a per-role speed score, LinkedIn people-search links that nothing is fetched
from, matching contacts, and outreach scripts by role and job type. Conversion by job type and lead
source comes from `GET /api/jobs/analytics/velocity`.

Job Companion shares this state through
`/api/extension/v1/{follow-ups,follow-ups/act,daily-plan,fast-track/playbook,goal,network/overview}`
and advertises the `followUpSync`, `fastTrack` and `personClipper` capabilities to the web app.

### Design rules

Jobs inherits Learn's selected palette, including color-blind mode. Use `--accent` with
`--accent-contrast` on solid actions, `--accent-text` on neutral surfaces, and `--ring` for focus.
The same convention applies to status colors such as `--bad`, `--bad-contrast`, and `--bad-text`.
`web/apps/jobs/styles/jobs-design.css` pairs sky blue navigation, headings and labels with the
selected theme accent for current tabs, footer actions and selections (green by default).
Monochrome gray and color-blind modes use the theme's accent ink in place of sky blue.
`jobs-fields.css` colors the outer control, keeps inner editors transparent and uses the theme's
focus and error colors. Jobs dialogs and sheets inherit the same palette through their own
`.jobs-app` roots. Keep the brand gradient for artwork and AI affordances. Mix colors in `oklab`.
Company initials tiles (`Monogram` in `web/apps/jobs/shell/hub/shared/hubUi.tsx`) take a stable
green/aqua/sky tint per name. Cards use neutral surfaces and shared hairlines. Primary actions use
the theme accent and contrast pair. Every `JobsCommandRow`
(`web/apps/jobs/design/components/JobsCommandRow.tsx`, styled by
`web/apps/jobs/styles/jobs-command.css`) is a flat, compact row (title, stat pills, view switch,
actions, a hairline under it) with no illustration. Empty-state scenes (`JobsIllustration`) are
small (6.5rem, 4.5rem compact). Status color (good/warn/bad, stage dots, fit) still means status.

Jobs dialogs and slide-over sheets share one ERP-style standard built on `@linearbits/sdk/ui`'s
`SectionedDialog`, `DialogHeader`, `DialogFooter`, `DialogDiscardBar`, `DialogShortcutHint`,
`LoadingLine`, `DialogStepTabs`, `DialogStepFooter`, and `DialogTemplateRail`:

- `web/apps/jobs/design/components/jobsDialogs.css`: portalled overlay styling (`--jh`, `--jh-soft`,
  `--jh-line`, `--jh-ink`, `2px solid var(--jh)` header top rule, tinted header/footer,
  container-queried body padding, density scaling, sticky hue-tinted step tabs, `.jobs-kbd`, and
  `z-index: 70` on `[data-slot='sectioned-dialog-overlay']:has(> .jobs-dialog)` so host confirmation
  dialogs at `z-[80]` always stack cleanly above Jobs overlays).
- `web/apps/jobs/design/components/JobsOverlayContext.tsx`: `JobsOverlayProvider` /
  `useJobsOverlayTheme` propagating active workspace hue and UI density across portals.
- `web/apps/jobs/design/components/JobsRecordNav.tsx`: inline record pagination (`← 2 / 4 →`,
  `Alt+←` / `Alt+→`, optional circular `wrap`) used in `ApplicationDetail`, `CandidateDetailDrawer`,
  `CoverLetterSheet`, `NetworkContactSheet`, and `RoleStarters` (`RolePreview`).
- `web/apps/jobs/shell/components/JobsDialog.tsx` and `JobsSheet.tsx`: canonical centered dialog
  and slide-over sheet wrappers (`discardMode: 'inline' | 'confirm'`, `loading` bar,
  `sideRail` template toggle, persisted expand width `lb:jobs-sheet-wide`, `onSubmitShortcut`, and
  `scrollResetKey`), docking as bottom sheets with safe-area padding on phone viewports while
  keeping `role="alertdialog"` centered and `[data-instant='true']` command palettes un-animated.
  `PipelineDialog` and `SideSheet` (`web/apps/jobs/shell/pipeline/`) delegate directly to
  `JobsDialog` and `JobsSheet` with `discardMode="confirm"`; `PipelineDialog` forwards `footer`,
  `shortcutHint`, `size`, and `role` (defaulting `padded` to `true` when `footer` is supplied).

Standalone modals and drawers (`LogActivityModal`, `StateComplianceDrawer`,
`WorkSearchExportDialog`, `JobsShortcutsSheet`, `CandidateDetailDrawer`, `CandidateCompareDialog`,
`JobPostTemplateDialog`, `ResumeDeleteDialog`, `PlaceholderWarningDialog`, `ResumeAIDiffModal`,
`ConnectAIProviderDialog`, `ResumeAddDialog`, `ResumeCompareDialog`, `ResumeUpdateDialog`,
`ResumeExportDialog`, `ResumeSnapshotDiffDialog`, `RolePreview`, and `ParseProposalDialog`) use
the same `JobsDialog`/`JobsSheet` kit. `ResumeWorkspaceUi.tsx` portals `ResumeDialog` directly to
`document.body` at `z-[70]` for remaining studio overlays (`ResumeCommandPalette`, source report),
and the job posting preview (`web/apps/jobs/shell/hub/job-search/JobDetailDrawer.tsx`) uses `z-[70]`
with a `LoadingLine` and `2px` sky top accent rule with no footer bar: Save/stage, Tailor, a ⋯ menu
and Apply ride in its header.

There are three kinds of tab. Tabs under a page title are links or change the address, so Back and a
shared link return to the same view. Tabs inside a panel are a tab list that names its panels. A
small choice, such as a period or a layout, is the shared `ToggleGroup`. `JobsSegmented` in
`JobsCommandRow.tsx` draws the last two: with `idPrefix` it is panel tabs, without it a small choice.

A list has three different empty states. A first visit explains the feature and starts with an
action. A search or filter with no match keeps the list's frame and offers to clear it. A missing
record says so and links back.

Readable text is at least 12px. The desktop root font is 90%, where `text-xs` and `--fs-xs` come to
10.8px, so use `text-[12px]` when the size must hold.

Page columns follow the width of the page, not the window: the platform rail and the right dock (open
by default from 1536px) can take a third of it. Home (`jobs-home`), the tracker table (`tracker`) and
the Hiring bar (`hiring`) are named containers. Below `md` for the board and `lg` for the table and
the Network company list, the page is the only vertical scroller. A row that scrolls sideways uses
`useScrollRow`, which fades the edge that hides more.

### Navigation

Navigation has one source: `web/apps/jobs/shell/nav/jobsNav.ts` lists the workspaces (Home,
Pipeline, Find jobs, Apply Kit, Hiring), their pages with module flag, sign-in need, badge, children
(the Writing Kit pages) and sub-routes (Scheduler and Mock interviews under Interviews), plus the
utility pages (Settings, Get started, help). The header
(`web/apps/jobs/shell/studio/JobsTopBar.tsx`), the side menu
(`web/apps/jobs/shell/studio/JobsNavDrawer.tsx`), page titles, page hues, pin icons and the Jump
palette all derive from it through `resolveJobsRoute`, `jobsPageTitle`, `JOBS_DESTINATIONS` and the
hooks in `web/apps/jobs/shell/nav/useJobsNav.ts`; header and drawer links share
`web/apps/jobs/shell/nav/JobsNavLink.tsx`. Add or rename pages in the navigation map.

Desktop has two levels and no more. The platform rail lists the areas; under the header,
`web/apps/jobs/shell/nav/JobsAreaTabs.tsx` lists the pages of the area the member is in as one tab
row (Applications, Follow-ups, Inbox, Interviews, Network, Work search under Pipeline). The row sits
on the page frame's 96rem measure, marks the current page with the area's color, scrolls sideways
when it is too long, and is hidden for an area with one page. A page keeps one name everywhere: the tab, the page title, the Jump palette and the
drawer all read the label in the navigation map.

Where Jobs runs without the platform header (tests and embeds),
`web/apps/jobs/shell/studio/JobsWorkspaceNav.tsx` keeps Home and Hiring as direct links. Pipeline,
Find jobs and Apply share a menu component and show the current page when space allows.
`workspaceSections` orders destinations for both the menus and the drawer, including the interview
tools under Pipeline and the Writing Kit under Apply. Pipeline shows unread messages and counts
active applications inside the menu. Apply shows when the connected Job Companion is running or
waiting for input. Choosing a page never submits an application.

Left and right arrows move across the header and switch open menus. Down opens a menu at the current
page or first link. Escape returns focus to the trigger. The menus stay mounted as Learn's rail
expands. When the standalone header has 30rem or less for navigation, one current-page trigger
opens a drawer with workspace pages and saved pins. The workspace menu owns Jump, Jobs settings,
role searches and keyboard shortcuts at every width. On phones and small tablets the ellipsis
opens the member's standalone tools, including credits and notifications. In the platform, the
host supplies the navigation drawer.

### Shared controls and unsaved edits

Shared workspace controls live in `web/apps/jobs/design/components/JobsCommandRow.tsx` (page header
row), `web/apps/jobs/shell/hub/shared/JobsCondense.tsx` (`MoreMenu` / `MenuItem` overflow menus,
`iconOnly` ⋯ on cards, `FoldedStatPills` that fold stat pills past `max` into "+N"),
`web/apps/jobs/shell/layout/JobsQuickPalette.tsx` (Alt+J / ⌥J command-style navigation),
`web/apps/jobs/shell/layout/JobsShortcutsSheet.tsx` (`?` lists every Jobs shortcut by page), and
`web/apps/jobs/hooks/useJobsUiPrefs.ts` (persisting compact/comfortable density, weekly goal target,
pinned companies, hidden jobs and companies, recently viewed postings, Home card layout, snoozed
applications, watched skills, pay target, favorite answers, dismissed actions, and interview prep
checklists).

Every editor that holds unsaved edits (the résumé studio, its tailored draft, the employer
workspace's Roles and Settings, the apply forms) reports them with `useReportUnsavedEdits`
(`web/apps/jobs/hooks/useUnsavedEdits.ts`), so the palette, header links and Back/Forward ask once
before leaving through `useUnsavedNavigationGuard`. The guard cancels the click or the Back step,
asks in the in-app dialog, then repeats the navigation after a yes. Jobs never opens the browser's
own confirm box: ask with `confirmDiscard` or `requestConfirm`. "Open AI provider settings" in the studio goes
to `/jobs/settings#ai-keys` inside the app; only export storage still opens Learn's Profile. The
weekly goal saves to the account and puts the last goal back when the save fails; an impersonated
session sees it without steppers. Home, the Settings hub and Search settings each adopt the
account's goal when they load, so a device that never opened Home does not show its own default. Home's "closed" count is every finished application: accepted,
rejected, withdrawn or no response. Contacts are added, edited and deleted on the Network page as
well as on an application; an edit sends only the fields that changed. Offer numbers logged on an
application and in Compare offers are the same account record, so deleting one asks first and says
it goes from both. List reads that can fail (offers, interview loops, the network
page) say so with Retry instead of showing an empty list.

`SideSheet` and `PipelineDialog` (`web/apps/jobs/shell/pipeline/`) wrap `JobsSheet` and `JobsDialog`
(`web/apps/jobs/shell/components/`) and take `hue`, `loading`, `dirty`, `discardBody` and `busy`,
as the shared `Sheet` does. While dirty, Escape, the backdrop, the close button and
`SideSheetCancel` / `PipelineDialogCancel` ask once, and leaving the page is guarded too; while busy
the panel stays open. New dialogs and sheets may use `JobsDialog` or `JobsSheet` directly with
`discardMode="inline"` for an ERP-style inline `DialogDiscardBar`, or `discardMode="confirm"` when
relying on `AppConfirmDialogHost`. A form that keeps its own state inside a panel, or on a page,
calls `useUnsavedGuard(dirty)` (`web/apps/jobs/hooks/useUnsavedGuard.ts`) and the panel around it
asks.
`TextConfirmDialog` (type the words to go on) is only for a large loss that nothing can restore:
clearing this device's data and resetting the private tracker.

### Ready text in forms

Forms offer ready text through the shared template engine (`@linearbits/shared/templates`), and a
person's own templates, stars and recent use are kept by `useTemplateLibrary('jobs', surface)`
(`@/lib/templates`). Two shapes cover every form outside the Writing Kit:

- **A text box** gets `TextTemplateTools` (`web/apps/jobs/shell/hub/templates/`): Templates opens the
  gallery with a preview, and Save as template keeps what is in the box. Written text is never
  replaced without a choice between adding below and replacing. Text over the box's limit is refused.
  A blank nobody filled stays on the page as `[[Label]]`.
- **A short field** gets `SuggestionChips`, `ListSuggestions` or a `SuggestionList`. A chip fills a
  field; it never saves or sends. Amounts, results and start dates have examples, never defaults.

In a message, a choice or date that states a fact, such as the day of an interview, has no default
either, so its blank shows until someone answers. `lastingAnswers` keeps only the values a variable marks
`remember` for next time, never what one text said.

| Where | What it offers | Source |
| --- | --- | --- |
| Hiring: a role | 28 full job posts in 12 groups, with a list of the fields each one replaces | `employer/jobPosts/` |
| Hiring: a message | 19 replies from received to the first week. Send waits while a blank is left | `employer/replyTemplates.ts` |
| Hiring: an interview and a candidate note | 9 rounds with a length and a plan, 5 scorecards, 4 notes | `employer/interviewTemplates.ts` |
| Interviews: prep notes | Pitches, questions to ask and debriefs | `pipeline/interviews/interviewNoteTemplates.ts` |
| An application | Notes, prep, next actions, reminders and acceptance notes | `pipeline/applications/applicationNoteTemplates.ts` |
| Résumé AI | Instructions for a rewrite or a tailored copy | `resumes/ai/instructionTemplates.ts` |

An employer's saved job post keeps its fields and blanks, not its status or the applicants. No
rejection reply promises feedback.

### The writing library

The cover-letter picker includes tracked postings and roles added by hand. A letter for a
manual role saves its company and title without a posting ID. The member can use a template
or write the letter directly. Generating a letter from the picker needs a linked posting.

`/jobs/apply/templates`, Draft a message on an application, the inbox reply box, New message and the
Reach out dialog share one library (`web/apps/jobs/shell/apply/templates/`): 99 written templates,
the 32 letters and 214 answers above, and the person's own
(`useTemplateLibrary('jobs', 'writing')`).

- `useWritingLibrary` lists, stars, saves, duplicates and deletes. `useWritingDraft` joins a template,
  its form and the text. After a hand edit the form only fills gaps still in the text; anything more
  waits behind **Write it again**, which can be undone. An answer stays with its template; only the
  role, company and two names follow the person to the next one.
- `fitsChannel` picks what suits a reply, an email or outreach, and `templatesForStage` what suits an
  application. `WritingInsertPanel` is loaded on first use, so reading mail does not load the texts.
- The role, company and people come from the screen, and the writer's own facts from the applicant
  profile. A saved salary is only offered as an answer. Times to talk are offered with real dates.
- No template says it has a file attached: the composers cannot send one, so a document goes as a
  link.
- Quick replies and the nudge are templates too (`quickReplies.ts`). One that needs an answer, such as
  when the person is free, asks before it writes. Send waits once while `[[detail]]`, `{{field}}` or
  `[Placeholder]` is left in a message or its subject.
- Unfinished text is kept as a template, never as a saved letter or answer: the server refuses those.

### Page frame and header

On `/jobs`, `JobsLayout` portals `JobsHeaderTools` into `AppHeaderActions`: credits, the
notification bell and one ⚙ menu. The menu holds everything else (Jump to a page or action, Jobs
settings, Role searches, the Job Companion, Hiring, appearance, shortcuts), so the header never
grows a second row of buttons. `AppHeader`'s center stays empty while the platform rail hosts the
areas and `JobsAreaTabs` the pages. The role switcher itself is on the AI Apply page, the one place
the active role search changes what the member sees. Standalone embeds without `AppHeader` keep the
full `JobsTopBar` in page flow.
The interview date ("Set your interview") lives in Job tracker › Interviews and the Home interviews
card, not in the header. The scheduler is part of Jobs mode: for viewers Jobs is open to,
Collaboration Scheduling (`/interviews/scheduling`, plus legacy `/calendly` redirects) hands off to
`/jobs/pipeline/scheduler`, carrying the tab or booking in the hash
(`../linear-bits/web/src/surfaces/career/calendly/CalendlyRoute.tsx`,
`../linear-bits/web/src/lib/navigation/calendlyRoute.ts`); everyone else sees Scheduling inside
`/interviews/scheduling`.

Every Jobs page uses one compact frame (`web/apps/jobs/shell/layout/JobsSectionFrame.tsx`): a 40px
section bar with the area's sub-pages and actions, then a body that owns its scrolling (Learn's
shell clips the route). Pages share one measure, 96rem with the same gutters, so the tab row, the
page title and the content line up and nothing shifts when the member changes page; a page does not
set its own narrower `max-w-*` wrapper inside the frame. Pages carry no hero banners; the page `h1` sits in the section bar. Lists
use plain rows or compact cards with the company logo and no artwork.

### Home and data freshness

Home highlights the first undismissed action. An upcoming interview or a request to reply comes first, followed by offers, due follow-ups, unread messages and saved jobs. The attention menu keeps other actions available.

Home puts follow-ups first and the pipeline beside them; on phones the pipeline comes second. Both
always show, so the Home cards list (in the ⋯ menu, with the weekly report and AI providers) holds
only the cards below them. Home's toolbar is the setup chip until setup is done, the Needs attention
menu when there are actions to review, ⋯, **Find jobs** and **Add a job**. Home tiles load independently, so one slow read does not hold the tracker
or interviews. The Needs attention menu shows time-sensitive work other than follow-ups, which have
their own card; setup actions live in the cards below.

A page toolbar holds what the member does on most visits: the view switch, the filters and one
primary action. Upkeep goes in the page's **More** menu. An empty tracker offers Find jobs and Add application
in one panel. For a manual lead, enter the role and company and expand Job details, pay and follow-up
for optional fields. On a populated Applications page the top row is the title,
Table or Board, **More** and **Add application**. More holds imports, exports, insights, **Refresh
applications** and **Pipeline rules** (a dialog that asks before closing with unsaved edits).
Follow-ups shows the counts on the Due, Upcoming and History controls, with channel filters beside the history list.
The page reloads quietly when an application changes in Jobs or through Job Companion, and when its tab
is shown again.
Everything that narrows the applications list is on the filter row under it: search, **Stage** (one pill that
lists every stage with its count and shows the picked one), Filters, signals and the reply rate.

Home refreshes its clock every minute while visible and again on tab return, so a passed interview
and its preparation action leave the current view without requiring a separate data refresh. While
visible, Home also revalidates its data at most every five minutes and on tab return after that
interval. It reads again within half a second of any application change in Jobs or reported by Job
Companion, so a job added from another tab shows up at once. Existing cards remain visible during
the read; if a refresh fails, Home marks the earlier data and offers Retry. The tracker advances
through the server's raw page offsets even when a changed role appears in two pages, and asks for a
refresh if the final page leaves a gap. Add-by-job and add-by-URL responses carry whether the
application was created, so updating an older tracked role cannot inflate totals; an existing role's
stage counts are refreshed through a one-row aggregate read.

Home's Interviews card reads `GET /api/jobs/applications?status=interviewing` with a small page; its
`total` is status-filtered while `counts` remains pipeline-wide. This keeps older interviewing roles
visible without loading the candidate's whole application history.

The weekly report counts actual application sends, recorded stage changes, completed AI Apply runs,
and dated solves. Automated acknowledgements are excluded from the reply count. Home counts
tentative applications as active.

### Companies & Jobs and Salaries & offers

Company cards use the stored logo URL when available. The authenticated logo endpoint can fetch an icon from a known company domain and store a bounded PNG in public object storage. It records the URL and retry time on the company. Missing or unsupported logos fall back to initials.

**Companies & Jobs** (`/jobs/search`) is one page for finding an employer, seeing what it has open and
adding a job. The code is in `web/apps/jobs/shell/find-jobs/`. On phones the Filters button expands the company and role filters. The address holds the whole view
(`findParams.ts`): the search, the filters, the chosen company, and whether the list shows companies
or open roles. `/jobs/companies` redirects here with its query. `?company=` takes a slug or a name, and
`?job=<id>` opens the pipeline record when Job Companion captured that posting. For an employer's
published role it opens the job dialog, which is also the page behind **Copy link** in Hiring. The
dialog reads `GET /api/jobs/postings/{id}`. That route answers signed-out visitors too. It serves
shared postings and the caller's own captures, and answers 404 for a hidden or closed posting and
for another member's capture.

- **The directory** is a static list of employers, bundled with the app as
  `web/apps/jobs/lib/radar/companies-radar.json` and with the server as
  `backend/internal/careersite/companies.json`. Each employer carries a business **Field** (`i`:
  medical, financial, staffing, business, technology, government, industrial, commerce, media,
  education, or real estate) shown as its own column in the Companies table and filterable in the
  browser, and can also be marked as consulting, government services or staffing; one with no mark
  is a direct employer. A member can watch up to 30 employers (`RADAR_WATCHLIST_LIMIT` in
  `web/apps/jobs/lib/radar/radarIndex.ts`). Both files are generated; see
  [scripts](../scripts/README.md#regenerating-the-company-directory).
- **Open-role counts** come from two places. For an employer whose public job board can be read, the
  server asks that board for its list when a signed-in member looks at the employer, then shares the
  answer with everyone for 24 hours, or 1 hour when a member asks for a new count. In addition, the
  `jobs-company-stats-sync` background worker gently refreshes stale summary counts
  (`jobs.company_opening_stats` only, never writing individual rows into `jobs.company_openings`) in
  tiny sequential batches on a 7-day cadence spread across days so the directory stays fresh without
  jamming the database or hiring platforms. Requests are spaced for each hiring platform, and a
  platform that answers 429 or 503 is left alone for 5 to 60 minutes. For any other employer, the
  count is what members came across with Job Companion, and the page labels it as seen.
- **What is kept** is each role's title, place, link and posting date, at most 300 for one employer
  (`MaxOpenings` in `backend/internal/careersite/openings.go`). Descriptions are never requested or
  stored. Job Companion reads the posting itself when the member opens it.
- **Excluded companies.** The employers on a member's **Excluded companies** list (Settings →
  Matching, or skipped in Job Companion) are left out of the open-role search, the directory list and
  its totals, and the company suggestions on Home and in AI Apply. `careersite.SlugsOf` matches the
  names, so case, punctuation and endings such as Inc do not matter, and the browser gets slugs
  rather than matching names itself. An excluded company still opens from a link, and applications
  to it stay in the pipeline. AI Apply still takes a job there when the candidate picks it.
- **Other job sites.** The same search opens in a new tab on LinkedIn, Indeed, Glassdoor,
  ZipRecruiter, Google Jobs, Dice, Built In or Wellfound (`BoardLinks.tsx`). Nothing is fetched from
  those sites.
- **Add a job** is a form where company and title are required and a pasted description is scored
  against the main résumé.

| Request                                     | Answers                                                                                                        |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /api/jobs/companies/openings`          | The counts already known for every employer                                                                    |
| `POST /api/jobs/companies/openings/refresh` | New counts for 1 to 12 employers. Signed-in members only                                                       |
| `GET /api/jobs/companies/{slug}/openings`   | One employer's counts and titles                                                                               |
| `GET /api/jobs/companies/excluded`          | The slugs of the employers the member excluded                                                                 |
| `GET /api/jobs/openings`                    | Titles across employers, by words, place, remote and kind of employer, 60 at a time, without the excluded ones |

The handlers are in `backend/jobs/company_openings.go`, and the tables are `jobs.company_openings`
and `jobs.company_opening_stats`.

**Salaries & offers** (`/jobs/market`, `/jobs/market/salaries`) totals an offer from base, bonus,
sign-on, equity and benefits, uses paid time off to work out the hourly rate, compares two or three
offers side by side, and drafts a negotiation plan. Signed-in members' offers sync through `GET|POST /api/jobs/offers`.
The comparison preserves the exact equity grant and vesting term when the displayed annual
amount is unchanged. Editing annual equity uses the saved term, or four years for a new offer.
`PATCH /api/jobs/offers/{id}` clears `expiresAt`, and `PATCH /api/jobs/prep/{id}` clears
`scheduledAt`, when it is null or `""`; leaving the field out keeps the date. The pay bands
it shows beside an offer are fixed reference figures in
`web/apps/jobs/lib/radar/staticCompBenchmarks.ts`. They are not computed from live postings.

### Job Companion captures

In local Vite development, a loopback Jobs page pairs through its own `/api` proxy when the API
also runs on loopback. This lets a build pinned to the web origin use the local server without
trusting a second origin.

Job Companion saves and explicit **Update job details** use the same capture endpoint. `refreshOnly`
requires an existing account-owned application and preserves its stage, applied date, notes, and
résumé; a captured employer apply URL resolves to the original application without replacing its
original canonical identity. Nested detection facts survive sparse recaptures; conflicting
descriptions stay in bounded private observations. The optional tracked-page refresh is off by
default, resets when the connection changes, and runs only on supported employer ATS pages inspected
by Companion, at most once per posting per ten minutes in a worker lifetime. It never creates
applications from browsing. Captures never change shared posting fields.

**Share open roles** is a second optional setting, also off by default and reset with the connection.
While it is on, the check that marks jobs already in the pipeline (`POST
/api/extension/v1/applications/batch-status` with `"share": true`) also adds the titles, places and
links listed on an employer's own careers page to that employer's open roles. `SharedOpening` in
`backend/internal/careersite/openings.go` keeps an item only when its link opens a posting on that
employer's own careers address, and strips the link of everything but the posting's number. LinkedIn,
Indeed and unknown hosts are ignored. No member is stored with a shared title. When the server can
read the employer's board, sharing only prompts a new count.

Job Companion checks an open posting against the pipeline before offering to add it. In **Ask me**
mode the member confirms each job. In **Automatic** mode it adds the job and offers Undo. See its
[API
contract](../browser/extensions/job-companion/API.md).

The Job Companion extension's privacy and support pages (`/jobs/legal/browser-extension-privacy`,
`/jobs/support/browser-extension`) are public and load without the Jobs bundle. Its Pipeline tab
filters applications on the server across full history, including matches in titles, companies,
notes, locations, and URLs beyond the newest page.

### AI Apply

AI Apply submits applications on employer sites for the candidate. The candidate picks every job:
from the job drawer, from saved jobs on `/jobs/apply/ai`, from Pipeline **Add by URL → Import & AI
Apply**, or from Job Companion's **Import & AI Apply**
(`POST /api/extension/v1/ai-apply/import-and-queue`). Nothing picks jobs for them, and the interface
says so. The code is in `backend/jobs/ai_apply*.go` and `web/apps/jobs/shell/apply/ai-apply/`.

The stored `mode`, `auto_threshold`, `review_queue_cap` and `autopilotEnabled` settings stay in the
API for older clients. The mode only labels a run whose request names no origin and picks the limits
the pacing card shows. `autopilotEnabled` is always saved as false, and the web app has no control
for any of them.

**Which résumé goes out.** `POST /api/jobs/resumes/recommend` and
`POST /api/extension/v1/resumes/recommend` rank every résumé version against a posting, with weight
for the title of the matching role search. The best fit is attached automatically and can be
changed. `GET /api/jobs/applications/resume-stats` tracks conversion for each résumé version.

**Which address and account.** Every application goes out from the candidate's apply address
(`<local>@careers.linearbits.com`), the same alias that email apply and the Jobs inbox use. When a
site needs an account, AI Apply uses the candidate's portal username and generates a unique encrypted password for that site. It honors overrides saved for a site (`POST /api/jobs/ai-apply/accounts`). Accounts live in
`jobtrace_site_accounts`. Passwords are envelope-encrypted with `SECRETS_ENCRYPTION_KEY`, revealed
only on request, and re-encrypted by the host's `rekey-secrets` command on key rotation. Setup
clears a revealed password when hidden and does not retain copy-only reveals. Each tracked
application shows its employer portal card (`GET /api/jobs/applications/{id}/portal`) in the
application detail and the inbox.

**Finishing a search.** `POST /api/jobs/applications/{id}/accept-offer` marks the offer accepted,
pauses AI Apply, cancels queued runs and can withdraw the remaining open roles.

**Email applications.** Jobs that take applications by email are sent from the server through email
apply; their submitted run records the credit already charged by the durable email operation before
the Queue response is returned. Email applications attach the résumé and include contact details and
a linked cover letter; saved screening answers stay out of outgoing email and serve specific
employer form questions instead. An unfinished linked letter blocks sending. AI Apply emails an
application once the candidate has a full name and an attachable résumé, the only pieces the email
cannot go without; the member's own **Apply by email** button also asks for the whole kit checklist.
Either way the refusal names what is missing. The selected résumé
retains its own contact details, while employer form fields and the email sender use the apply
alias. Personal-inbox copies follow the user's forwarding rules. Previously prepared emails
containing bulk saved answers or unfinished fields are held for review before delivery. Immediately
before sending, the worker verifies the current delivery lease, the application's email submission
state, and the posting's availability. Withdrawn or progressed applications, applications submitted
another way, and closed or hidden postings are held for review; an already accepted email can still
finish recording its delivery without being sent again. AI Apply Activity pages through the
profile's email reviews without body text or attachments; the owner records what they checked and
confirms sent or not sent. A not-sent resolution refunds its credit once and restores Saved only
while the application still represents the pending email submission; withdrawn, interviewing, offer
and other independently changed stages stay intact. Both outcomes return the actual current pipeline
stage. Signed-in owners can resolve held emails even if auto-apply access has lapsed.

**Browser applications.** Every other run is queued in `jobtrace_ai_apply_runs` and worked by the
opt-in AI Apply runner in Job Companion, in the candidate's own Chrome
(`/api/extension/v1/ai-apply/*`, see `browser/extensions/job-companion/API.md`).
The runner claims a run under a 10-minute lease, then fills and submits the form with adapters for
Workday, Greenhouse, Lever, Ashby, BambooHR and SmartRecruiters. It reads email verification codes
and links from the apply inbox. The opt-in self-hosted worker
(`browser/services/ai-apply-worker/`) runs the same runner in a private Chromium
profile against the same API.

Browser runs need an active apply inbox. A failed inbox health check keeps work queued without
claiming a lease or using up a runner attempt; it can resume after delivery is restored.

| Endpoint                                               | Purpose                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `POST /api/jobs/ai-apply/preflight`                    | Check the selected applications before queuing them                               |
| `POST /api/jobs/ai-apply/simulate`                     | Dry run that spends no credit                                                     |
| `GET /api/jobs/ai-apply/analytics?window=7d\|30d\|all` | Conversion and applicant-system timing                                            |
| `POST /api/jobs/ai-apply/runs/batch`                   | Cancel, retry or prioritize several runs                                          |
| `GET /api/jobs/ai-apply/readiness`                     | Whether AI Apply can run now, also in `overview.readiness`                        |
| `GET /api/jobs/ai-apply/runs/{id}/proof`               | Submission receipt                                                                |
| `POST /api/jobs/ai-apply/runs/{id}/answer`             | Store the answer typed for the question a run stopped on, and queue the run again |
| `GET /api/jobs/events`                                 | Server-sent events for application and run changes                                |

The receipt is a SHA-256 digest of the run's record. It shows the record has not changed since
capture. It is not a signature, so anyone with the record could compute the same digest.

Preflight resolves the actual résumé attachment for every selected application; a photo, profile
metadata, or parsed résumé without a downloadable document cannot pass. Browser pairing does not
establish live runner readiness, and passing profile checks does not prove that an employer's
required questions are complete.

**When the runner stops.** It never solves a CAPTCHA, ticks a required privacy box only when the
candidate allowed it, and never guesses attestations; those runs wait as **Needs you**. The runner
binds form actions to the exact HTTPS page it inspected; a changed page or unrecognized origin
pauses for the candidate before profile data, documents, or answers are entered.

**Credits.** One application credit is spent per submitted run (`ai_apply` in the credit ledger). A
run that cannot be filled or whose posting closed refunds its credit, and a run the candidate
finishes by hand is free. A run that submits after the balance reached zero (a support deduction or
an email apply spent the credit it held) writes a zero-delta `credit_debt` row, and the next monthly
grant takes what is owed (`credit_debt_settled`). Preflight, the AI Apply overview and the MCP
`get_credits` tool all show the credits endpoint's spendable balance (balance less what open runs
hold). Preflight asks for a credit only for selected applications without an open run, and when open
runs hold every credit left, preflight and readiness say so instead of calling it out of credits. A
requested résumé is applied to an application only once its run is queued.

### AI Apply pacing

AI Apply is paced so employers never see a burst from the shared apply domain
(`backend/jobs/ai_apply_pacing*.go`). Each runner claim (`ClaimPacedAIApplyRun`) checks, per run
origin, the candidate's starts in the last day and hour, starts at that employer today, and the gap
since their last start (`jobtrace_ai_apply_limits`, defaults manual 50/day · 12/h · 5 per employer ·
30 s, hybrid 35 · 8 · 3 · 60 s, auto 25 · 6 · 2 · 90 s), plus the candidate's own lower
`daily_limit`; then, across every customer, open runs per employer site and per ATS and a minimum
gap between starts at one site (`jobtrace_ai_apply_site_policy`, reserved atomically in
`jobtrace_ai_apply_site_pacing`). A run that cannot start records `hold_reason`/`hold_until` (shown
on the queue card) and the claim answers `{run: null, hold}` with `Retry-After`, which the extension
sleeps on (capped at 15 min). Site pacing rows are locked only for the site a claim actually starts
(`FOR UPDATE SKIP LOCKED`), so claims at different employers never wait on each other. A CAPTCHA,
`rate-limited` or `blocked` finish rests the site for everyone (60 min, doubling per strike within a
day, capped by `max_cooldown_mins`); a clean submit takes a strike off. The runner reports
`rate-limited`/`blocked` when a page with no form says so; those runs go back to the queue until the
rest ends (three visits, then failed), while a CAPTCHA waits for the candidate. Starts are recorded
in `jobtrace_ai_apply_starts` (retries count; a run the server closes before the runner opens the
page gives its start back; rows older than three days are pruned by the email worker). The queue
stops accepting jobs at the mode's `queue_max`. Email applications use the same limits, keyed by
employer address (`email:<address>`) with no open-run caps
(`backend/jobs/ai_apply_email_pacing.go`): a send that may not go now becomes a queued `email` run
(credit reserved like a browser run) that the `jobs-email-apply` worker sends once due, after
checking the application is still saved; the direct Apply-by-email button answers 429 with the hold.
A deferred run whose delivery is retrying or needs review waits as **Needs you**
(`email-pending`/`email-review`) and is closed when the delivery completes or is resolved as not
sent. Turning AI Apply on, or raising or removing the personal daily limit, clears the holds those
two settings put on queued email runs; the next claim checks every limit again. Admins edit the
limits and lift rests under **Admin → Jobs → AI Providers**
(`GET|PUT /api/jobs/admin/ai-apply/pacing`, `POST …/pacing/clear-cooldown`); the Automation card
shows today's usage and the personal limit.

**Expired browser leases.** Status checks and direct claims both release expired leases before
looking for new work. The request or background sweep that moves a run publishes the change
and alerts the applicant if the run failed or needs review. Later polls leave that alert alone.

**Canceling a run that may have gone out.** A cancel never claims more than is known. A browser run
that already pressed Submit becomes `needs_user`/`uncertain-submit`. An email run whose delivery is
waiting to retry stops: the delivery moves to `needs_review` and the run to
`needs_user`/`email-review`, because a failed attempt does not prove the email stayed here. While
the email is being sent, or after the provider took it, the cancel answers `409`
(`CancelEmailAIApplyRun`). A run canceled before its email was prepared never starts the delivery:
`PrepareEmailApply` needs the run still `running`. The batch endpoint lists every run it could not
cancel under `failed` with the reason, and puts the changed ones in `runs` as well.

### AI Apply plan and review

Pro includes 200 monthly application credits by default. Free includes five browser submissions once per account, separate from monthly email credits. The trial reserves slots while runs are open and records confirmed usage once in the ledger. Queuing, claiming, progress events and answers return `402` without access and `503` when the plan cannot be read; a failed read never pauses the
runner, cancels a queued email run, or shows a locked control
(`web/apps/jobs/hooks/useAiApplyPlan.ts` tells locked from checking and unknown). After a downgrade
a claimed run still reports its result and proof, and the member can still cancel runs, resolve
email reviews, and mark an `uncertain-submit` run as applied.

AI Apply requires approval for new or changed AI and template drafts, including when an old review setting is off
(`backend/jobs/ai_apply_review.go`, `backend/jobs/ai_apply_cover_letter.go`). Browser runs stop at
Submit and email runs stop before sending, as **Needs you** (`review-before-submit`), with the
drafted answers and the AI-written cover letter to edit and approve; the approved text is what goes
out. Until then the claim packet leaves `coverLetter` empty and sets `policy.coverLetterHeld`. A
letter the member wrote or edited is theirs and is not held. The member's own **Apply by email**
button sends the letter they see in the kit. The hold reads recorded answers, so a draft that gets no
row of its own (a label with no letters or digits, or two long labels that share a key) goes back as
`none`; a question asked twice on one form gets the recorded draft.

Browser runs pin the résumé digest at queue time. The runner stores the attached bytes privately under the owner and run. A changed document pauses the run for cancellation and requeue. The run inspector links the confirmed file at `GET /api/jobs/ai-apply/runs/{id}/submitted-resume`. Ambiguous verification requests pause for user input.

### AI Apply learning

AI Apply learns from the candidate (`backend/jobs/ai_apply_learning*.go`). Every answer the runner
is given (`/answers`) is recorded per run (`jobtrace_ai_apply_run_answers`); the Run inspector's
"What AI Apply sent" shows them with the attached résumé and cover letter, and Mark all correct or a
correction saves reusable answers to the answer library. Each row's `reusable` says whether a saved
answer would fill the question on later forms: not a signature or declaration, not free-text
motivation, and not work authorization for a job outside the candidate's listed countries. An answer
typed for the question a run stopped on (`POST …/runs/{id}/answer`, `ai_apply_run_answer.go`) is
stored on that run as approved, whether or not it is reusable, and leaves the run's drafts
unreviewed; `saveToLibrary` also saves a reusable one. The inspector's **Save answer & Retry** uses
it with the question's full label and says where the answer was kept. A run that stopped on a missing file has the
same `unknown-field:` reason, so the response names it in `missingFile` and the endpoint answers
`409` with code `file_required`. Questions it could not answer are counted
in `jobtrace_answer_requests` and shown above the answer library until answered or dismissed. Exact
saved answers are excluded before the pending-question limit. Long prompts use stable, distinct
keys. The favorites filter applies before pagination, and coverage and default counts describe the
entire library across searches. A failed question refresh retains the last loaded questions and
shows Retry. The screening sample catalog includes technical work examples and practical application
questions; explicit answer choices appear for matching questions without preselecting personal
facts. Users can always write their own answer. Extension answer saves and suggestions preserve
questions up to the API's 2,000-character limit, so long screening prompts can match saved answers.
Samples retain unfinished-field markers until personalized, so they cannot be saved as finished
answers. Tentative and no-response tracker stages reuse the saved and applied writing suggestions
respectively.

A decline is recorded in `jobtrace_rejection_patterns` (via one `jobtrace_rejection_hits` row per
declined job): the job's title family and up to three missing skills, unless the reason is salary,
location, company or seniority, or the title matches one the candidate targets. Candidates review,
add and remove these patterns under Setup → Skip rules (`GET|POST /api/jobs/rejection-patterns`).
The patterns were applied to scores by the retired matching pass; no route applies them today.

With `auto_tailor` on, queuing an application attaches a rule-based tailored résumé variant
(reorders the résumé's own content, no AI) and drafts a cover letter in the background when an AI
connection is allowed; a letter is attached only if the application has none.

### AI Apply queue and activity

An empty queue shows the company and saved-job actions and a link to the readiness check.
The controls panel opens on demand. Apply shows one, two or three columns by the width the page
itself has beside the side rails (720 px and 1,000 px), not by the window; in one column, a picked
run or email scrolls into view. Queue counts omit zeroes and show pending reviews first.
The queue shows search and status filters when multiple applications are active or a filter
is in use. The stage selector opens Companies and Saved jobs. The Jobs header shows credits.

Queued runs are listed in the order they start, oldest first, and the other groups newest first.
**Move to top** makes a browser run the next to start. Email runs start when their hold ends, so the
batch `prioritize` action refuses them. Bulk actions and pre-flight fixes send a longer selection in
groups of 50, the server's limit per request.

The queue response includes `newlyQueuedIds` so the client can distinguish new runs from
existing ones in the same batch. Only new browser runs wake the extension. A deferred email
stores its initial hold with the reservation, before the email worker can claim it.

AI Apply has three views (`?view=`): **Apply** holds the live runner strip, the run queue grouped as
Needs you, In progress and Queued, and the run inspector. **Activity** is the history with filters
and CSV export. **Setup** holds automation, the extension connection, the apply identity, site
accounts, AI connections, match preferences and skip rules. `?view=queue` opens Apply, and
`?view=deck` opens Apply on its Companies tab. In Setup, `#apply-preferences` and `#extension` scroll
to those cards. Members without the plan can still read proof, cancel
open runs, resolve email reviews and manage saved site accounts.

AI Apply's Queue, Activity, and Setup views share the initial overview. The visible Queue and
Activity views poll `GET /api/jobs/ai-apply/activity` for run steps and counts, avoiding repeated
inbox-health, device, account-secret, and credit reads from the overview. A submitted-run transition
refreshes the full overview. The live runner distinguishes an enabled engine from a disabled browser
runner or a missing extension. Pre-flight also checks the current browser's connection and runner
setting for browser targets; server-side profile readiness alone cannot report the browser ready to
submit.

**Runner connection.** Companion runner commands and telemetry are scoped to the paired workspace
origin; another environment sees a disconnected runner and cannot control or inspect its
applications. The web bridge applies the same guard for older installed extensions. Modern Companion
installations advertise their runtime ID; the page keeps the installation matching its workspace and
sends actions on its dedicated channel, so another installed version cannot answer or execute those
actions. First-time runner activation opens Companion's Apply panel in a persistent extension tab;
the candidate explicitly grants HTTPS access there before the same action enables the runner.
Closing or declining setup never enables it. This avoids losing the action when Chrome closes the
toolbar popup to show its permission prompt. The Companion popup caches its window ID before
interaction and opens the side panel directly from the click, preserving Chrome's required user
activation. Its Run now control shares the toggle's action lock and stays disabled while
disconnected, paused, or already applying. Its telemetry poll keeps one request in flight and clears
stale telemetry after a failed read. The visible browser checks Companion every 15 seconds and
clears its local runner state when the extension stops responding; a later successful ping restores
the live controls.

A page counts the Companion as ready only when it is connected, paired with this account and its key
still works. Otherwise AI Apply, the pre-flight check, the right dock and Settings ask to reconnect
it, and queuing a job never reports the runner as started. A pairing that waits for the member's OK
ends as soon as the Companion answers `pairingPending: false`. Older versions never send that field,
so **Start again** stays available while a pairing waits and always begins a new one. A page opened
before the extension was installed cannot see it, so each Install button has a reload link beside it.

With the `jobs_ai_apply` module off and `jobs_extension` on, `JobsModuleGate` sends any
`/jobs/apply/ai…#extension` pairing link (the popup's included) to `/jobs/settings#extension`, which
redirects into `/jobs/settings/connections?…#extension` where `ExtensionPanel` remains mounted
directly.

**Loading runs.** Queue shows only queued, running, and needs-user applications, while Activity
keeps completed history and filtering. The live response holds the newest 100 runs, with active work
first; `GET /api/jobs/ai-apply/history` pages through older completed runs in blocks of 50 using the
finish-time and run-ID cursor. Counts include all-time completed runs so older history remains
reachable even when those runs were created more than 30 days ago. The live query reads active and
finished runs through separate profile indexes, avoiding a sort over the full history on every poll.
The Activity CSV exports the runs loaded so far. Activity filters use the on-demand, profile-scoped
`GET /api/jobs/ai-apply/search` endpoint to search all run history by role, company, ATS site key,
outcome reason, and AI provider recorded by an accepted-answer event. Status, source, and
oldest/newest order are server-side filters; text search starts at three characters. Results page in
blocks of 50 with a stable update-time and run-ID cursor, and filtered cards keep that chronological
order instead of status grouping. The search path uses profile, application, text, and provider
indexes without adding work to the frequent live Activity poll. The visible first search page
refreshes every 45 seconds, on tab return and after an action or a live run change; after loading older pages, the list stays stable until
the candidate explicitly refreshes it.

When active work exceeds the live 100-run window, the Queue can expand in 50-run steps through
`GET /api/jobs/ai-apply/active?limit=N` (up to 5,000); expanded work refreshes every 45 seconds
(only while the tab is visible) while the newest runs keep their 8-second cadence. A changed active
or completed total refreshes the expanded slice immediately, queuing one follow-up (at the larger
window) if a previous refresh is still in flight. Every `/active` response carries `cursor` (the
database clock, read before the runs) and `activeTotal`; the refresh sends `updatedSince=<cursor>`
and gets back only runs changed since then, re-covering one minute for writes that committed late,
including runs that finished and leave the queue. The client merges them in server order and reloads
in full on a first expansion, a larger window, a refused cursor (malformed, older than an hour, or
ahead of the server clock; 400), more than 5,000 changes (409), an error, a merged window that no
longer matches `activeTotal`, or one whose last row sorts behind the old window's (an unloaded run
could belong ahead of it). The change read is one range on the profile's `updated_at` index, bounded
by the changes rather than the queue, and returns the same run columns as a full read (lifetime
tries included).

**Rendering.** Run cards compare update time, status, tries (short and lifetime),
queue/start/finish/lease times, the latest step, outcome text, and the joined role, company and
apply link, so a fresh poll does not redraw unchanged cards; relative timestamps still refresh each
minute. A running card ages its latest reported step, falling back to its start time before the
first step. On phones, Activity keeps the search and filters readable, wraps run metadata, and
places actions below the role details. Lists above 150 loaded runs keep the same status groups in a
bounded, keyboard-scrollable virtual viewport, so only visible cards update each minute. Outcome
review and its not-submitted check reset for a new lifetime claim or queue time, even when the short
retry counter repeats.

**Choosing saved jobs.** The queue reads `GET /api/jobs/applications?status=saved` in pages and
searches the full saved collection through the endpoint's `q` filter; unsearched application counts
retain their profile/status query without joining live jobs and companies. Selecting visible search
results preserves previously selected jobs. The saved-job list rechecks when the submitted-run total
changes or the tab becomes visible; selections absent from a fully loaded saved collection are no
longer actionable. After 150 loaded saved jobs, the picker renders only visible cards in its
keyboard-scrollable area; selected IDs stay in the parent state while rows enter and leave view.
Queue responses keep existing open runs outside the live window out of the picker, clear selections
for jobs the server says are already applied or missing, and retain selections after retryable
skips. When active runs exceed the live window, the picker reads a profile-scoped list of active
application/run IDs and statuses, without loading their step histories, before offering saved roles.
Before a web queue request, the approval dialog shows the target jobs and destinations, résumé
availability, saved answer count and available and held credits. Canceling leaves the queue alone.
The runner checks the current consent, selected file and reviewed answers before submitting.
Pipeline refreshes this list on live AI Apply changes. The table and board link queued, running
and needs-you labels to their exact runs, even when the application stays in Saved. The picker refreshes
that list while open, pauses the check in hidden tabs, resumes it on visibility, and pauses new
selections if the check fails. Failed reads remain errors, and a failed saved-job refresh keeps the
prior list visible but disables sending and pagination until a retry succeeds. Failed queue requests
keep the selected jobs. Queuing, retrying or approving a
run while AI Apply is paused turns it back on and records the member's consent
(`ensureAIApplyEnabled` in `backend/jobs/ai_apply_queue.go`), and the page then wakes a connected
runner.

Needs-user cards point to the employer tab the runner left open; opening the original apply URL
would not resume a partly completed form. Queue batches resolve repeated job and application IDs
once, and return an existing open run even when credits are exhausted. Manual and automatic batches
grant the month's credits once per allotment, then reread the balance and reserved-run count for
each application. The activity progress marks a run confirmed only after a confirmation step or
submitted status. The workspace serializes queue, settings, and run actions so rapid clicks cannot
overlap them; the Chrome controls also stay disabled during another action, and Run now stays
disabled while AI Apply is paused. Activity CSV includes each visible run's outcome reason, attempt
count, and charged-credit state. Setup exposes the current site accounts after a fresh overview read
when opened; long account lists stay searchable and render in 20-account batches.

### AI providers

Members bring their own AI key. The platform's own key is reserved for the owner and admins.

One active personal provider handles screening drafts; the platform client is the fallback for the
owner and admins only. AI resolution is skipped when saved/profile answers cover the request. Those
answers can fill choice fields. Each screening request indexes saved exact questions once before
checking its form fields.

The same provider connection can serve AI Coach and Jobs, and account owners can save multiple
providers while choosing one active runtime or return to platform AI without deleting keys. The AI
Apply connections card shows each configured provider and treats a usable legacy OpenAI key as
personal AI when no newer provider selection exists. When platform AI is selected, the provider
manager opens on a configured key if one exists. The owner can explicitly verify a saved provider
key and model without re-entering the secret; the server reuses its connection check and returns
only the refreshed status.

Platform selection also suppresses a legacy saved OpenAI key in AI Coach and résumé tools. Saving or
replacing a provider key preserves the selected runtime, including platform AI; a newly connected
provider becomes active only after the owner chooses **Use for AI**. Removing the active key returns
to platform AI, which only staff can use; another saved key stays inactive until the owner selects
it. Provider writes require the AI Coach personalization or Jobs auto-apply entitlement for an
enabled surface; account owners can still read connections and remove saved keys after access ends.
The server verifies each new key or model against the provider within 20 seconds; the browser allows
30 seconds for that write before timing out. Platform AI (the server's env-var keys) is reserved for
the owner and admins (`profile.Repository.IsAIPlatformEligible` loads the profile and asks
`HasStaffEntitlements`, so the staff email-domain and owner-email checks apply) in user and
background modes; every other member, Pro included, brings their own key and gets no AI without one,
whatever `platform_fallback_enabled` says. A profile store that cannot answer the staff question
gets no platform client. `GET /api/resumes/ai-route` reports which AI the résumé studio would use
(`byok`, `platform` or `none`) without calling a provider or returning a key.

**What is sent.** A request goes to the provider in use, and each feature sends its own content:

| Feature                                     | Content sent                                                                                                     | Code                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Reading an uploaded résumé                  | The text extracted from the file                                                                                 | `backend/resume/processing.go`, `backend/resume/api_upload.go`         |
| Polishing, editing and translating a résumé | The saved résumé and the instruction or language                                                                 | `backend/internal/jobai/resume.go`, `backend/resume/share.go`          |
| Tailoring and cover letters                 | Résumé content and the job description                                                                           | `backend/resume/api_customize.go`, `backend/internal/jobai/letters.go` |
| Embeddings                                  | Résumé sections, with contact details left out                                                                   | `backend/resume/semantic.go`                                           |
| Screening answers                           | The question, the job and a résumé summary                                                                       | `backend/internal/jobai/letters.go`                                    |
| Follow-up drafts                            | The candidate's name, the role, notes, the application's status and dates, and short extracts of its linked mail | `backend/jobs/kits.go`                                                 |
| Mock interviews                             | The résumé, the role and the answer being scored                                                                 | `backend/jobs/mock_interviews.go`                                      |
| Apply inbox labels                          | Sender, subject and the first 4,000 bytes of the message                                                         | `backend/internal/jobai/inbound.go`                                    |

Inbound mail is labeled in the background as it arrives, whenever the member has AI available.
Without it, no mail is sent to a provider.

Personal keys use fixed provider endpoints, including OpenAI; the server's optional
`OPENAI_BASE_URL` override affects only its platform client and cannot redirect a customer's key.

Résumé sections are embedded with the provider in use when it supports embeddings, and with local
vectors otherwise (`backend/resume/processing.go`). For the platform's own key,
`JOBS_HOSTED_EMBEDDINGS` decides whether embeddings are requested. Jobs keeps no embeddings of job
postings.

### Answers and runner safety

**What AI may answer.** Explicit no-AI instructions, human-completion declarations, and prompts
addressed to an AI tool are excluded from AI and template drafting, including offline extension
suggestions. AI drafts only unanswered free-text fields; template fallback answers report `template`
instead of `ai` as their source.

The automatic runner reuses only exact saved questions and does not reuse free-text motivation
answers across jobs because Answer Library entries have no employer scope; a saved choice between a
form's own options is reused. Questions match on their letters and digits in every script, and `C`,
`C++` and `C#` stay different. Manual web and extension suggestions use
saved answers and verified profile facts first. Unknown legal, demographic, compensation,
credential, and experience-count facts return `none` instead of reaching AI; unsupported narratives
receive no generic template. Safe motivation prompts may use a neutral template when AI is
unavailable, and the extension's offline fallback follows the same rule. Activity logs how many
screening answers the form accepted from the profile, saved answers, AI, and neutral templates
without recording the answer text in step details. AI-authored answers also name the selected
provider or LinearBits AI without recording the key, model, or answer text. The Activity timeline
and CSV export show those provider names for each run. Unfinished `[[detail]]` or `{{field}}` tokens
are rejected on answer and cover-letter saves and ignored in older saved content before AI Apply
fills employer forms. Companion cover-letter generation uses personal AI or, for staff, platform AI;
its offline fallback only names skills or roles present in saved candidate data.

"Have you previously worked for this company?" is answered `Yes`, with source `profile`, only when the
question is that and nothing more and the résumé going out with the run lists this employer. The
runner never answers it `No`: a résumé can leave a job out, so a missing match leaves the question to
the candidate, as it does for affiliates, contractors and named other companies.

A work-authorization or sponsorship question that names no country is about the job's country. When
that country is known and is not one the candidate listed, the runner leaves the question to them
instead of giving the general answer; an unknown country, a worldwide remote job, or an empty list
keeps it.

**Answers fit the field.** An answer to a choice question is one of its options: the one written
like it, else the only one with the same words. A "select all that apply" question gets every option
the answer names, one per line, or `none` when a part names no option. A `date` field gets
`yyyy-mm-dd` and a `number` field plain digits; an answer that is not one certain date or number
(`03/04/2027`, a pay range) comes back `none`. AI drafts neither.

**What the runner may read.** Runner screening drafts use the tailored résumé variant linked to the
application when present, otherwise its linked résumé; only an application with no résumé selection
uses the latest résumé. Run-scoped résumé downloads and verification-email reads require the current
runner ID and an unexpired running lease, so another extension connection cannot read a claimed
run's documents or code. A verification email counts only from an authenticated sender that belongs
to the site the run was queued for or to a known applicant system its current attempt reached from
there; codes are returned exactly as written.
Screening answers and site-account reports use the same live lease; event
writes cannot renew an expired one. A runner submission updates its run and application in one
transaction.

**Uncertain submissions.** If a runner loses contact near Submit, the run asks the candidate to
verify the outcome before retrying. The Retry API requires an explicit `confirmNotSubmitted`
acknowledgment when the runner reached Submit, even after cancellation; otherwise it rejects the
request. The candidate can also mark a waiting or post-submit run as submitted after confirming the
employer received it. That confirmation atomically closes any newer queued or running run for the
same application. Retry preserves the earlier trace behind a `retry` step. Progress, retry
protection, and expired lease handling use only steps after that marker, so an old Submit cannot
make a later pre-submit timeout look like another uncertain submission. Requeued runs clear the old
start time; Queue cards show the latest queue time and waiting state while keeping earlier steps
available in Activity. `attempts` counts runner claims since the last manual retry for the three-try
limit; `total_attempts` counts every claim for the activity card and CSV.

**What the runner fills.** The runner's first autofill pass handles core contact fields only. Saved
screening answers stay on the server and are resolved through `/answers`, where personal facts
require a saved value or an exact saved question; unresolved required fields pause for the
candidate. Signature fields and questions about other people also pause rather than borrowing the
applicant's name, contact details, or work-eligibility answers. Required legal declarations pause
even when the candidate allowed automatic privacy and data-processing consent. Generic terms also
pause for candidate review.

**Starters.** Setup links to the application kit, which includes 32 cover-letter starters and 214
answer starters in categories (`web/apps/jobs/shell/apply/starterTemplates.ts`). These are local
examples; bracketed personal details must be replaced before a sample can be saved. The field guide
(`apply/TemplateFieldGuide.tsx`) shows every gap of the text as one form and fills the text while the
person types; words they change by hand are kept, and only the gaps still in the text are asked for.
Answers must contain text before they can be saved or edited. Saved answers search question and answer text on
the server while loading 10 per category with category totals and on-demand continuation. Saved
cover letters search title, role, company, and body on the server and load 12 full letters per page.
Long libraries stay easy to scan without downloading or rendering every entry at once; unpaged
endpoints remain available to application-kit and extension callers.

### Apply identity

Every candidate signs up on employer sites with one centralized identity: the apply-inbox email, one
stable username (`jobtrace_ai_apply_settings.site_username`, their name plus digits) for forms that
ask for a username too, and a distinct random password for each new site. Older shared passwords remain accessible for existing logins. The `jobs-apply-identity`
worker gives every member (a profile with an email) the email and username within ten minutes of
sign-up, and backfills existing members; guests get theirs when they first open Jobs.
`/jobs/settings/pipeline` (`GET /api/jobs/portal-identity`, available to every signed-in account
regardless of AI Apply entitlement) hosts the Apply inbox, portal email/username/shared password,
and saved `jobtrace_site_accounts`, synced with **AI Apply → Setup** and each application's
**Employer portal** card (expanded by default with its own **Portal** jump tab in Application
Detail). Job Companion exposes the same identity (`GET /api/extension/v1/credentials`, explicit
audited `POST /api/extension/v1/credentials/reveal`, `POST /api/extension/v1/accounts` with optional
`useSharedPassword`, requiring `vault:read` when copying the shared password), catalog matching
(`POST /api/extension/v1/catalog/match`, strictly scoped to public catalog rows plus the caller's
own clips), résumé upload (`POST /api/extension/v1/resumes`, requiring `applications:write` and
`vault:read` and delegating to `resume.Handler`), and full plain-text Apply Inbox reader
(`GET /api/extension/v1/inbox/threads`, `GET /api/extension/v1/inbox/threads/{id}`,
`POST /api/extension/v1/inbox/threads/{id}/read`) so manual Chrome applications and AI Apply share
one identity, login vault, and inbox. Candidates can update a saved employer-site password after
changing it on the site; the next runner sign-in and extension fill use the new encrypted value.

New apply-inbox addresses use the applicant's name, account display name, or email local part,
normalized to at most 24 characters, followed by eight random hexadecimal characters
(`ada.lovelace.a1b2c3d4@careers.linearbits.com`). Allocation retries unique collisions under a
profile lock. An alias registry retains earlier addresses while legacy random addresses acquire a
named preferred address on access or the identity worker’s next pass. Existing employer accounts
retain their original sign-in email separately from the preferred inbox address; both old and new
addresses route to the same owner. Aliases are included in account export. Account erasure deletes
the alias registry, disables the inbox and clears the preferred address, and inbound routing ignores
suspended or erased accounts, so none of an erased account's addresses receives mail. Settings
reports inbox readiness separately from whether an address has been allocated.

Apply-inbox MX health is cached per handler for five minutes when healthy and 30 seconds when
unhealthy, so overview reads do not repeat the same DNS wait for every action or tab focus.

### Mock interviews

Mock interviews (`/jobs/pipeline/interviews/mock`, a view of the Interviews hub;
`backend/jobs/mock_interviews*.go`) practice one role: a tracked application, or a pasted title and
description, with a résumé. `POST /api/jobs/mock-interviews` writes up to 10 questions with the
résumé package's `QuestionService` through the candidate's allowed AI route (`resolveAllowedAI`);
without one, `NewTemplateQuestionService` builds them from the résumé and role and adds one question
naming the posting's skills, never falling back to the platform key. When the candidate has an AI
route but no résumé, the AI still writes the questions, from the role and description alone. Each
`POST …/{id}/turns/{n}/answer` scores the answer (AI rubric or STAR heuristics) and stores the
feedback; once every question is answered the session's score is the mean and its summary lifts
strengths from the best answers and gaps from the weakest. Answers can be typed or dictated with the
browser's speech recognition (gated by the `microphone` permissions policy). A profile can start 20
sessions a day. Roles in the interview stage link straight to a session for that application.

### Apply inbox

Permanent deletion confirms only the selected conversations. Changing the selection cancels
confirmation. Undo restores only the conversations a bulk action changed. If a mailbox shrinks
past the current page, the list returns to its last available page.

**Sender verification.** The webhook records a verified inbound sender when the provider reports
DMARC pass. Inbox search and the open thread use the same stored `sender_verified` value.

**Labels.** Inbound mail (`backend/jobs/mail_actions*.go`) gets one of 11 labels
(`jobs.MailLabels`): rejection, offer, assessment invite, incomplete application, interview, EEO
form, application confirmation, auto-reply, newsletter, recruiter or other. The AI classifier decides
when the member has AI available, and fixed rules in `backend/mailinbound/webhook_classify.go` decide
when they do not or the call fails; interview, offer, assessment and
incomplete-application mail is flagged Important in the list. `GET /api/jobs/mail/threads` takes
`folder=archived`, `label` and `unread`, and returns each thread's label (`labelSource` `user` when
the candidate tagged it, else `auto`, the newest inbound label) and a preview.
`POST …/threads/{id}/label` tags a thread with one of the 11 labels or, with `""`, clears the tag
(`jobtrace_email_threads.user_label`); the tag wins in the list, its label filter and the CSV
export.

**Thread sync.** Incoming mail triggers a live notification. Successful reads, replies and moves
also notify other Jobs tabs in the same browser. Each tab reloads its own filtered list and counts
from the authenticated API. An open conversation receives new replies without replacing drafts.
The browser event carries a per-tab identifier, change type and, for replies and moves, the thread ID.

**Threads and replies.** Threads can be archived, deleted (soft, `deleted_at`; Undo restores) and
linked to an application (`POST …/threads/{id}/archive|delete|restore|link`); new inbound mail
revives an archived or deleted thread. Replies carry `In-Reply-To`/`References` from the thread's
inbound Message-IDs so they thread in the employer's mail client, and go to the newest inbound
Reply-To, else its sender, else the thread's counterpart: one valid address, never the apply domain,
a person preferred over a no-reply mailbox. Replies and new mail are sent as "Full Name" <alias> in
a plain letter, not the branded shell. Every send from the apply address (reply, new mail, forward)
takes one of the 60 daily sends from the usage ledger (`outbound_mail`) under the per-profile lock
before it goes out, and gives it back if the provider refuses it. New mail on an application reuses
that application's thread only with the same counterpart.

**Inbound webhook and forwarding.** The webhook stores one copy per apply alias the mail was sent
to; past 60 inbound messages an hour a profile's mail is stored but not classified or announced; a
Receiving API body over 16 MiB is kept as a stub from the webhook's own headers. The personal copy
is queued by `enqueueEmailForward` (`backend/jobs/mail_forward_repository.go`), to the verified account email and held two minutes; after
labeling the webhook releases it (category forwarded) or deletes it, so no editable field picks the
recipient. `RESEND_API_BASE_URL` points send and the received-mail fetch at another
Resend-compatible origin (plain http only on loopback, a local fake for end-to-end runs); empty
means the public API. The production and development Resend keys need Full access: the received-mail
fetch is refused for a sending-only key. `POST /api/jobs/mail/messages/{id}/forward` sends one
message on from the apply address, only ever to the account email, with the same checks as compose
and reply (healthy apply inbox, outbound mail allowed; the button is held otherwise).

**Search, export and notifications.** Search (`q`) honors the folder, and
`GET /api/jobs/mail/export` downloads every visible message as CSV (`backend/jobs/mail_export.go`;
cells a spreadsheet would run as a formula are escaped). `GET|PUT /api/jobs/mail/forwarding`
(`jobtrace_mail_forward_settings`) chooses which labels are copied to the account email: everything
by default, or only ticked categories. The Jobs header carries a notification bell: the inbox unread
count, and on open the latest updates grouped by kind with Mark all read. Notification streams are
shared per scope, close on page navigation, and resume from their latest cursor when browser history
restores the page, avoiding abandoned connections consuming the per-session stream allowance. The
Interviews page adds a month calendar of interviews with a confirmed time.

AI Apply alerts appear individually, with unread issues first. Opening one marks only that alert
read. Run alerts carry an `ai-apply-run:` reference and open the exact run, even outside the
current activity page. The bell and inbox hide the reference. Queue problems link to setup or
the saved application. The runner reports unavailable roles, duplicate checks, preparation errors,
and temporary site blocks. A claim blocked before it starts reports each reason once per day while
work is queued. A successful browser claim clears the account's setup warning. The badge
recounts on AI Apply changes, including retries that clear an alert without adding a new one.
The open bell refreshes on live AI Apply updates.

**I finished it** replaces the run's handoff with an unread **Applied** update in the same
transaction as the application and run. Its link opens that run in Activity. Older manual
completions show the corrected message with their original read state. Older handoff and expiry
alerts without a run reference link to the application's only run when the dates match.
Expired handoffs show **AI Apply stopped waiting**. A successful retry
clears the previous alert for that run. The next issue gets its own notification.
Removing an application clears its AI Apply notifications in the same transaction.
The inbox, bell, unread count and live stream skip older run alerts whose application was removed.

The CSV export streams every message that is not deleted and keeps the stored body. It exports the
original HTML when no plain-text body is available.

**Employer conversations and updates.** The candidate inbox pages employer conversations and
application updates independently of apply-mail threads.
`GET /api/jobs/inbox?source=updates&q=…&limit=…&offset=…` filters and pages updates on the server;
`unreadUpdates` counts all unread updates while excluding the mail-thread notifications already
represented by apply-mail threads. The inbox and navigation badge add that count to the mail and
employer-conversation unread counts, including items older than the first page. The shared Pipeline
badges reset at the verified account boundary and discard older counts after a newer refresh, so
late responses cannot repaint another account's navigation. An application update loses its unread
badge only after the server acknowledges the read; a failed write stays unread and offers a retry in
the reading pane.

**Automatic stage changes.** Inbound application confirmations, interviews, offers and rejections
advance the linked pipeline application when classification confidence is at least 60. The
transition checks ownership and the current stage under a database lock; delayed messages cannot
regress a stage, reopen an ended application, or replace an offer. A new thread may link
automatically only when both the literal role title and company identify exactly one of the
candidate's recent applications; ambiguous or unmatched mail remains in the inbox for review. A
failed stage write leaves the message unlabeled and returns a retryable webhook error instead of
acknowledging a lost update. Only replies quoting the candidate's own outbound mail can move a
stage. The webhook publishes `application.changed` with source `mail` after processing the stage
and any interview record, so open tabs can read the new status and timeline.

### Apply preferences and applicant profile

Apply preferences (`backend/jobs/profile_fields.go`) add experience levels and job types (seniority
and employment-type values), industries, up to 10 places each with the work modes wanted there
(`location_prefs`, names mirrored into `locations`), an optional radius, and a minimum salary with
its currency. The applicant profile (`backend/jobs/profile_extras_repository.go`,
`backend/jobs/profile_answers.go`, `backend/jobs/applicant_photo.go`) adds employment status, start
availability, date of birth, a structured address, countries the candidate can work in without
sponsorship, security clearance, driver's license, current salary, bonus and equity, GPA with its
scale, and more voluntary self-identification (race or ethnicity, nationality, sexual orientation,
transgender). The new columns are read and written in plain SQL inside the same transaction as the
generated upserts, and a PUT that omits a new key keeps the stored value, so older clients cannot
blank them. `answerFromProfile` answers these from exact field labels only, ahead of the attestation
guard but never for a signature or certification; a work-authorization question naming a country
answers from the authorized-countries list and is left for the candidate when that country is not on
it. A candidate who said they are authorized and listed no countries is authorized where they live
(the vault's country, else the country of their location). A sponsorship question that names
a country outside that list is left for the candidate too. `backend/jobs/common_questions.go` holds the
wordings employers use for sponsorship, residence and "How did you hear about …?", which is one saved
answer whatever company it names; where the candidate lives is never written by the AI. Work-mode labels are excluded from residence-city autofill. Profile links retain their full
validated length, and numerical pay fields round to the nearest whole currency unit. Résumé import
fills missing fields and keeps any unsaved edits entered while it was running. One photo (JPEG, PNG
or WebP, 2 MB) lives in `jobtrace_applicant_photos`
(`GET|PUT|DELETE /api/jobs/applicant-profile/photo`, type sniffed from the bytes); the AI Apply
packet flags it and the runner uploads it to a form's photo field from
`GET /api/extension/v1/ai-apply/runs/{id}/photo`. The extension's page script fills race or
ethnicity, sexual orientation and transgender answers only by strict option match, and `fill.js`
fills address line 2, city, state, postal code and country.

### Application kits

An application kit is built from a pasted job description (`backend/jobs/kits.go`,
`backend/internal/jobai/letters.go`). `POST /api/jobs/kits` takes a résumé and a pasted posting (80
to 20,000 characters, with an optional title, company, link, tone and notes for the writer). Title
and company come from the request, then the AI (`ExtractJobHeader`) when the candidate's AI route is
allowed, then a heuristic over the first lines ("Title at Company", labeled lines, "Join Acme");
without both the request is refused. The kit is a saved application with
`capture_payload.source = 'kit'` (listed by `GET /api/jobs/kits`, opened by
`GET /api/jobs/kits/{id}`) carrying a rule-based tailored résumé variant, a cover letter
(`GenerateCoverLetterWithNotes`, or the template letter, which spells skills as the résumé does,
aliases included, and signs with the applicant-profile, résumé or account name, like the follow-up)
and a follow-up email kept in `follow_up_draft`. A profile can build 30 kits and draft 60 follow-ups
a day. `POST /api/jobs/applications/{id}/follow-up-draft` drafts a follow-up for any application
from its status, applied date and latest linked mail (`DraftFollowUpEmail`, or a template), keeps it
as the latest draft, and the inbox offers it as "Draft follow-up" on threads linked to an
application. `POST /api/jobs/cover-letters/generate` also takes a pasted `jobDescription` in place
of `jobId`. With `save: true`, a draft that still has a placeholder comes back unsaved with
`unsavedReason`, so the paid draft is not lost. Saving a letter with a `jobId` the member may not see
(`jobdb.JobVisibleTo`: hidden, or another member's private clip) answers 404, like an unknown job; a
tailored résumé saves without the link. Kits are listed at `/jobs/apply/kits`, and the Pipeline page has a "New kit" action.

### Sharing and translating a résumé

A résumé can be shared by link (`backend/resume/share.go`): `GET|PUT /api/resumes/{id}/share` turns
a private link on or off (the first switch-on mints `share_slug`, which then stays, so a sent link
keeps working; `rotate: true` mints a new one and resets the view count, retiring the old link), and
`GET /api/public/resumes/{slug}` serves it without sign-in (`noindex`), counting at most one view
per address per half hour (`?preview=1` is not counted). A résumé is published under a person's
name: switching a link on without one answers 422 `resume_name_required`, and a new slug is the name
followed by a random suffix, which is what keeps it private. Hidden sections, and the glossary terms
only they mention, are left out of what is served. The read-only page is `/jobs/r/{slug}`, outside
the Jobs chrome (`web/apps/jobs/shell/resumes/share/`): the person first, with Email, Copy link and
Print or save PDF, then the résumé, whose terms explain themselves. Printing gives the résumé alone
on white pages. `POST /api/resumes/{id}/translate` (AI résumé access) saves an AI
translation into one of 14 languages as an `ai` variant; names, employers, dates and links keep
their spelling.

### Role searches

A candidate can keep up to five role searches (`backend/jobs/search_roles.go`,
`web/apps/jobs/shell/roles/`; `GET|POST /api/jobs/roles`, `PATCH|DELETE /api/jobs/roles/{id}`). More
than the main one needs Auto Apply. Each `jobtrace_search_roles` row keeps its own targeting
(titles, places, levels, job types, industries, pay, match floor) and résumé. The main search is the
apply-preferences row, which also holds the settings all roles share, such as excluded companies. A
new role copies the parts the candidate ticks from another. The role switcher sets the active role
(`jobs.activeRole` in local storage), apply preferences then take `?roleId=`, and an application can
be filed under a role (`jobtrace_applications.role_id`). The roles dialog has one host on the Jobs
layout, so it opens from the mobile drawer too.

### Daily limits

A plan caps how many jobs a member adds or applies to in a UTC day: 20 on Free and legacy Starter,
none on Pro. The cap is the `tracked_jobs` allowance in the host's billing catalog, so operators
change it in Admin → Usage limits and Pro lifts it with every other Pro feature.
`backend/jobs/daily_jobs.go` holds the rules, and every path that adds a job or marks one applied
goes through it:

- Adding a job by hand, from the catalog, from a pasted description, with Job Companion, over MCP or
  by picking it for AI Apply takes one place, as does confirming a forwarded application. A job
  already in the pipeline takes none.
- Applying takes a place unless the job was added the same day. A retry of the same job is free for
  the rest of the day.
- Undoing an automatic capture gives the place back. Deleting a job does not.
- Submissions AI Apply makes spend `job_applies` credits instead, and stages read from an employer's
  mail are never counted. Jobs already in the pipeline can always be edited and moved past Applied.
- When the allowance cannot be read, the job is saved.

Past the cap the API answers the shared usage-limit 402 with a sentence for the member.
`web/apps/jobs/platform/api/dailyJobLimitSignal.ts` picks it out of any response, and the layout
shows it with an upgrade button. Jobs a guest keeps on the device are not counted until they are
uploaded after sign-up; what does not fit that day stays on the device for the next one.

Metered actions (`backend/jobs/usage_limits.go`) are counted per profile over the last 24 hours in
`jobtrace_usage_events`.

| Action                        | Limit |
| ----------------------------- | ----- |
| Application kits              | 30    |
| AI cover letters              | 30    |
| Mock interviews               | 20    |
| Scored mock answers           | 200   |
| AI answers                    | 200   |
| Follow-up drafts              | 60    |
| Emails from the apply address | 60    |

A transaction-scoped advisory lock per profile and kind keeps parallel requests from passing the
limit together, and the limit answers 429. Usage rows older than a week, OAuth codes and tokens a
week past expiry (a revoked but unexpired token stays, so a replayed refresh is still caught), and
OAuth clients nobody connected are deleted by the hourly pipeline lifecycle pass
(`backend/jobs/retention_repository.go`).

### Connected assistants

Assistants reach Jobs through [LinearBits
MCP](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#linearbits-mcp). The
host runs the MCP server at `POST /api/mcp`, the OAuth endpoints, the consent page and the list of
connected apps. Jobs contributes its tools, resources and prompts through
`jobcontract.MCPHostContributor` (`backend/jobs/mcp_server.go`), and a tool is offered only while
its module flag is on.

| Scope        | Tools                                                                                                                                                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jobs:read`  | `get_job`, `list_matches`, `list_applications`, `get_pipeline_summary`, `get_application`, `get_preferences`, `get_credits`, `get_setup_status`, `list_unread_mail`, `list_resumes`, `get_resume`, `list_cover_letters`, `list_answers` |
| `jobs:write` | `save_job`, `decide_match`, `update_application_note`                                                                                                                                                                                   |

Consent can narrow the requested grant, and an omitted
scope defaults to `jobs:read`. `list_applications` accepts the previous page's `nextOffset` as
`offset`. The tracker supplies the same snooze and cooldown rules for `get_pipeline_summary` as it
uses in Jobs. Approving a match queues AI Apply and spends a credit.

`backend/jobs/oauth_server.go` still contains an OAuth and MCP server of its own. Jobs mounts it
only when the host opens the runtime without `Config.HostManagedMCP`, which the LinearBits host
always sets. The host requires PKCE S256. Its authorization codes work once within 10 minutes, access
tokens last one hour, and refresh tokens last 30 days and rotate on use. All are stored as SHA-256
hashes (`../linear-bits/backend/internal/domains/enterprise/mcp/`).

The host's consent page is `/connect`
(`../linear-bits/web/src/surfaces/account/connect/ConnectAppPage.tsx`). Both `/jobs/connect`
and the **AI assistants** list in Jobs settings call the canonical `/api/mcp/oauth/*` and
`/api/mcp/connected-apps*` routes. Members can search their connected assistants by name or permission
and expand a row for the descriptions of its granted scopes. Setup links and disconnect controls
retain the account's existing read-only rules.

### Telegram

The Telegram assistant is in `backend/jobs/telegram.go`. With `TELEGRAM_BOT_TOKEN` set (plus
`TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_API_BASE` for tests), a candidate
gets an eight-character code (`POST /api/jobs/telegram/link-code`, 15 minutes, stored hashed) and
sends it to the bot as `/start CODE`. `POST /api/telegram/webhook` accepts only requests carrying
the secret header, answers private chats only, and handles `/start`, `/summary`, `/stop` and the
Approve/Decline buttons (`a:` / `d:` plus the application id, checked against the linked candidate).
`StartTelegramWorker` sends the daily summary (unread apply mail, matches waiting from the last 14
days with buttons for three, the next interview) once a day at the hour the candidate picks in UTC.
`GET|PATCH|DELETE /api/jobs/telegram` read, change and unlink.

The summary counts saved roles that AI Apply never ran for, and retries temporary provider failures
during the selected delivery hour.

### Settings and guided setup

`/jobs/settings/*` has its own shell (`web/apps/jobs/shell/settings/JobsSettingsWorkspace.tsx`) with
a grouped navigation rail, search, and a hub
(`web/apps/jobs/shell/settings/pages/SettingsHubPage.tsx`) that shows current values.

| Page                                 | Contents                                                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/jobs/settings/all`                 | Every setting, from the catalog in `web/apps/jobs/shell/settings/settingsIndex.ts`. Supports `?q=`, `?area=` and `?find=<label>`, which jumps to and focuses one setting |
| `/jobs/settings/features/:featureId` | The settings and setup records for one workspace                                                                                                                         |
| `/jobs/settings/getting-started`     | Guided setup                                                                                                                                                             |
| `/jobs/settings/search`              | Search defaults, weekly target, role searches, and starred, watched and hidden lists                                                                                     |
| `/jobs/settings/matching`            | Match preferences for each role (`ApplyPreferencesPanel`)                                                                                                                |
| `/jobs/settings/pipeline`            | Auto-close rules, apply inbox address and health, portal identity, email signature, undo-send window and forwarding                                                      |
| `/jobs/settings/ai-apply`            | The same controls as `/jobs/apply/ai?view=setup`                                                                                                                         |
| `/jobs/settings/notifications`       | Email alerts and Telegram                                                                                                                                                |
| `/jobs/settings/connections`         | AI providers, Job Companion and assistants                                                                                                                               |
| `/jobs/settings/preferences`         | Density, default pipeline view, Home cards and the studio dock                                                                                                           |
| `/jobs/settings/data`                | Clear this browser's data, exports, plan and credits, and the private workspace                                                                                          |

Multi-field forms share one unsaved-draft guard
(`web/apps/jobs/shell/settings/settingsContext.tsx`). Signed-out visitors can manage settings stored
on the device; account-only pages show a sign-in prompt. Older `/jobs/settings#<section>` links
redirect to their page and keep query parameters (`web/apps/jobs/shell/settings/settingsPaths.ts`).

Guided setup at `/jobs/get-started` walks through steps from `GET /api/jobs/setup-status` (shared
with the MCP `get_setup_status` tool): a résumé, target titles and places, form basics, AI Apply,
Job Companion, and a first kit. Home shows a dismissible "Finish setting up" row until setup is
done. Targeting counts saved titles on any role search. Guided setup preserves additional places and
coordinates when changing a title, and can save Hybrid as the work mode without a city. Tracker CSV
import flags invalid applied dates during preview. Late tracker pages preserve recent stage changes,
and a late résumé variant list keeps variants saved during that request.

### What Jobs shares with Learn

Jobs reuses Learn instead of duplicating it:

- Export storage and Jobs notification preferences live in Learn Profile. AI provider keys are
  shared with AI Coach.
- Credentials are Learn Certifications, and skills come from the Tech Encyclopedia.
- Guest data migrates through Learn's sign-in migrator
  (`../linear-bits/web/src/store/guestPersistence/productMigrators.ts`).
- One résumé strength score (`../linear-bits/web/src/lib/resume/resumeGrade.ts`) is shared by Jobs,
  the Interview Room résumé panel, and the Command Center.

Jobs settings live under the revisioned `jobs` key of the merged `/api/profiles/me/settings` blob.
The old search board's view, sort, work mode and posting signals are a Learn preference
(`../linear-bits/web/src/store/user-prefs/jobSearchPrefs.ts`). No settings page edits them, because
no route opens that board (the old board UI was removed).
`../linear-bits/web/src/surfaces/account/settings/useJobSearchPrefsSync.ts` carries it under
`jobs.discovery` in that blob for signed-in accounts. The live copy records its owning account; at
sign-out that account's copy is set aside under `<key>@<accountId>` and the signed-out reader starts
from the defaults, so the next account to sign in never inherits (or pushes) it. A signed-out
reader's picks are kept: the next account takes them as its local copy, and an account whose
set-aside copy is here gets that copy back with the picks laid over it.

Operators set the extension marketplace links, board view and sort order at Admin → Jobs → Settings.
The host registers `backend/siteconfig` to validate and publish the `jobs` block. The client reads it
through `useJobsSiteConfig()` and applies the defaults in `web/apps/jobs/lib/siteConfig.ts`.
Learn's command palette
(⌘K) lists the Jobs destinations for viewers Jobs is open to.

The old `/resume` route redirects to `/jobs/resumes`. The Interview Room keeps its own résumé
analysis panel
(`../linear-bits/web/src/surfaces/career/interview/console/panels/ResumeAnalysisPanel.tsx`), which
can also use a résumé from Jobs; its state lives in
`../linear-bits/web/src/surfaces/career/resume/lib/resumeStore.ts`. The panel is open to the owner
and admins only, closes with the `resume_studio` flag, and calls
`/api/resume/{parsers,formats,parse,questions,evaluate}` (the `/api/resume/health` probe remains
public).

### Operator console

Operators work in the Jobs module of the host's admin console
(`../linear-bits/web/src/surfaces/platform/admin/modules/jobs/JobsWorkbench.tsx`, which mounts
`web/jobsPlatform/JobsPlatformConsole.tsx`). Its API is in `backend/jobs/admin_ops.go`.

| Tab          | Contents                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------- |
| Overview     | Members, employers, AI Apply, credits and mail queues, with what needs an operator first |
| Mail         | Undelivered notifications and forwards, and email applications to resolve                |
| Employers    | Employer verification                                                                    |
| Extension    | Job Companion access tokens                                                              |
| Settings     | The `jobs` block of the site config described above                                      |
| AI Providers | Which AI providers members may connect, and AI Apply pacing                              |

### Policy rules

`backend/jobs/policyrules` is the one table of sponsorship, clearance and citizenship wording (US,
UK, Australian and Canadian), posting-health heuristics and scam signals. Captured postings are read
with it. `backend/jobs/apply_eligibility.go` can also hold a job back from AI Apply on these rules, but
no route calls that check today. From `backend/`, `go generate ./jobs/policyrules` writes
`backend/jobs/policyrules/rules.json`, which Job Companion compiles into its own rules
(ECMAScript-compatible patterns, flag `i`). A test fails when the file is stale.

### Retired catalog ingest

Earlier versions polled employer boards and job feeds into a central catalog. That subsystem was
removed, and with it feed polling, geocoding and Near me, company discovery, duplicate review,
catalog embeddings, saved-search alerts, salary snapshots, market trends and the automatic matching
pass. What remains matters when you change this code:

- **Tables.** The host's migrations still create the catalog tables, such as
  `jobtrace_ingest_settings`, `jobtrace_saved_searches`, `jobtrace_company_watches`,
  `jobtrace_mutes` and `jobtrace_job_reports`. Some are still read for account export and erasure.
  `jobtrace_jobs` is in active use for captured postings and employer postings.
- **Retired UI and client wrappers.** The former board, salary explorer, market trends, saved-search
  UI, company directory, match deck (`shell/apply/overview/`), and dead catalog API wrappers have
  been removed. Live posting reads use `GET /api/jobs/postings/{id}` (`LinkedJobDrawer`, résumé
  Tailor panel, batch tailor queue).
- **Policy checks.** Dead `applySkipReason` catalog checks were retired (`backend/jobs/country_keys.go`
  retains only the live `countryKey`, `authorizedCountryKeys`, and `remoteAnywhereRe` helpers).

Do not add a new caller to these routes, tables or components. Score a posting with
`POST /api/jobs/ats-score` or read the saved description on the application instead.

### Elastic Feature Registry & Unified ATS Adapter Catalog

Linear Jobs uses an Open/Closed, capability-driven architecture across Go, React, and Job Companion
so new capabilities plug in without editing central routers, store-binding boilerplate, or core pages:

- **Backend Elastic Core (`backend/jobs/feature_registry.go`, `backend/jobs/stores_bind.go`, `backend/jobs/request_helpers.go`).**
  Generic `bindCap[T]` / `storeCapability[T]` helpers resolve narrow read/write store traits lazily.
  Feature modules self-register via `RegisterFeatureModule(StaticFeatureModule{...})` with strict
  slug validation, duplicate rejection, deterministic mounting, optional `HealthCheckFeature` and
  `MCPFeatureContributor` traits (with centralized nil-profile guard and `mcp.UserError` translation),
  and live capability discovery at `GET /api/jobs/capabilities`.
- **Unified 24-Provider ATS Adapter Registry (`backend/jobs/ats_registry.go`, `browser/extensions/job-companion/ats-registry.js`).**
  Declares 24 ATS adapters (first-party `linearbits`, Greenhouse, Lever, Ashby, Workday,
  SmartRecruiters, BambooHR, Workable, Rippling, iCIMS, Taleo, Oracle Cloud HCM, SAP SuccessFactors,
  Jobvite, Breezy, Recruitee, Personio, Pinpoint, Dover, Gem, Eightfold, JazzHR, Teamtailor, Comeet)
  with automation tiers, host suffixes, typical fill times, screening prompts, and live telemetry
  (`GET /api/jobs/ats/adapters`). The browser extension exports a self-contained `registerAtsRegistry`
  page dependency plus `getAtsAdapter` and `listAtsAdapters`.
- **Extended Career OS API Surface (23 endpoints, zero schema migrations).**
  Covers Smart Apply Readiness Planner & Auto-Router (`POST /api/jobs/apply/plan`), 1-Click Express
  Apply (`POST /api/jobs/apply/express`), ATS Screening Question Predictor
  (`POST /api/jobs/ai-apply/predict-questions`), AI Apply Queue Optimizer
  (`POST /api/jobs/ai-apply/optimize-queue`), Bulk Pipeline Triage (`POST /api/jobs/applications/bulk`),
  Application Health & Ghost-Risk Radar (`GET /api/jobs/applications/health`), Pipeline Forecast &
  Offer-ETA (`GET /api/jobs/analytics/forecast`), Deep JD Analyzer (`POST /api/jobs/analyze-jd`),
  Company Surge Radar Insights (`GET /api/jobs/companies/radar-insights`), Multi-Résumé Fit Matrix
  (`POST /api/jobs/resumes/compare-fit`), Résumé Bullet Impact Audit (`POST /api/resumes/{id}/audit`),
  Cover Letter 3-Angle A/B Studio (`POST /api/jobs/cover-letters/variants`), Answer Library Readiness
  Matrix (`GET /api/jobs/answers/readiness-matrix`), 3-Touch Follow-Up Sequence Planner
  (`GET /api/jobs/applications/{id}/sequence`), Apply Inbox Recruiter SLA Insights
  (`GET /api/jobs/mail/insights`), Interview Day Dossier (`GET /api/jobs/applications/{id}/dossier`),
  Mock Interview Mastery Analytics (`GET /api/jobs/mock-interviews/analytics`), Referral Warm-Path
  Matcher (`GET /api/jobs/network/warm-paths`), 4-Year Equity/Tax/COL Offer Modeler
  (`POST /api/jobs/offers/model`), Weekly Work-Search Compliance Auditor
  (`GET /api/jobs/work-search/compliance`), and Employer Hiring Funnel & Scorecard Calibration
  (`GET /api/employer/organizations/{orgId}/hiring-insights`).
- **Frontend Elastic Tool Registry & Drawer (`web/apps/jobs/lib/featureRegistry.ts`, `web/apps/jobs/shell/tools/`).**
  `JobsFeatureRegistry` registers all 19 UI tool entries declaratively. `<JobsToolsHost />` (mounted
  in `JobsLayout.tsx`) renders the unified `JobsToolsDrawer` via a runtime-scoped `AppRuntime` token
  and `openJobsTool(...)`, reachable from `Alt+J` / `⌥J` (`JobsQuickPalette.tsx`) and contextual
  triggers across Home, Companies & Jobs, Pipeline, AI Apply, Inbox, Résumé Studio, Interviews,
  Network CRM, Salaries & Offers, Work Search, and Hiring Studio. Express Apply and Bulk Triage
  broadcast `notifyApplicationsChanged(...)` so Home, sidebar, and Pipeline counts stay immediately
  in sync.

