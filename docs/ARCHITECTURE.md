# Linear Jobs architecture

This is the canonical design reference for Linear Jobs. The host platform's
[architecture](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#jobs) keeps only the integration
contract (build tags, `shared/jobcontract`, OSS stubs, schema ownership). Paths below are
relative to this repository unless they start with `../linear-bits/` (the host checkout) or
`../linear-browser-extension/`.

## Product and runtime behavior

Jobs (`/jobs`) is LinearBits' tech job search: software, web, mobile, data, AI/ML, DevOps/SRE,
security, QA, IT operations, architecture, and engineering leadership roles only. It is a sealed
app surface like the admin console: `web/apps/jobs/` (alias `@jobs`, with OSS stubs in `../linear-bits/web/src/lib/jobsPlatform/unavailableJobs/`) is a
consolidated vertical surface, owns its own router under `/jobs` (`JobsApp.tsx`, paths and legacy
redirects in `jobsPaths.ts` and `lib/routing/legacyRoutes.ts`), and the learner app
reaches it only through the lazy imports in `../linear-bits/web/src/shell/routing/routes.tsx`. It renders inside
Learn's chrome with Learn's session, components, design tokens, toasts, analytics, and checkout;
its own styles are scoped under `.jobs-app`. The API is `backend` (`github.com/LinearBits/linear-job`, injected via `-tags jobs_embedded` through `../linear-bits/backend/shared/jobcontract`) on the
`linear_job` schema (see [DATABASE.md](https://github.com/LinearBits/linear-bits/blob/main/docs/DATABASE.md)). Jobs pages remount on a session or account
change so in-memory application, letter, and profile data cannot carry into another account;
shared provider settings remount on account change as well.
Application eligibility is separate from source availability: current postings are under 30 days,
old postings are 30–59 days, and very old postings are 60+ days. After 30 elapsed days, new
applications require an active evergreen posting. The source must have confirmed it within
the past 48 hours and at least 7 days after discovery. A future confirmation is invalid.
At 90 elapsed days all new applications are blocked. These rules cover assisted, first-party,
email, and AI Apply. Queue execution and
email delivery recheck availability; existing submissions and pipeline history remain readable.
Catalog list and detail responses expose `applicationEligibility` (category, canApply, reason);
the browser also evaluates elapsed age so an older response cannot reopen an expired posting.
Age uses the earliest known publication or first-seen timestamp, so recrawling or changing a
posting date cannot reset its age. A missing publication date stays labeled unknown. The
first-seen date still controls eligibility. Ghost-risk scores do not override these rules.
Catalog and résumé-match lists place blocked postings after eligible postings before limiting or
paginating, under every user-facing sort. The selected sort is preserved within each group,
including the local preview catalog; internal saved-search scans retain chronological cursor order.
Posting-details recommendations follow the same age rules, and similar roles list eligible
postings first. Source corroboration counts distinct providers with active, visible sightings.
Market pay percentiles use the full matching public cohort by role, country, seniority, and
currency when the posting supplies those fields. The posting drawer's benchmark is the same cached
`/api/jobs/comp/benchmark` figure the Salaries page shows, read only by the job detail route and
shown from the minimum salary-insight sample up.

Private role notes are stored on the device under account-and-job keys; guest notes have a separate namespace. Older notes without an account key are not imported because their owner cannot be established.

The optional **Private workspace** at `/jobs/private-workspace` opens from the workspace
menu. It combines a separate read-only archive with an encrypted, editable tracker. The menu checks
`GET /api/jobs/private-workspace/access`. The index and `/files/{id}` endpoints independently
require a signed-in, verified platform owner or admin matching the configured email. Other
admins, impersonated sessions, suspended accounts and extension credentials have no access.
The host injects a dedicated bucket reader and key through `jobcontract.PrivateWorkspace`.
Missing configuration disables the workspace. Its files are never part of résumé storage,
public profiles, account exports, AI context, search indexing or the browser extension.

The encrypted manifest holds the original relative paths and opaque file IDs. Each read
authenticates the object with AES-256-GCM using its storage key as associated data. Downloads
must also match the manifest size and SHA-256. Responses prohibit caching. The app displays
the archive inside an analytics-blocked section and resets its in-memory state on account
changes. Returning tabs must revalidate access before revealing content again. Imported
HTML contributes only text, permitted links and structured fields. Saved scripts and
spreadsheet formulas never run. The records browser opens combined PDFs at the referenced
page, searches original metadata and displays archived correspondence without sending mail.
DOCX, ODT and RTF previews use the in-browser document reader. HEIC and TIFF previews
depend on browser support. Every entry retains its original download.

### Private tracker and follow-ups

On the first authorized Jobs visit, the app reads the archive's unique tracker, opens
any existing encrypted browser draft through `POST /api/jobs/private-workspace/tracker/{id}/open`
and creates a private tracker in Jobs. A draft is removed only after its exact contents
are imported successfully. A separate draft found after initialization stays on its
original device and the tracker displays a warning. The archive stays unchanged. The
tracker still uses its original column definitions, other sheets and document links.
The queue and reminders operate on the saved Jobs data after initialization.

`GET` and `POST /api/jobs/private-workspace/follow-ups` load and save application rows,
review dates, next steps, activity history and the other sheets' edits. Applying a
record saves it immediately. The calculator has its own save action. Summaries and
pay comparisons are recomputed locally. **Reset to original** requires confirmation
and replaces the synced tracker on every device. **Download XLSX** makes an unencrypted
values-only snapshot. The original file remains available separately.

The server rechecks the current designated administrator, the session's profile ID
against `X-Jobs-Profile` and the authenticated archive index on every read and write.
The `linear_job.private_follow_ups` table holds a single ciphertext per profile. A
dedicated HKDF-derived AES-GCM key authenticates the data against the profile, file ID,
workbook hash and revision. SQL checks the previous revision atomically, including
initial creation. A stale write returns 409. A changed archive or key cannot silently
replace an existing tracker. The account erasure plan deletes this row.

The Jobs bell and Home show counts from
`GET /api/jobs/private-workspace/reminders?today=YYYY-MM-DD`. A visible session checks
every minute, after edits and upon return to the tab. Changes broadcast a wake-up
signal without record data. The queue at `/jobs/pipeline?followups=1` shows due and
overdue reviews alongside normal items. **Private** also shows upcoming and completed
reminders. Private rows never enter the shared queue API, Companion, MCP, AI drafting,
inbox, emails, reports or general account exports. Marking inbox notifications read
does not complete a private reminder. These are in-app reminders only. When Jobs is
closed, missed reviews appear on the next authorized visit.

- Explicit review dates win. An undated New or Verify lead starts today, Interview and
  Offer tomorrow, and Waiting in three days. Applied uses the application date when
  available and otherwise today, plus three days for contract, part-time or First
  priority, and seven days for other roles.
- **Snooze 3d** moves the review three calendar days from today. **Log outreach** records
  contact and schedules another review in five days. It sends no message.
- **Done** stops reminders until a new date, stage or next step is saved. Closing an
  application removes it from the queue. Reopening it in the tracker resumes scheduling.

Role-readiness snapshots also use account-and-job keys; older unscoped snapshots are not imported.
Résumé enrichment fills blank preferences without replacing explicit choices, identifies current
employment only from ongoing roles, and scopes cached candidate details to the owning profile.
Launchpad checks résumé ownership before saving targeting changes. Delayed language suggestions
cannot override a manual selection or survive an account change. AI Apply stops queueing when a
configured reapply-history check fails. Negotiation drafts mention a competing offer only when
the candidate provides its amount. Public résumé credential opt-outs acknowledge successful
persistence; failed writes return an error. Billing and résumé day-streak summaries count distinct
consecutive activity dates, not consecutive correct answers.

Learn links into Jobs without importing `@jobs`: `../linear-bits/web/src/lib/navigation/jobsRoute.ts` holds the Jobs
paths Learn may link to (`jobsLink`, `jobsAtCompanyLink`, `jobsForSkillLink`), pinned to
`web/apps/jobs/jobsPaths.ts` by `web/apps/jobs/jobsPaths.test.ts`, and `../linear-bits/web/src/platform/api/jobsSummaryApi.ts`
reads the tracker counts, the Jobs unread count and alerts, and the next scheduled interview for Learn surfaces.
Those seams carry ⌘K's Jobs pages, the company-prep portal's "Open roles at …", the Tech
Encyclopedia's per-skill Jobs link, and the dashboard's lazy job-search card
(`surfaces/learning/learn/dashboard/DashboardJobsCard.tsx`, hidden until the learner has tracker activity).
The other direction goes through Learn's own stores: Job tracker › Interviews offers the next
scheduled interview as Learn's interview (`pipeline/interviews/learnInterviewBridge.ts` writes the
learn profile's `interviewDate`, and `targetCompanyId` when the employer is one of Learn's interview
companies), so the dashboard countdowns and company practice plan follow the real loop. Apply
credits refill on the 1st of each UTC month (`monthlyCreditPeriodRef`) for plans with a monthly
allowance; staff see their real monthly allowance (200), and only a plan with no `job_applies` cap
reads "Unlimited". The first balance is on the ledger as `initial_grant`, so the ledger adds up to the
balance. The badge shows spendable credits and the credits open AI Apply runs hold. A job's
drawer excludes its own run from that reservation check. The credits endpoint reads the balance,
reservations, and recent ledger from one snapshot and keeps the balance visible if the activity
read fails. Open Jobs tabs refresh after local credit changes, when brought into focus, and at the
UTC month boundary. Assisted Apply opens a browser tab and records the action without using a
credit. The user finishes and submits the form on the employer’s site.
An inbox outage leaves AI Apply history, cancellation, and held email review accessible.
The overview reports an unavailable credit balance explicitly, and inbox provisioning moves
through members by their last attempt so persistent failures cannot hold up newer accounts.

| Workspace | Routes | Notes |
| --- | --- | --- |
| Home | `/jobs` | What a member sees after signing in: **Follow-ups** (what is due and why, with Done and Snooze, then what comes next) beside **Pipeline** (every stage with its count, the weekly goal, and the latest jobs with their source website and match). Below them: the Job Companion switch (Ask me or Automatic; neither until the member picks one), customizable cards for interviews, résumé, watchlist and inbox, then next steps from the battle plan. Visitors get employer search, a sign-in card and the company list instead |
| Find jobs | `/jobs/search`, `/jobs/companies`, `/jobs/market`, `/jobs/market/salaries` | Unified job search (a split preview beside the list on desktop + detail drawer, `j`/`k`/`s`/`c`/`h` shortcuts, quick presets, dropdown-pill filter bar with the rest under More filters, flat job cards with one primary (Apply) whose secondary actions sit in a ⋯ menu, Not interested in a company with a Hidden companies list, Recently viewed) paired with market pulse trends and the salary benchmarker (one command row with a Trends · Salaries switch, stats folded to "+N", window and secondary actions in dropdowns; a skill watchlist on Trends; "Your pay vs. the market" card with a saved pay target that links to Find jobs by `salaryMin`), and the pinnable company directory as flat cards with compare (up to three side by side) |
| Pipeline | `/jobs/pipeline`, `/jobs/pipeline/inbox`, `/jobs/pipeline/interviews`, `/jobs/pipeline/scheduler`, `/jobs/pipeline/network`, `/jobs/work-search` | One command row (stage pills folded to "+N", one Signals dropdown for follow-ups, stale and snoozed roles, Table ⇄ Board, More popover with CSV/JSON export, CSV import and insights); Board defaults to three wider active stages, with a Saved & Closed toggle (explicit stage filters reveal those columns); cards show company, location, available employment details, stage timing, a next-move strip and a ⋯ menu; snooze a role on this device (3 days / 1 week / 2 weeks); bulk stage transitions, `Unread` inbox filter, interview countdowns & persistent prep checklist, scheduler, and US unemployment work-search records |
| Apply Kit | `/jobs/resumes`, `/jobs/apply/ai`, `/jobs/apply/profile`, `/jobs/apply/cover-letters`, `/jobs/apply/templates` (`/jobs/apply` → AI Apply; `/jobs/apply/settings[?…][#…]` → `/jobs/apply/ai?view=setup`) | Every page opens with one `JobsCommandRow` (`design/components/JobsCommandRow.tsx` + `styles/jobs-command.css`: a flat compact row with bordered metrics, segmented views, popovers). Résumé Studio is one ultra-compact precision IDE page for editing and tailoring (`shell/resumes/ResumeEditor.tsx` + `studio/studio-compact.css` + `encyclopedia/`): the résumé page fills the edge-to-edge centre and is edited in place (`EditableResumeCanvas` `variant="studio"`, a true 8.5in page fitted with CSS `zoom`), with one 36px single-row command bar above it (back, inline title + switcher, **Your file | Editable** switch, status chip, micro strength pill, active target-job pill, variant switcher, Export, ⋯, Save); a slim block-tools bar floats in only while a block is selected and adds a zero-token **Encyclopedia Bullet Booster** (`customize/BulletBoosterStrip.tsx`) plus 1-click AI bullet rewrite; the 36px left outline rail (`[`, hover/pin to 216px) shows completeness, coach notes, unbacked-skill count, proportional per-section page space-budget bars, and move/copy/hide controls; the right edge pairs a drag-resizable inspector (`280–440px`, persisted, `]`) with a 40px icon-only 7-tool strip (**Edit · Improve · Tailor · Prepare · Encyclopedia · Design · History**, `⌥1–7`; Improve holds Insights and Tailor holds Matches as panel views); and a 26px bottom bar holds words, pages, 3-step density presets (`Tight · Std · Airy`), Shrink to fit, live token-savings telemetry, everyday lenses (Page breaks, 6-second scan, ATS text) with **Lenses ▾**, zoom (− % + fit), save state, and settings popover. Switching résumés lives in the name switcher (no tab row). Uploads are parsed field by field (`ParseResume` with `resumeParseSchema`): contact headline and tagline, each role's and school's location, a project's role and link, skills one per item with their category, and the headings the résumé itself prints (moved into `presentation.sectionTitles` by `adoptParsedSectionTitlesOver`, keeping the user's own renames), so templates and exports print the same words; the headline gets its own read-only `contact.headline` vector chunk. Deep Tech Encyclopedia integration (`shell/resumes/encyclopedia/` over the 160-entry `@linearbits/encyclopedia`, comparisons, and reference stacks) powers: hover explain cards (`intel/textEntityAtPoint.ts`), the dedicated **Encyclopedia** panel (searchable 160-skill browser, skill proof-depth audit flagging unbacked listed skills and implicit bullet skills, 1-click alias/category canonicalization, transferable adjacent JD matches with head-to-head comparisons, reference stack alignment, cheat-sheet vocabulary, and production playbooks), the zero-token canvas Bullet Booster, and Prepare's "Questions on your skills" (`prepare/SkillInterviewPrep.tsx`). AI that is not set up opens an in-place connect dialog (`ai/ConnectAIProviderDialog.tsx`). Tailoring never leaves the page and aggressively saves tokens when tailoring the same résumé repeatedly (`backend/resume/jd_distill.go`, `tailor_reuse.go`, `repository_ai_cache.go`, `backend/shared/llm` prompt caching): deterministic JD distillation strips EEO/benefits boilerplate and canonicalizes tech aliases for exact 0-token cache hits across noise; ≥85% similar cached tailorings for the same base résumé revision auto-reuse at 0 tokens (with a **Run fresh AI pass** override on the draft ribbon); fresh LLM calls put static rules + candidate chunks in a resume-first provider-cached prefix (Anthropic `cache_control: ephemeral`, OpenAI `prompt_cache_key`, Gemini implicit prefix) ahead of the distilled JD delta, with **Instant 0-tok · Lean Delta · Full RAG** depth modes, per-bullet inline diff/revert (`studio/DraftDiffPicker.tsx`), and a **Batch tailor queue** (`studio/TailorBatchQueue.tsx`) for multiple pipeline jobs sharing one warm prefix cache. `?panel=tailor` opens Tailor; `?panel=encyclopedia` opens Encyclopedia; `?tab=matches` opens Matches. Also `⌘/` palette, find & replace, snapshots, Markdown / JSON Resume export — `shell/resumes/{studio,encyclopedia,library,matches,workspace,coach,history}`. AI Apply (`auto_apply`, Pro-only) streamlines into three views **Apply · Activity · Setup** (`?view=`; `?view=queue` and `?view=deck` open Apply, with `deck` showing **Company Radar**): **Apply** is a master–detail queue: a one-line live strip (`AIApplyLiveCockpit`: what is applying, step n/5, Show tab, Pause/Resume, the log behind ▾), compact run rows (`AIApplyRunRow`) grouped under Needs you · In progress · Queued with one inline action and a ⋯ menu (Retry, Cancel, View proof, Employer site), the run inspector on the right (the only full stepper; answer & retry, save to Answer Library, I finished it, proof, steps), and one **Add to queue** card switching between saved jobs and **Company Radar**; the engine state, the Chrome companion, the apply email and capacity live in the page row's engine popover (`AIApplyEngineBar`); explicit apply actions (queuing saved jobs, retrying runs) auto-enable AI Apply when paused and auto-wake the connected extension runner, while Free/downgraded users still retain read-only proof inspection, open-run cancellation, email review resolution, and saved site-account management alongside manual Apply Kit tools (`Profile & answers`, `Cover letters`, `Templates`, manual `Kits`, `Search Roles`, manual Jobs Inbox, and Tracker); **Activity** is history: `AIApplyEmailReviews`, search/status/source/sort filters with refresh and CSV exports under ⋯, and one newest-first list of the same rows (finished runs show the tracker outcome); **Setup** is one settings column (`AIApplySettingsUI`): Automation, Extension (`#extension`), Applies as, Site accounts, AI connections, Match preferences (`#apply-preferences`), Skip rules (learned declines + muted roles) and Board reliability. Writing Kit: Profile & answers (favorite answers, one-click copy), Cover letters, Templates |
| Hiring | `/jobs/employer/*` | Compact Employer workspace: interactive 5-cell hiring KPI strip, clickable stage balance bars, role status pill strip, `j`/`k` + `Enter` candidate keyboard triage, Candidate comparison, Interview Room links, `?applicant=<id>` deep links, and an ERP workspace link in Settings (see [hiring with the ERP](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#people-and-hiring-across-learn-jobs-and-the-erp)). Adding a teammate, by email or by account, always sends an invitation: the invitee accepts or declines it in Hiring Studio (`GET /api/employer/invitations`, `POST /api/employer/invitations/{id}/accept` or `/decline`, refused while impersonating), and only an address its account has confirmed can answer it. One account creates at most 10 companies; operators are exempt |

Résumé Studio opens on the library at `/jobs/resumes` (`shell/resumes/library/ResumeHub.tsx`).
An empty library offers file upload, pasted text, a blank draft and four illustrated role
starters. Preview shows the real template and sample data without using a slot. After the
first save, the starters become compact preview links and New résumé groups creation actions.
Filter, sort and compare appear with a second résumé. Card and list views share the filter,
order and default résumé across editor visits. At capacity, creation actions disappear.
The cover art stays out of the document and its exports.

On phones, editable drafts open to the form with a section picker and a Preview button.
Explicit tool links and uploaded file previews take priority. Export remains available on
small screens, and Save appears while edits are pending. Text and JSON exports, reading
statistics and read-aloud follow the draft on screen. PDF and Word exports of a tailored
draft require applying it or saving a variant.

The LLM Engineer starter covers retrieval, tool calling and prompt evaluation. All Studio
matches shortcuts open the same panel. Guests can browse by skill. Owners can save changes
and rank in one action, connecting a résumé AI provider if needed. Only an explicit action
requests ranking through `POST /api/jobs/resumes/{id}/matches`. Switching tools reuses the
result. A failed refresh can retain the last matches for the same saved version. Edits and
access changes clear those results. The server filters recent active openings by
declared skills, prioritizes title overlap, then sends up to 12 visible roles in one request to
the configured résumé LLM. Only the selected résumé evidence and short job excerpts go into the
prompt. The server validates one score and explanation per opening, checks skill labels against
the supplied text and reattaches the catalog records by position. It caches validated decisions
for ten minutes per owner, résumé, provider, model and input. Job Search, Home and AI Apply
keep their separate catalog scoring. Studio never substitutes those scores after a provider error.

The Pipeline table paginates at 25, 50, or 100 rows, with first/previous/next/last controls,
a page jump, a range announcement, and page/size in the URL. Selecting all selects only the current
page. The table scrolls within a bounded area with sticky headings; Board columns scroll independently
and reveal 20 more cards at a time. Loading uses the existing 100-record server batches: a requested
page fetches the rows it needs, while filtering, nondefault sorting, or Board view loads the remaining
batches sequentially. Failed reads stop automatic loading and expose Retry. Loaded counts remain
visible until the account is complete; partial Insights never presents a loaded subset's response
rate as the account headline.

Pipeline filters retain notes presence, recorded AIApply import notes, rejected versus withdrawn,
inclusive UTC applied-date boundaries, unread email, employer-last mail, and waiting-for-reply mail
in the URL alongside search and stage. Filter/sort/size changes reset pagination; Clear all filters
retains the chosen size. Applied-date sorting puts missing dates last and all sorts break ties by
application id. CSV exports distinguish the current page from all loaded matching rows. Mail badges
read every loaded application in batches of 100 with at most three requests in flight. Loading
another page keeps pending reads. Window focus and explicit refresh reload the badges. Private
mail controls remain hidden for guests and impersonated sessions. Detail sheets add section jumps,
exact applied/update times, import provenance where recorded, a shareable application link, a
single-record CSV, expandable notes, dated-note insertion, and message refresh. Note saving blocks
close/previous/next until it finishes. Long titles wrap, and centred Pipeline dialogs keep their
scroll inside the viewport.

A shared link can open, edit or remove a record beyond the loaded pages. Quick Add saves a
selected résumé on a catalog application using its returned version. If the résumé update fails,
the tracker keeps the job, reports the partial save and stops before queuing AI Apply.

Each visible signed-in tab opens one event stream. The first connection establishes a cursor
even for an empty tracker. Reconnects replay up to 32 changes from the last two minutes.
An incomplete replay sends `application.resync` so the tracker reloads. The tracker combines changed
IDs and reads up to 100 at once with `GET /api/jobs/applications?applicationIds=…`. The `byId`
map contains the member’s applications and an explicit null for each missing or inaccessible ID.
A failed read or omitted key leaves the displayed record intact.

Pipeline lifecycle rules (`jobs/pipeline_lifecycle.go`) default to closing Applied
entries as **No response** after 60 days of silence, checked hourly in bounded, row-locked batches.
The signed-in owner can disable this or choose 14–365 days in Settings → Pipeline rules or through
the Tracker’s Rules control. Applied needs a known
application date. Interviewing closes after half that window (at least 14 days, so 30 by default),
counted from its last stage move, meaningful mail or interview slot; a recruiter reply reopens it
to Interviewing, not Applied. Silence never reads `updated_at`: note edits, drafts, catalog matches
and automatic acknowledgements do not reset it. Meaningful recruiter replies and outbound
application mail advance activity. Future reminders, pending interviews and active AI Apply runs
hold entries open; Saved, Tentative and Offer are never aged out. The tracker flags Applied and
Interviewing rows quiet for 7 days (follow up) and 14 days (stale), and times later stages from
`pipelineActivityAt`. Explicit reopening restarts the clock without replacing the original applied
date. Automatic transitions and closure reasons enter the application timeline. No response counts
as a submitted application, never an employer reply.

Forwarding an original recruiter email to the owner's Apply Inbox from their own account or
applicant-vault email (never an apply alias) creates an unsubmitted **Tentative** entry in Saved;
a forward from any other sender is stored as ordinary mail. `jobs/pipeline_forward.go` reads original From/Subject/Date headers
from text or HTML-only forwards and retains them as unverified provenance separate from editable
notes. Exact posting URLs or LinearBits job IDs can fill role, company, location and description
from the visible catalog; arbitrary email URLs are never fetched. Missing details stay blank.
Imports deduplicate by owner and original-message fingerprint, existing posting URL or catalog job;
mail is attached without changing an existing application's stage. The review endpoint requires
role, company, stage and, for submitted stages, the actual application date. Ordinary application
creation rejects the reserved Tentative stage. Tentative entries
cannot bypass review via web or Companion stage changes and are excluded from submission statistics
and work-search records. Both clients stop a stage update if the current application cannot be read,
and Companion stage changes add the same timeline event as web changes. Linking a résumé or variant
requires an available ownership-checking service; unlinking remains available. Forwarded content cannot automatically change stages or create interviews;
automatic direct-mail stage transitions and interview events (with their scheduling link) require
the mail's `In-Reply-To`/`References` to quote a message the candidate sent on that thread (not an
earlier inbound Message-ID, which its sender chooses) and a meaningful classification. Other
interview invites still land in Interviews, but without the scheduling link, the application or a
stage move. Reminder emails never carry a
scheduling link; Interviews shows it in-app. Closed rejections and withdrawals are preserved.

Deleting a tracked application returns a conflict while an AI Apply run is queued, running, or
waiting for user input, or while email delivery remains unresolved. Stop the run or resolve the
delivery first; this preserves pending delivery payloads and reconciliation records.
The tracker restores the card after a rejected deletion and displays the server's resolution message.

Re-tracking an existing application checks its current stage under a database row lock before advancing it, so concurrent pipeline edits cannot be rolled back or terminal stages reopened. Timeline events use the stage observed under that lock.
Creating a tracked application with a historical applied date saves the row and date atomically.
A date-write failure leaves no partial application; replaying an existing import preserves its
original applied date.

The work-search record (`/jobs/work-search`) counts tracked applications plus activities logged by
hand. A signed-in member's hand-logged activities live in `linear_job.jobtrace_work_search_activities`
(`/api/jobs/work-search/activities`, at most 2,000 per member), addressed by the
browser-made `wsa_…` id so saves and the one-time upload of a device's log are idempotent;
`workSearchStore.ts` applies changes at once, keeps unsent ones in a per-account device outbox and
resends them. Guests keep theirs in localStorage. The old shared pre-account log is only offered to a
signed-in account, never adopted silently.


Jobs inherits Learn's selected palette, including colour-blind mode. Use `--accent` with
`--accent-contrast` on solid actions, `--accent-text` on neutral surfaces, and `--ring` for focus.
The same convention applies to status colours such as `--bad`, `--bad-contrast`, and `--bad-text`.
`web/apps/jobs/styles/jobs-design.css` uses one host accent across workspaces. The section
and portal roots derive quiet fills, lines and ink from `--jh-soft`, `--jh-line` and `--jh-ink`.
Keep the brand gradient for artwork and AI affordances. Mix colours in `oklab` to avoid hue shifts.
Home puts follow-ups first and the pipeline beside them; on phones the pipeline comes second. Both
always show, so Customize lists only the cards below them. On phones, the full search filters open
in a sheet and return focus to the trigger on close. Search list mode uses a shared frame and measured
row dividers, with corner rounding based on logical position even as rows unmount.
Company initials tiles (`Monogram` in `hubUi.tsx`) take a stable green/aqua/sky tint per name.
Cards use neutral surfaces and shared hairlines. Primary actions use the theme accent and
contrast pair. The job list opens a
side-by-side review at desktop width (1280px) and retains the full detail drawer for actions.
Users can collapse or restore the preview from its control or the P shortcut. Every
`JobsCommandRow` is a flat, compact row (title, stat pills, view switch, actions, a hairline under
it) with no illustration. Empty-state scenes (`JobsIllustration`) are
small (6.5rem, 4.5rem compact). Status colour (good/warn/bad, stage dots, fit) still means status.

Jobs dialogs share one standard: `JobsDialogHeader` (52px: small icon chip, title, one-line context,
close) over `.jobs-dialog__body` (16px) and `.jobs-dialog__foot` (hairline, actions right, primary
last), on the neutral `.jobs-dialog-backdrop` scrim (`styles/jobs-design.css`). The job dialog
(`JobDetailDrawer.tsx`) has no footer bar: Save/stage, Tailor, a ⋯ menu and Apply ride in its header.

Navigation has one source: `web/apps/jobs/shell/nav/jobsNav.ts` lists the workspaces (Home,
Pipeline, Find jobs, Apply Kit, Hiring), their pages with module flag, sign-in need, badge, children
(the Writing Kit pages) and sub-routes (Scheduler and Mock interviews under Interviews), plus the
utility pages (Settings, Get started, help). The header (`shell/studio/JobsTopBar.tsx`),
the side menu (`JobsNavDrawer.tsx`), page titles,
page hues, pin icons and the Jump palette all derive from it through `resolveJobsRoute`,
`jobsPageTitle`, `JOBS_DESTINATIONS` and the hooks in `shell/nav/useJobsNav.ts`; header and drawer
links share `shell/nav/JobsNavLink.tsx`. Add or rename pages in the navigation map.

`shell/studio/JobsWorkspaceNav.tsx` keeps Home and Hiring as direct links.
Pipeline, Find jobs and Apply share a menu component and show the current page when space allows.
`workspaceSections` orders destinations for both the menus and the drawer, including the interview
tools under Pipeline and the Writing Kit under Apply. Pipeline shows unread messages and counts
active applications inside the menu. Apply shows when the connected Job Companion is running or
waiting for input. Choosing a page never submits an application.

Left and right arrows move across the header and switch open menus. Down opens a menu at the
current page or first link. Escape returns focus to the trigger. The menus stay mounted as Learn's
rail expands. The remaining width after the tools determines when links and menus fold into the
drawer or rail. On phones and small tablets the ellipsis opens the member's tools, including
credits and notifications.

Shared Jobs workspace chrome primitives live under `web/apps/jobs/design/components/JobsCommandRow.tsx`
(page header row),
`web/apps/jobs/shell/hub/shared/JobsCondense.tsx` (`MoreMenu` / `MenuItem` overflow menus, `iconOnly` ⋯ on cards,
`FoldedStatPills` that fold stat pills past `max` into "+N"),
`web/apps/jobs/shell/layout/JobsQuickPalette.tsx` (Alt+J / ⌥J command-style navigation),
`web/apps/jobs/shell/layout/JobsShortcutsSheet.tsx` (`?` lists every Jobs shortcut by page), and
`web/apps/jobs/hooks/useJobsUiPrefs.ts` (persisting compact/comfortable density, weekly goal target,
pinned companies, hidden jobs and companies, recently viewed postings, Home card layout, snoozed
applications, watched skills, pay target, favorite answers, dismissed actions, and interview prep
checklists).

Unsaved edits: every editor that holds them (the résumé studio, its tailored draft, the employer
workspace's Roles and Settings, the apply forms) reports them with `useReportUnsavedEdits`
(`hooks/useUnsavedEdits.ts`), so the palette, header links and Back/Forward ask once before leaving
through `useUnsavedNavigationGuard`. "Open AI provider settings" in the studio goes to
`/jobs/settings#ai-keys` inside the app; only export storage still opens Learn's Profile.
The weekly goal saves to the account and puts the last goal back when the save fails; an
impersonated session sees it without steppers. Home's "closed" count is every finished
application: accepted, rejected, withdrawn or no response. List reads that can fail
(mutes, offers, company watches, interview loops, the network page) say so with Retry instead
of showing an empty list.

Recently viewed uses the posting displayed in the Find jobs drawer. Reopening a posting updates
its time, title, and company. Clearing the list also clears Viewed marks. Unseen only applies to
the current results page and stays active when every posting on that page has been viewed. The
drawer’s Previous and Next controls follow that filter.

Market Trends revalidates its pulse after ten minutes on a visible tab or tab return. It keeps the
last charts during the read and marks them stale with Retry if the refresh fails.
Salary Insights uses the same ten-minute refresh for live data; the Company directory refreshes
after five minutes. Both retain their current results during background reads and offer Retry on
failure. Fixed salary preview data does not poll.
Salary Insights and the market routes read `country` like the board does: a code or a known
spelling ("us", "united states") is the stored market name, and an unknown name is used as typed.
Salary Insights is served from per-market snapshots (country, currency, window, role) in
`linear_job.jobtrace_salary_insight_snapshots`: fresh for 15 minutes, then served marked `stale`
while one recompute runs (at most two per process), and kept as the fallback when a recompute
fails. A market with no snapshot is computed on first request; past a 12-second wait the API answers
503 with `Retry-After` and the page retries while it says the figures are being prepared. Each
snapshot holds every title group with a complete range, so the title search (`titleQuery`, matched
against the normalized title key) is answered from it without another aggregation. The
`jobs-salary-snapshots` worker keeps the default market and markets requested in the last two hours
fresh, and drops markets nobody requested for 30 days. History-based figures (90-day change,
trend) read only public, canonical postings, like the current cohort.
A company directory card stands for an employer (`linear_job.jobtrace_board_employers`, migration
444). Its new-role alert hears about roles on every board of that employer, each role once and at
most three per member per ingest batch however many of the boards they watch; hiding the card's
company from Find jobs (`excludeCompanies`) leaves out all of its boards in the list, count and
facets alike; and the "watching" count counts employers, not watches.
Market Trends shares concurrent reads of the same seven- or thirty-day window, while separate
windows compute independently and cache successful results for ten minutes.
Its skill trends count active, visible jobs like the rest of the pulse; tied top-hiring employers
use a canonical ID to keep their order stable across refreshes.
Company directory search treats its text literally and matches every linked ATS board name and
slug while showing one card per canonical employer. Equal-ranked employers use their canonical ID
to keep pages stable. The search field follows shareable URL changes, including Clear filters and
browser navigation, without replaying a pending typed query.
The directory's "this week" count uses the employer's posting date, falling back to the date Jobs
first saw the role when the posting date is absent, consistent with Market Trends.
The Interviews card reads `GET /api/jobs/applications?status=interviewing` with a small page; its
`total` is status-filtered while `counts` remains pipeline-wide. This keeps older interviewing
roles visible without loading the candidate's whole application history.
The job board groups postings from the last fourteen days ahead of older or undated
postings before applying the selected relevance, pay, location, or match order. Internal
first-seen cursor scans keep their chronological order. Changing filters clears the previous
result set, so a failed request cannot leave Apply actions on jobs outside the new filters.
Refresh and pagination failures can retain results for the same filter; server failures preserve
the transport error instead of being labeled offline.
Catalog reads retry once after PostgreSQL shared-memory exhaustion (SQLSTATE 53100 with a
shared-memory message), using a read-only transaction with parallel workers disabled and
serialized queries. The setting is transaction-local, and the connection uses the database pin
budget so concurrent retries leave room for enrichment reads.
Each free-text board filter (`q`, `company`, `location`, `department`, `seniority`, `industry`,
`companySize`, `source`) is capped at 200 characters; a longer one is refused with 400.
The board's free-text `location` filter is matched as a case-insensitive Postgres regex built by
`locationFilterPattern` (`jobs/location_filter.go`): plain text keeps substring semantics with every
non-alphanumeric rune escaped, and a bare US state name or postal code also matches the "City, ST"
form ATS boards use ("Texas" finds "Austin, TX"; "CA" no longer matches "Chicago"). The location box
offers whole states ahead of same-named towns from the place lookup.
The board's search box (`q`) is matched by `linear_job.jobtrace_search_job_ids(q, skill)` (migration
443) in the list, count, role-count and every facet query: one `UNION ALL` arm per kind of match
(words via the `search_vector` GIN index, a literal title substring via the `lower(title)` trigram
index, a company-name substring via the company's jobs, the canonical skill token via the `skills`
GIN index), with sequential scans turned off inside the function only. Never inline an OR over job
and company columns there again: it scans and detoasts every posting's `search_vector` once per
query (`TestBoardQueriesSearchThroughIndexes`). A "strong fit" everywhere in Jobs (Home's count,
the Insights tile) is `STRONG_FIT_SCORE` in `jobs/data/fitThresholds.ts`: the backend's "Strong fit"
verdict floor (65), so any role a card calls a Strong fit or better is counted.
Find jobs reads only the newest tracker page; when the account holds more, the visible postings
missing from it are looked up through `GET /api/jobs/applications?jobIds=a,b,…` (up to 100 ids, same
envelope; one caller-scoped query on `job_id = any(...)`), so an older saved or applied role never
shows as untracked.
Home refreshes its clock every minute while visible and again on tab return, so a passed interview
and its preparation action leave the current view without requiring a separate data refresh.
While visible, Home also revalidates its data at most every five minutes and on tab return after
that interval. It reads again within half a second of any application change in Jobs or reported by
Job Companion, so a job added from another tab shows up at once. Existing cards remain visible during the read; if a refresh fails, Home marks the
earlier data and offers Retry.
The tracker advances through the server's raw page offsets even when a changed role appears in two
pages, and asks for a refresh if the final page leaves a gap. Add-by-job and add-by-URL responses
carry whether the application was created, so updating an older tracked role cannot inflate totals;
an existing role's stage counts are refreshed through a one-row aggregate read.
Review Queue revalidates pipeline totals after five minutes on a
visible tab or when the tab returns; existing totals remain visible during a failed refresh.
The candidate inbox pages employer conversations and application updates independently of apply-mail
threads. `GET /api/jobs/inbox?source=updates&q=…&limit=…&offset=…` filters and pages updates on
the server; `unreadUpdates` counts all unread updates while excluding the mail-thread notifications
already represented by apply-mail threads. The inbox and navigation badge add that count to the
mail and employer-conversation unread counts, including items older than the first page.
The shared Pipeline badges reset at the verified account boundary and discard older counts after
a newer refresh, so late responses cannot repaint another account's navigation.
An application update loses its unread badge only after the server acknowledges the read; a failed
write stays unread and offers a retry in the reading pane.

Every application response (list, changed rows, detail, create and patch) carries what the
capture read off the posting, `companyWebsite`, `applyUrl` and `postedAt`, plus `fit`: the main
résumé scored against the saved description (`jobs/application_fit.go`, the scorer behind the
Companion's `POST /job-fit`, so both show one number). `fit` is computed on read, never stored,
and is absent when there is no description or the résumé is empty. The pipeline table sorts on it,
cards and Home show it, and the role's detail lists matched and missing skills beside **AI Apply**
and **Apply manually** (the employer form when known, else the listing; the role becomes Applied
only when the user confirms). A manual add may send `description`, which is scored the same way.

`/jobs/search` (Find jobs) opens one search on LinkedIn, Indeed and other boards
(`hub/job-search/JobBoardLauncher.tsx`); nothing is fetched from them. `/jobs/search?job=<id>`
opens that posting, or the pipeline record when the Companion captured it privately.

Job Companion saves and explicit **Update job details** use the same capture endpoint.
`refreshOnly` requires an existing account-owned application and preserves its stage,
applied date, notes, and résumé; a captured employer apply URL resolves to the original
application without replacing its original canonical identity. Nested detection facts
survive sparse recaptures; conflicting descriptions stay in bounded private observations.
The optional tracked-page refresh is off by default, resets when the connection changes,
and runs only on supported employer ATS pages inspected by Companion, at most once per
posting per ten minutes in a worker lifetime. It never creates applications from browsing.
`JOBTRACE_EXTENSION_ENRICHMENT_COMPANY_IDS` is a comma-separated allowlist of exact board UUIDs
approved for independent shared-catalog refresh after source-rights review; it defaults to
empty. Captures never directly update shared job fields. Approved, poll-enabled boards have
their HTTP validators invalidated for the normal ingest worker, subject to its provider
controls, pacing, and source checks. This setting is not a legal determination or permission
to bypass source restrictions.

The Job Companion extension's privacy and support pages (`/jobs/legal/browser-extension-privacy`,
`/jobs/support/browser-extension`) are public and load without the Jobs bundle.
Its Pipeline tab filters applications on the server across full history, including matches in
titles, companies, notes, locations, and URLs beyond the newest page.

**AI Apply** submits applications on employer sites for the candidate. The candidate picks jobs
(the job drawer's **AI Apply**, saved tracker jobs on `/jobs/apply/ai`, Pipeline **Add by URL → Import & AI Apply**,
or the Job Companion extension's 1-click **Import & AI Apply** via `POST /api/extension/v1/ai-apply/import-and-queue`);
nothing picks jobs for them, and the UI says so. The stored `mode`, `auto_threshold`, `review_queue_cap` and
`autopilotEnabled` settings stay in the API for older clients: the mode only labels a run whose request names no
origin and picks the limits the pacing card shows, `autopilotEnabled` is always saved as false, and the web app has no
control for any of them. Across multiple résumé versions and Search Roles, `POST /api/jobs/resumes/recommend`
and `POST /api/extension/v1/resumes/recommend` rank every résumé version against a posting (with Search Role title
affinity) so in-app and external imports attach the best-fit résumé version automatically while allowing 1-click
override; `GET /api/jobs/applications/resume-stats` tracks conversion rates per résumé version. Every application goes
out from the candidate's apply-inbox address (`<local>@careers.linearbits.com`, the same alias email apply and the Jobs
inbox use); when a site needs an account, AI Apply uses the candidate's configured shared portal username and
envelope-encrypted shared password (`PUT /api/jobs/ai-apply/credentials`, `GET /api/jobs/ai-apply/credentials/password` —
falling back to a strong per-site password if a portal rejects the shared password policy, or
auto-generating a unique per-site password when no shared password is set), honours pre-saved per-site portal overrides
(`POST /api/jobs/ai-apply/accounts`), and stores each account in `jobtrace_site_accounts` (passwords envelope-encrypted
with `SECRETS_ENCRYPTION_KEY`, revealed only on request, and re-encrypted by `rekey-secrets` on key rotation). Setup
clears a revealed password when hidden and does not retain copy-only reveals. Each tracked application exposes its
employer portal card (`GET /api/jobs/applications/{id}/portal`) inside Application Detail and Inbox, and candidates can
close out a completed job search via `POST /api/jobs/applications/{id}/accept-offer` (`accepted` status, pausing AI
Apply, canceling queued runs, and optionally withdrawing remaining open roles).
Jobs that take applications by email are sent
server-side through email apply; their submitted run records the credit already charged by the
durable email operation before the Queue response is returned. Email applications attach the résumé
and include contact details and a linked cover letter; saved screening answers stay out of outgoing
email and serve specific employer form questions instead. An unfinished linked letter blocks sending.
The selected résumé retains its own contact details, while employer form fields and the email
sender use the apply alias. Personal-inbox copies follow the user's forwarding rules.
Previously prepared emails containing bulk saved answers or unfinished fields are held for review
before delivery. Immediately before sending, the worker verifies the current delivery lease,
the application's email submission state, and the posting's availability. Withdrawn or progressed
applications, applications submitted another way, and closed or hidden postings are held for review;
an already accepted email
can still finish recording its delivery without being sent again.
AI Apply Activity pages through the profile's email reviews without body text or attachments; the owner
records what they checked and confirms sent or not sent. A not-sent resolution refunds its credit
once and restores Saved only while the application still represents the pending email submission;
withdrawn, interviewing, offer and other independently changed stages stay intact. Both outcomes
return the actual current pipeline stage. Signed-in owners can resolve held emails even if auto-apply
access has lapsed.
Browser preflight requires an active apply inbox. A failed inbox health check keeps work queued
without claiming a lease or consuming a runner attempt; it can resume after delivery is restored.
Every other run is queued in
`jobtrace_ai_apply_runs` and worked
by the Job Companion extension's opt-in AI Apply runner in the candidate's own Chrome
(`/api/extension/v1/ai-apply/*`, see `../linear-browser-extension/extensions/job-companion/API.md`): it claims a run under a
10-minute lease, fills and submits the form via high-precision multi-ATS DOM adapters (Workday multi-step,
Greenhouse, Lever, Ashby, BambooHR, SmartRecruiters), auto-resolves email verification codes from the apply
inbox via dual 2FA resolution (OTP autofill or background headless magic link confirmation preserving form
state), and streams telemetry to the AI Apply Live Cockpit. Enterprise capabilities include pre-flight sanity
checks (`POST /api/jobs/ai-apply/preflight`), zero-credit dry-run simulation (`POST /api/jobs/ai-apply/simulate`),
conversion funnel & ATS velocity analytics (`GET /api/jobs/ai-apply/analytics?window=7d|30d|all`),
bulk queue triage (`POST /api/jobs/ai-apply/runs/batch` for `cancel`, `retry`, `prioritize`),
inline launch readiness (`GET /api/jobs/ai-apply/readiness` and `overview.readiness`), real-time SSE run
updates over `/api/jobs/events`, and
persisted submission proof receipts (`GET /api/jobs/ai-apply/runs/{id}/proof`): a SHA-256 digest of the run's
record that shows it has not changed since capture, not a signature anyone else could not recompute.
Preflight checks resolve actual résumé attachments for every selected application; a photo, profile
metadata, or parsed résumé without a downloadable document cannot pass the attachment check. Browser
pairing does not establish live runner readiness, and passing profile checks does not prove
that an employer's required questions are complete.
An interactive Quick-Solve drawer handles human-in-the-loop roadblocks. It never solves a CAPTCHA, ticks a required privacy box only when the
candidate allowed it, and never guesses attestations; those runs wait as **Needs you**.
The runner binds form actions to the exact HTTPS page it inspected; a changed page or unrecognized
origin pauses for the candidate before profile data, documents, or answers are entered. One
application credit is spent per submitted run (`ai_apply` in the credit ledger); an unfillable or closed run
automatically refunds its credit, and a run the candidate finishes by hand is free. A run that submits
after the balance reached zero (a support deduction or an email apply spent the credit it held) writes a
zero-delta `credit_debt` row, and the next monthly grant takes what is owed (`credit_debt_settled`).
Preflight, the AI Apply overview and the MCP `get_credits` tool all show the credits endpoint's
spendable balance (balance less what open runs hold). A requested résumé is applied to an application
only once its run is queued. Code: `backend/jobs/ai_apply*.go`,
`web/apps/jobs/shell/apply/ai-apply/`. The opt-in self-hosted worker (`../linear-browser-extension/services/ai-apply-worker/`)
runs the same runner in a private Chromium profile against the same runner API.

AI Apply is paced so employers never see a burst from the shared apply domain
(`ai_apply_pacing*.go`). Each runner claim (`ClaimPacedAIApplyRun`) checks, per run
origin, the candidate's starts in the last day and hour, starts at that employer today, and the
gap since their last start (`jobtrace_ai_apply_limits`, defaults manual 50/day · 12/h · 5 per
employer · 30 s, hybrid 35 · 8 · 3 · 60 s, auto 25 · 6 · 2 · 90 s), plus the candidate's own lower
`daily_limit`; then, across every customer, open runs per employer site and per ATS and a
minimum gap between starts at one site (`jobtrace_ai_apply_site_policy`, reserved atomically in
`jobtrace_ai_apply_site_pacing`). A run that cannot start records `hold_reason`/`hold_until`
(shown on the queue card) and the claim answers `{run: null, hold}` with `Retry-After`, which the
extension sleeps on (capped at 15 min). Site pacing rows are locked only for the site a claim
actually starts (`FOR UPDATE SKIP LOCKED`), so claims at different employers never wait on each
other. A CAPTCHA, `rate-limited` or `blocked` finish rests the site for everyone (60 min, doubling
per strike within a day, capped by `max_cooldown_mins`); a clean submit takes a strike off. The
runner reports `rate-limited`/`blocked` when a page with no form says so; those runs go back to
the queue until the rest ends (three visits, then failed), while a CAPTCHA waits for the
candidate. Starts are recorded in `jobtrace_ai_apply_starts` (retries count; a run the server
closes before the runner opens the page gives its start back; rows older than three days are
pruned by the email worker). The queue stops accepting jobs at the mode's `queue_max`.
Email applications use the same limits, keyed by employer address (`email:<address>`) with no
open-run caps (`ai_apply_email_pacing.go`): a send that may not go now
becomes a queued `email` run (credit reserved like a browser run) that the `jobs-email-apply`
worker sends once due, after checking the application is still saved; the direct
Apply-by-email button answers 429 with the hold. A deferred run whose delivery is retrying or
needs review waits as **Needs you** (`email-pending`/`email-review`) and is closed when the
delivery completes or is resolved as not sent. Admins edit the limits and lift
rests under Jobs admin → AI (`GET|PUT /api/jobs/admin/ai-apply/pacing`,
`POST …/pacing/clear-cooldown`); the Automation card shows today's usage and the personal limit.

AI Apply requires the `auto_apply` entitlement (Pro). Queuing, claiming, progress events and answers answer
`402` without it and `503` when the plan cannot be read; a failed read never pauses the runner, cancels a
queued email run, or shows a locked control (`hooks/useAiApplyPlan.ts` tells locked from checking and unknown).
After a downgrade a claimed run still reports its result and proof, and the member can still cancel runs,
resolve email reviews, and mark an `uncertain-submit` run as applied.

With **Review before Submit** on (the default), nothing AI wrote goes out unapproved
(`ai_apply_review.go`, `ai_apply_cover_letter.go`). Browser runs stop at Submit and email runs stop
before sending, as **Needs you** (`review-before-submit`), with the drafted answers and the AI-written
cover letter to edit and approve; the approved text is what goes out. Until then the claim packet leaves
`coverLetter` empty and sets `policy.coverLetterHeld`. A letter the member wrote or edited is theirs
and is not held. The member's own **Apply by email** button sends the letter they see in the kit.

AI Apply learns from the candidate (`ai_apply_learning*.go`). Every answer the runner is given
(`/answers`) is recorded per run (`jobtrace_ai_apply_run_answers`); the Run inspector's "What AI
Apply sent" shows them with the attached résumé and cover letter, and Mark all correct or a
correction saves reusable answers to the answer library. Questions it could not answer are counted
in `jobtrace_answer_requests` and shown above the answer library until answered or dismissed.
Exact saved answers are excluded before the pending-question limit. Long prompts use stable,
distinct keys. The favorites filter applies before pagination, and coverage and default counts
describe the entire library across searches.
A failed question refresh retains the last loaded questions and shows Retry. The screening sample
catalog includes technical work examples and practical application questions; explicit answer
choices appear for matching questions without preselecting personal facts. Users can always write
their own answer. Extension answer saves and suggestions preserve questions up to the API's
2,000-character limit, so long screening prompts can match saved answers. Samples retain unfinished-field markers until personalized, so they cannot be
saved as finished answers. Tentative and no-response tracker stages reuse the saved and applied
writing suggestions respectively. A decline teaches `jobtrace_rejection_patterns`
(via one `jobtrace_rejection_hits` row per declined
job): the job's title family and up to three missing skills, unless the reason is salary, location,
company or seniority, or the title matches one the candidate targets. Learned patterns lower the
fit score in the deck and the matching pass (title 5 per decline up to 15, skill 3 up to 9, at most
25 in all; the board's stored match score is unchanged); a title the candidate adds by hand filters
jobs out. With `auto_tailor` on, queuing an application attaches a rule-based tailored résumé
variant (reorders the résumé's own content, no AI) and drafts a cover letter in the background
when an AI connection is allowed; a letter is attached only if the application has none.

**Mock interviews** (`/jobs/pipeline/interviews/mock`, a view of the Interviews hub;
`jobs/mock_interviews*.go`) practise one role: a tracked application, a board job,
or a pasted title and description, with a résumé. `POST /api/jobs/mock-interviews` writes up to 10
questions with the résumé package's `QuestionService` through the candidate's allowed AI route
(`resolveAllowedAI`); without one, `NewTemplateQuestionService` builds them from the résumé and role
and adds one question naming the posting's skills, never falling back to the platform key. Each
`POST …/{id}/turns/{n}/answer` scores the answer (AI rubric or STAR heuristics) and stores the
feedback; once every question is answered the session's score is the mean and its summary lifts
strengths from the best answers and gaps from the weakest. Answers can be typed or dictated with
the browser's speech recognition (gated by the `microphone` permissions policy). A profile can start
20 sessions a day. Roles in the interview stage link straight to a session for that application.

**Apply inbox actions** (`jobs/mail_actions*.go`). Inbound mail gets one of 11
labels (`jobs.MailLabels`): deterministic rules in `mailinbound` first (rejection, offer,
assessment invite, incomplete application, interview, EEO form, application confirmation,
auto-reply, newsletter, recruiter), then the AI classifier; interview, offer, assessment and
incomplete-application mail is flagged Important in the list. `GET /api/jobs/mail/threads` takes
`folder=archived`, `label` and `unread`, and returns each thread's label (`labelSource` `user` when
the candidate tagged it, else `auto`, the newest inbound label) and a preview. `POST …/threads/{id}/label`
tags a thread with one of the 11 labels or, with `""`, clears the tag
(`jobtrace_email_threads.user_label`); the tag wins in the list, its label filter and the CSV export.
Threads can be archived, deleted (soft, `deleted_at`; Undo restores) and linked to an application
(`POST …/threads/{id}/archive|delete|restore|link`); new inbound mail revives an archived or deleted
thread. Replies carry `In-Reply-To`/`References` from the thread's inbound Message-IDs so they thread
in the employer's mail client, and go to the newest inbound Reply-To, else its sender, else the
thread's counterpart: one valid address, never the apply domain, a person preferred over a no-reply
mailbox. Replies and new mail are sent as "Full Name" <alias> in a plain letter, not the branded
shell. Every send from the apply address (reply, new mail, forward) takes one of the 60 daily sends
from the usage ledger (`outbound_mail`) under the per-profile lock before it goes out,
and gives it back if the provider refuses it. New mail on an application reuses that application's
thread only with the same counterpart. The webhook stores one copy per apply alias the mail was sent
to; past 60 inbound messages an hour a profile's mail is stored but not classified or announced; a
Receiving API body over 16 MiB is kept as a stub from the webhook's own headers. The personal copy
is queued only by the insert trigger, to the verified account email and held two minutes (migration
415); after labeling the webhook releases it (category forwarded) or deletes it, so no editable
field picks the recipient. `RESEND_API_BASE_URL` points send and the received-mail fetch at another
Resend-compatible origin (plain http only on loopback, a local fake for end-to-end runs); empty means
the public API. The production and development Resend keys need Full access: the received-mail
fetch is refused for a sending-only key. `POST /api/jobs/mail/messages/{id}/forward` sends one message on from the apply address, only ever
to the account email, with the same checks as compose and reply (healthy apply inbox, outbound
mail allowed; the button is held otherwise). Search (`q`) honours the folder, and `GET /api/jobs/mail/export` downloads
every visible message as CSV (`mail_export.go`; cells a spreadsheet would run as a formula are
escaped).
`GET|PUT /api/jobs/mail/forwarding` (`jobtrace_mail_forward_settings`) chooses which labels are
copied to the account email: everything by default, or only ticked categories. The Jobs header
carries a notification bell: the inbox unread count, and on open the latest updates grouped by kind
with Mark all read. Notification streams are shared per scope, close on page navigation, and
resume from their latest cursor when browser history restores the page, avoiding abandoned
connections consuming the per-session stream allowance. The Interviews page adds a month calendar
of interviews with a confirmed time.

**Apply preferences and applicant profile** (`jobs/profile_fields.go`,
`profile_extras_repository.go`, `profile_answers.go`, `applicant_photo.go`). Apply preferences add
experience levels and job types (the catalog's seniority and employment-type values), industries,
up to 10 places each with the work modes wanted there (`location_prefs`, names mirrored into
`locations`), a radius from places picked in the US place search, and a minimum salary with its
currency. The applicant profile adds employment status, start availability, date of birth, a
structured address, countries the candidate can work in without sponsorship, security clearance,
driver's licence, current salary, bonus and equity, GPA with its scale, and more voluntary
self-identification (race or ethnicity, nationality, sexual orientation, transgender). The new
columns are read and written in plain SQL inside the same transaction as the generated upserts, and
a PUT that omits a new key keeps the stored value, so older clients cannot blank them.
`answerFromProfile` answers these from exact field labels only, ahead of the attestation guard but
never for a signature or certification; a work-authorization question naming a country answers from
the authorized-countries list and is left for the candidate when that country is not on it. Work-mode
labels are excluded from residence-city autofill. Profile links retain their full validated
length, and numerical pay fields round to the nearest whole currency unit. Résumé import fills
missing fields and keeps any unsaved edits entered while it was running. One
photo (JPEG, PNG or WebP, 2 MB) lives in `jobtrace_applicant_photos`
(`GET|PUT|DELETE /api/jobs/applicant-profile/photo`, type sniffed from the bytes); the AI Apply
packet flags it and the runner uploads it to a form's photo field from
`GET /api/extension/v1/ai-apply/runs/{id}/photo`. The extension's page script fills race or
ethnicity, sexual orientation and transgender answers only by strict option match, and `fill.js`
fills address line 2, city, state, postal code and country.

**Documents from a pasted job description** (`jobs/kits.go`,
`resume/share.go`, `internal/jobai/letters.go`). `POST /api/jobs/kits` takes a résumé
and a pasted posting (80 to 20,000 characters, with an optional title, company, link, tone and
notes for the writer). Title and company come from the request, then the AI (`ExtractJobHeader`)
when the candidate's AI route is allowed, then a heuristic over the first lines ("Title at
Company", labelled lines, "Join Acme"); without both the request is refused. The kit is a saved
application with `capture_payload.source = 'kit'` (listed by `GET /api/jobs/kits`, opened by
`GET /api/jobs/kits/{id}`) carrying a rule-based tailored résumé variant, a cover letter
(`GenerateCoverLetterWithNotes`, or the template letter, which spells skills as the résumé does,
aliases included, and signs with the applicant-profile, résumé or account name, like the
follow-up) and a follow-up email kept in `follow_up_draft`. A profile can build 30 kits and draft
60 follow-ups a day. `POST /api/jobs/applications/{id}/follow-up-draft` drafts a follow-up for any
application from its status, applied date and latest linked mail (`DraftFollowUpEmail`, or a
template), keeps it as the latest draft, and the inbox offers it as "Draft follow-up" on threads
linked to an application. `POST /api/jobs/cover-letters/generate` also takes a pasted
`jobDescription` in place of `jobId`. Writing Kit gains an Application kits view
(`/jobs/apply/kits`) and Applications a "New kit" action.

A résumé can be shared by link: `GET|PUT /api/resumes/{id}/share` turns a private link on or
off (the first switch-on mints `share_slug`, which then stays, so a sent link keeps working;
`rotate: true` mints a new one and resets the view count, retiring the old link), and
`GET /api/public/resumes/{slug}` serves it without sign-in (`noindex`), counting at most one view
per address per half hour (`?preview=1` is not counted). The read-only page is `/jobs/r/{slug}`,
outside the Jobs chrome. `POST /api/resumes/{id}/translate` (AI résumé access) saves an AI
translation into one of 14 languages as an `ai` variant; names, employers, dates and links keep
their spelling.

**Role searches** (`jobs/search_roles.go`, `web/apps/jobs/shell/roles/`). A candidate
can run up to five searches (`GET|POST /api/jobs/roles`, `PATCH|DELETE /api/jobs/roles/{id}`;
more than the main one needs Auto Apply). Each `jobtrace_search_roles` row keeps its own targeting
(titles, places, levels, job types, industries, pay, match floor) and résumé; the daily cap,
sources, excluded companies and autopilot stay shared on the apply-preferences row, which is also
the main search. A new role copies the parts the candidate ticks from another. The sidebar
switcher sets the active role (`jobs.activeRole` in local storage); apply preferences and the
review deck then take `?roleId=`, and a decision files the application under that role
(`jobtrace_applications.role_id`). The matching pass runs every unpaused role in turn under the one
daily cap and sends one notification. The roles dialog has one host on the Jobs layout, so it opens
from the mobile drawer too.

**Daily limits** (`jobs/usage_limits.go`). Kits (30), mock interviews (20), mock
answers (200) and follow-up drafts (60) are counted per profile per day in
`jobtrace_usage_events`; a transaction-scoped advisory lock per profile and kind keeps parallel
requests from passing the limit together, and the limit answers 429. Usage rows older than a week,
OAuth codes and tokens a week past expiry (a revoked but unexpired token stays, so a replayed refresh
is still caught), and OAuth clients nobody connected are deleted by the hourly pipeline lifecycle pass
(`jobs/retention_repository.go`).

**Connected assistants** (`jobs/oauth_server.go`, `jobs/mcp_server.go`). Jobs hosts the OAuth
connection for [LinearBits MCP](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#linearbits-mcp)
at `POST /api/mcp`. The host contributes Learn, workspace and ERP tools through
`jobcontract.MCPConnector`. The shared transport accepts one JSON-RPC message per POST
and returns 202 for accepted notifications. Assistants discover OAuth at
`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, dynamic
registration at `POST /api/oauth/register` (public clients; redirects must be https, loopback http
or a private-use scheme; 20 per address an hour), consent on the Learn page `/jobs/connect`
(`POST /api/jobs/oauth/authorize`, signed in, never while impersonating, exact redirect match,
PKCE S256 required), and `POST /api/oauth/token` for codes (single use, 10 minutes) and refresh
tokens (30 days, rotated on use, with replay revoking the app's tokens). Access tokens
(`lbj_`, one hour) and every code and refresh token are stored as SHA-256 hashes. An explicit
OAuth resource must match the advertised endpoint. A missing or dead token answers 401
with `WWW-Authenticate: Bearer resource_metadata=…`. MCP allows server clients without
Origin and requires a single trusted browser Origin when present. Public OAuth register,
token and revoke routes remain reachable from server clients.

Consent can narrow the requested grant. An omitted scope defaults to `jobs:read`. This
covers job search and details, matches, applications including notes, prioritized follow-ups,
preferences, credits, setup and unread mail summaries. `search_jobs` and `list_applications`
accept the previous page's `nextOffset` as `offset`. The tracker supplies the same snooze and
cooldown rules for `get_pipeline_summary` as it uses in Jobs. `jobs:write` adds saving a job,
approving or declining a match (approving queues AI Apply and spends a credit) and pausing
or resuming matching. The user opts into changes separately. Host permissions are independent
and read-only. Existing tokens retain their scopes. The consent page and
`GET /api/jobs/connected-apps` show permissions. `DELETE /api/jobs/connected-apps/{id}`
disconnects an assistant across all products.

**Telegram** (`jobs/telegram.go`). With `TELEGRAM_BOT_TOKEN` set (plus
`TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_API_BASE` for tests), a candidate
gets an eight-character code (`POST /api/jobs/telegram/link-code`, 15 minutes, stored hashed) and
sends it to the bot as `/start CODE`. `POST /api/telegram/webhook` accepts only requests carrying the
secret header, answers private chats only, and handles `/start`, `/summary`, `/stop` and the
Approve/Decline buttons (`a:` / `d:` plus the application id, checked against the linked
candidate). `StartTelegramWorker` sends the daily summary (unread apply mail, matches waiting from
the last 14 days with buttons for three, the next interview) once a day at the hour the candidate
picks in UTC. `GET|PATCH|DELETE /api/jobs/telegram` read, change and unlink.

**Settings and guided setup** (`web/apps/jobs/shell/settings/`, `web/apps/jobs/shell/onboarding/`).
`/jobs/settings/*` uses a dedicated settings workspace shell (`JobsSettingsWorkspace.tsx`) modeled on
`linear-erp`'s `SettingsWorkspace`: a grouped left navigation rail (`Workspace`, `Settings`, `By feature`,
`Personal & data` with a responsive mobile select and inline search box), a `General settings` hub
(`pages/SettingsHubPage.tsx`) with summary KPI tiles, live current-value card summaries, a `Current values`
switch, a `Cards | List` layout toggle, and inline keyboard-driven search (`SettingsFinder.tsx`), an
`All settings` directory (`pages/SettingsIndexPage.tsx`, `/jobs/settings/all`) backed by a central catalog
(`settingsIndex.ts`, `settingsSearch.ts`) supporting `?q=`, `?area=`, and `?find=<label>` jump-and-focus
(`useSettingFocus.ts`), and a `Feature configuration` map (`pages/FeatureConfigurationPage.tsx`,
`/jobs/settings/features/:featureId`) grouping each workspace's settings and setup records. Dedicated
sub-pages cover `getting-started`, `search` (inline Job board defaults & posting signals via host seam
`@/shell/jobsSettingsSeam`, weekly target, role searches, and starred/watched/hidden lists), `matching`
(role-scoped `ApplyPreferencesPanel`), `pipeline` (auto-close lifecycle rules with sticky `SettingsSaveBar`
+ `⌘S`, Apply inbox address/health, inline email signature, undo-send window, and forwarding), `ai-apply`
(shared components synced with `/jobs/apply/ai?view=setup`), `notifications` (job-search alerts via host
seam plus Telegram), `connections` (BYOK AI providers, full `ExtensionPanel` for Job Companion, and MCP
assistants), `preferences` (workspace density, default pipeline view, Jobs Home cards, and Studio dock),
and `data` (local browser storage clear, CSV/JSON exports, plan & credits, and private workspace).
Multi-field forms share a workspace-wide in-app `ConfirmDialog` unsaved-draft guard (`settingsContext.tsx`).
Signed-out visitors enter the workspace to manage local device settings (board defaults, display
preferences, and device storage) while account-only sub-pages show an inline sign-in prompt. Legacy
`/jobs/settings#<section>` links automatically redirect to their canonical sub-route preserving query
parameters (`settingsPaths.ts`). The top bar's settings button and notification bell lead to Jobs
settings, and `/jobs/get-started` stays available standalone alongside `/jobs/settings/getting-started`,
walking steps from `GET /api/jobs/setup-status` (shared with the MCP `get_setup_status` tool): a résumé,
target titles and places, form basics, matching switched on with an AI Apply mode, Job Companion, and a
first kit. Home shows a dismissible "Finish setting up" row until setup is done.
The Apply Inbox CSV streams every non-deleted message and preserves the stored body. It exports
the original HTML when no plain-text body is available. Telegram includes matching saved board
applications independently of manual saves, and retries temporary provider failures during the
selected delivery hour.
Targeting counts saved titles on any search role. Guided setup preserves additional places and
coordinates when changing a title, and can save Hybrid as the work mode without a city. The
Launchpad uses each selected title and its saved targeting filters for the live count. Its annual
pay median uses only the matching postings with pay in the displayed currency. A zero USD salary
floor clears the previous amount.
Home shows tentative applications as active and lets independent loads settle separately. The
weekly report counts actual application sends, recorded stage changes, completed AI Apply runs,
and dated solves. Automated acknowledgements are excluded from the reply count.
Find jobs keeps the radius in shared links and restores a device location even when it could not
resolve a place name. Nearby searches exclude remote postings when requested and sort eligible
results by distance before age. An explicit remote toggle can use a city whose country resolves
unambiguously from the catalog.
Tracker CSV import flags invalid applied dates during preview. Late tracker pages preserve recent
stage changes, and a late résumé variant list keeps variants saved during that request.

**Original résumé files** (`resume/original_file.go`,
`resume/source_storage.go`, `resume/source_compaction.go`). Uploads initially keep
`linear_job.resumes.file_bytes` and a private object at
`private/resumes/{owner}/{résumé}/{sha256}{ext}`, indexed by `public.user_files`.
Owner downloads, parsing retries, variant attachments and employer submissions resolve
private sources through the same owner-scoped repository. Reads verify size and SHA-256
before returning any object bytes, falling back to legacy database bytes when available.
An unavailable object without a database copy returns an error, never an empty attachment.
Downloads remain `private, no-store`; public résumé visibility does not expose the source.

`RESUME_OBJECT_STORAGE_PRIMARY=true` enables verified release of database copies only
for durable S3 storage; local disk never qualifies. Uploads verify after indexing; a bounded
housekeeping pass checks at most 25 linked originals per minute with a two-minute deadline,
advancing past failures so one broken object cannot starve other files. A conditional update
requires the same owner, object id, key, size and SHA-256 of the actual database bytes.
`original_file_verified_at` records successful release and `file_size_bytes` retains the
original size. Failed verification preserves the database copy. The flag defaults off;
see [DEPLOYMENT.md](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md) before activation or rollback.

Deleting a résumé keeps its object throughout the recovery window. Purging removes the
object and then its unlinked metadata; failures retain the metadata for a later attempt.
Object cleanup has its own two-minute budget after database cleanup, pages through
100-row batches, and uses at most four concurrent five-second deletion attempts.
A failed object does not stop later pages. Each deletion locks its metadata and rechecks
references before touching storage; another replica skips the lock, and new foreign-key
links cannot appear during deletion.
Self-serve closure and admin erasure purge stored objects before deleting résumé and
file-index rows. Employer submissions keep their own immutable application snapshots.

**Upload churn budgets** (`resume/upload_budget.go`). Each signed-in account
may start 50 preview/upload/reprocessing attempts totaling
256 MiB per UTC day. The shared PostgreSQL counter reserves before extraction and does
not refund failed attempts; deleting a résumé cannot reset it. Accounting failures stop
new processing with 503, and exhausted daily budgets return 429 with `Retry-After`.
The existing per-address/session API and guest-signup limits remain in force.
At most four preview/upload/reprocessing intakes run per API replica; excess requests
receive `extraction_busy` with a retry delay before multipart bodies are read into memory.
This is separate from the existing two-worker background-processing limit.
A database trigger serializes source writes with the existing owner quota lock and caps
all retained originals, including trash, at 512 MiB and 64 documents. The four-live-résumé
limit remains separate. Existing files, editing and restoration stay available; new sources
exceeding retained limits receive a specific 409 response. Compaction retains logical file
sizes, so switching to object storage does not erase storage accounting. Upload counters
contain no document content and are erased on account closure.

**Deleting a résumé can be undone** (`resume/trash.go`). `DELETE
/api/resumes/{id}` sets `resumes.deleted_at`; every read treats the row as gone (library, Home,
matching, kits, share links, AI Apply, the extension, employer applications), while its file,
edits, tailored versions and history stay. Only live résumés count toward the four-résumé limit
(the quota trigger counts `deleted_at is null` and also guards a restore). `GET
/api/resumes/deleted` lists the owner's deleted résumés for 30 days and `POST
/api/resumes/{id}/restore` brings one back, or answers 409 `resume_limit_reached` when four live
résumés fill the library. The résumé housekeeping worker (`jobs-resume-recovery`) purges rows
past the window every hour (their chunks, variants, snapshots, AI cache and scores cascade; links
from applications and searches clear) and then the stored originals no résumé links. The studio
offers Undo on the deletion notice and a Recently deleted list under the slots.

**Saves cannot overwrite newer edits.** The studio sends the `mappingVersion` it last read as
`expectedVersion` on `PUT /api/resumes/{id}`; when another tab or device has saved since, the
server answers 409 `resume_version_conflict` and writes nothing. The editor then stops autosave
and offers **Reload** (the server's copy) or **Keep mine** (save again without the version).

**File imports require an active AI key** (`resume/api_upload.go`). The library, pasted text
and update dialog check `GET /api/resumes/ai-route` before accepting input. `POST /api/resumes`
and `POST /api/resumes/preview` independently resolve the signed-in owner's personal provider
or an eligible staff platform provider before reading the multipart body or reserving budget.
A missing key returns 403 (`resume_ai_key_required`). The document reader extracts text and
the selected LLM identifies sections. Extraction errors, provider failures and empty readings
leave the library unchanged. The reader rejects a date range in place of an employer or
job title, including year-month ranges such as 2026-06 to Present. A successful import saves
the original and the AI mapping together. A preview returns the sections for review without
saving. `POST /api/resumes/drafts` saves structured manual drafts, starters and copies without
uploading a file or using AI.
Guests can edit local drafts. Older guest source files stay on-device until a key is available.

**Reprocessing a saved résumé** (`resume/processing.go`, `proposal.go`, `grounding.go`).
A retry checks the key again before spending an attempt. An initial AI reading can populate
a legacy unedited draft. For subsequent readings the server offers a proposal for review.
It stores the proposal as
`resumes.parse_proposal` (`{mapping, parseMode, diagnostics, reviewReason, basedOnVersion,
createdAt}`, owner-only; list rows carry `hasParseProposal`); the mapping, its version and its
chunks stay as they were. A reading that says the same thing on the page (tags, weights,
template and look ignored) leaves no proposal. A save while the file is read keeps
`parse_status = 'processing'` and the reading still lands (the proposal write has no version
guard); a failed run that lost the version race only settles the status. Every proposal runs an
exact-text check (`groundMapping`): any parsed value not found in the extracted text as whole
words ("Java" is not found in "JavaScript") is listed in `diagnostics.ungrounded` as
`{path, text}`, with dot paths into the mapping (`experience.2.bullets.3`); case, whitespace,
wrapped lines, NFKC forms, typographic quotes/dashes, ligatures and list glyphs are ignored, and a
multi-word value also matches letter-spaced text. `POST /api/resumes/{id}/parse-proposal/accept`
(`{mapping, expectedVersion, proposalCreatedAt}`, 409 when stale or when a different reading is
waiting) applies the reviewed mapping with the résumé's current template and look (the reading's
section titles only fill unnamed sections), re-runs the check, rebuilds the chunks and saves the
previous mapping as a history snapshot in the same transaction;
`…/parse-proposal/dismiss` (`{proposalCreatedAt}`) drops it. `POST /api/resumes/{id}/process`
runs this background processing. If no reader works, a freshly
re-extracted basic draft is offered as a `basic` proposal instead. In Résumé Studio (`shell/resumes/source/OriginalFileView.tsx`,
`shell/resumes/proposal/`) an owner's uploaded résumé opens on **Your file** — the PDF from `/source`
drawn page by page with pdf.js (`source/PdfPages.tsx`; `pdfjs-dist` and its worker load on first
use through `source/pdfjsLoader.ts`, outside every route chunk and the precache; a file pdf.js
cannot open falls back to the browser's viewer, or an Open/Download card where
`navigator.pdfViewerEnabled` is false), a Word file drawn from `/source/layout` — with
**Editable version** beside it (choice
kept per résumé in `jobs.resume.view.v1.<id>`); Export offers "Original file (as uploaded)". A
waiting proposal shows a banner and a review dialog comparing it with the current version section
by section, flagged lines marked "Not in your file" with per-line Remove; the library card shows
"Review reading".

Studio-created placeholders (`resume.txt` and legacy `seed.txt`, case-insensitive) open the full
editable résumé directly. The library, File panel, import report and Export menu do not present
these placeholders as uploaded originals. The public directory and Jobs résumé selectors also
hide placeholder names. Guest sign-in sync saves structured drafts through the same endpoint when source
bytes are missing.
Application email, runner downloads and Job Companion downloads render an owned résumé's current
saved mapping (DOCX for email, PDF or DOCX for the companion). They do not attach the seed or stale
original bytes; a rendering failure blocks the attachment. The owner-only `/source` route still
returns the unchanged original for viewing and reprocessing.

Changing or unlinking an application's base résumé clears its previous tailored variant unless
the request explicitly supplies a matching pair. Selecting a variant alone also selects its base
résumé. Repository updates reject mismatched pairs, other owners' documents, and deleted bases;
both the web tracker and Job Companion report invalid selections without changing the attachment.
Guest tracker updates also clear an old variant when changing or unlinking the base résumé.

**Source layout** (`resume/source_layout*.go`, the shared `resumekit/pdflayout.go` (`github.com/LinearBits/linear-bits/shared/resumekit`)). A new PDF or DOCX
upload starts in template `original`: the layout reader takes each line's font, size, colour and
position (PDF) or resolved Word styles (DOCX), classifies lines (name, contact, heading, entry,
bullet…), and stores the distilled design in `presentation.sourceStyle` plus the matching coarse
knobs. `GET /api/resumes/{id}/source/layout` (owner only) returns that reading for the studio;
`POST /api/resumes/preview` returns it as `sourceLayout` beside, not inside, the mapping, so
update-from-file keeps the résumé's design. The DOCX and PDF exports redraw `original` (and
Classic Serif) from one hand-set layout walker (`resume/handset.go`): the DOCX with the file's named
fonts, the PDF with the base-14 family nearest each, both with its sizes, colours, rules, flush-right
dates, bullet and contact separator. In the studio (`web/apps/jobs/shell/resumes/source/`)
the `original` template draws from `sourceStyle` through `--rs-*` CSS variables, letting a Design
change win over the measured value it replaces; the File panel tells the import as seven steps,
redraws each page from the layout reading with every line tinted by its role, and restores the
original look in one click. The studio dock groups its tools as Write (Edit), Improve (scores, AI
polish, quick fixes and the coach in one panel, then Insights), Target (Tailor, Matches, Prepare),
Look (Design) and File (the import, History).

**Résumé templates** (`web/apps/jobs/shell/resumes/templates/`). Twenty templates are data in
`catalog.json` (layout, header, heading treatment, dates, entry order, faces, sizes, colour roles,
panel, margins, spacing, contact order); `backend/resume/template_catalog.json` is a
byte-identical embedded copy, and tests on both sides fail when they drift. `resolveTemplateDesign`
applies a résumé's Design choices to a template (a knob moved off the template's own bucket wins)
and is mirrored by the Go exports and the browser PDF, so the page, the PDF and the DOCX draw the
same design. The page renders every template through one neutral markup driven by `--rs-*`/`--rt-*`
variables and `data-rt-*` attributes (`templates/resume-templates.css`). Twelve single-column,
ATS-first templates are public; the multi-column and niche ones carry `public: false` and show only
to staff (`ResumeAiRoute.staff`) or to a résumé already using them, until released by flipping the
flag.

AI Apply's Queue, Activity, and Setup views share the initial overview. The visible Queue and
Activity views poll `GET /api/jobs/ai-apply/activity` for run steps and counts, avoiding repeated
inbox-health, device, account-secret, and credit reads from the overview. A submitted-run transition
refreshes the full overview. The live runner distinguishes an enabled engine from a disabled browser runner or a missing
extension. Pre-flight also checks the current browser's connection and runner setting for browser
targets; server-side profile readiness alone cannot report the browser ready to submit.
Companion runner commands and telemetry are scoped to the paired workspace origin; another
environment sees a disconnected runner and cannot control or inspect its applications.
The web bridge applies the same guard for older installed extensions. Modern Companion installations
advertise their runtime ID; the page keeps the installation matching its workspace and sends actions
on its dedicated channel, so another installed version cannot answer or execute those actions.
First-time runner activation opens Companion's Apply panel in a persistent extension tab;
the candidate explicitly grants HTTPS access there before the same action enables the runner.
Closing or declining setup never enables it. This avoids losing the action when Chrome closes
the toolbar popup to show its permission prompt.
The Companion popup caches its window ID before interaction and opens the side panel directly
from the click, preserving Chrome's required user activation. Its Run now control
shares the toggle's action lock and stays disabled while disconnected, paused, or already applying.
Its telemetry poll keeps one request in flight and clears stale telemetry after a failed
read. The visible browser checks Companion every 15 seconds and clears its
local runner state when the extension stops responding; a later successful ping restores the live
controls. Setup separates Overview, Job preferences, and Browser with hash-linked section navigation.
Hidden sections stay mounted so moving between them preserves unsaved preferences; existing
`#apply-preferences` and `#extension` destinations open the intended section.
With the `jobs_ai_apply` module off and `jobs_extension` on, `JobsModuleGate` sends any
`/jobs/apply/ai…#extension` pairing link (the popup's included) to `/jobs/settings#extension`, which
redirects into `/jobs/settings/connections?…#extension` where `ExtensionPanel` remains mounted directly.
AI Apply uses the compact command header without decorative hero art, with a single match-queue
action shared by every view. An idle runner hides its empty event log.
Queue keeps runner controls visible, folds secondary application preferences into an accessible disclosure,
and allocates its inspector column only when a run is selected. Queue shows only queued, running, and needs-user applications, while Activity keeps
completed history and filtering. The live response holds the newest 100 runs, with
active work first; `GET /api/jobs/ai-apply/history` pages through older completed runs in blocks of
50 using the finish-time and run-ID cursor. Counts include all-time completed runs so older history
remains reachable even when those runs were created more than 30 days ago. The live query reads
active and finished runs through separate profile indexes, avoiding a sort over the full history on
every poll. The Activity CSV exports the runs loaded so far. Activity filters use the on-demand,
profile-scoped `GET /api/jobs/ai-apply/search` endpoint to search all run history by role, company,
ATS site key, outcome reason, and AI provider recorded by an accepted-answer event. Status, source,
and oldest/newest order are server-side filters; text search starts at three characters. Results
page in blocks of 50 with a stable update-time and run-ID cursor, and filtered cards keep that
chronological order instead of status grouping. The search path uses profile,
application, text, and provider indexes without adding work to the frequent live Activity poll.
The visible first search page refreshes every 45 seconds and on tab return; after loading older
pages, the list stays stable until the candidate explicitly refreshes it.
When active work exceeds the live 100-run window, the Queue can
expand in 50-run steps through `GET /api/jobs/ai-apply/active?limit=N` (up to 5,000); expanded
work refreshes every 45 seconds (only while the tab is visible) while the newest runs keep their
8-second cadence. A changed active or completed total refreshes the expanded slice immediately,
queuing one follow-up (at the larger window) if a previous refresh is still in flight. Every
`/active` response carries `cursor` (the database clock, read before the runs) and `activeTotal`;
the refresh sends `updatedSince=<cursor>` and gets back only runs changed since then, re-covering
one minute for writes that committed late, including runs that finished and leave the queue. The
client merges them in server order and reloads in full on a first expansion, a larger window, a
refused cursor (malformed, older than an hour, or ahead of the server clock; 400), more than 5,000
changes (409), an error, a merged window that no longer matches `activeTotal`, or one whose last row
sorts behind the old window's (an unloaded run could belong ahead of it). The change read is one
range on the profile's `updated_at` index, bounded by the changes rather than the
queue, and returns the same run columns as a full read (lifetime tries included). Run cards compare
update time, status, tries (short and lifetime), queue/start/finish/lease times, the latest step,
outcome text, and the joined role, company and apply link, so a fresh poll does not redraw
unchanged cards; relative timestamps still refresh each minute. A running card ages its latest
reported step, falling back to its start time before the first step. On phones, Activity keeps the
search and filters readable, wraps run metadata, and places actions below the role details. Lists
above 150 loaded runs keep the same status groups in a bounded, keyboard-scrollable virtual
viewport, so only visible cards update each minute. Outcome review and its not-submitted check reset
for a new lifetime claim or queue time, even when the short retry counter repeats. The queue reads
`GET /api/jobs/applications?status=saved` in pages and searches the full saved collection through
the endpoint's `q` filter; unsearched application counts retain their profile/status query without
joining live jobs and companies. Selecting visible search results preserves previously selected jobs.
The saved-job list rechecks when the submitted-run total changes or the tab becomes visible;
selections absent from a fully loaded saved collection are no longer actionable.
After 150 loaded saved jobs, the picker renders only visible cards in its keyboard-scrollable area;
selected IDs stay in the parent state while rows enter and leave view.
Queue responses keep existing open runs outside the live window out of the picker, clear selections
for jobs the server says are already applied or missing, and retain selections after retryable skips.
When active runs exceed the live window, the picker reads a profile-scoped list of active
application/run IDs, without loading their step histories, before offering saved roles. It refreshes
that list while open, pauses the check in hidden tabs, resumes it on visibility, and pauses new
selections if the check fails.
Failed reads remain errors, and a failed saved-job refresh keeps the prior list visible but disables
sending and pagination until a retry succeeds. Failed queue requests keep the selected jobs. Pausing
AI Apply rejects both manual queue and immediate matching
before either can send an email application. Needs-user cards point to the employer tab the runner left open;
opening the original apply URL would not resume a partly completed form. Queue batches resolve
repeated job and application IDs once, and return an existing open run even when credits are exhausted.
Manual and automatic batches grant the month's credits once per allotment, then reread the balance
and reserved-run count for each application. The activity progress
marks a run confirmed only after a confirmation step or submitted status. The workspace serializes
queue, settings, and run actions so rapid clicks cannot overlap them; the Chrome controls also
stay disabled during another action, and Run now stays disabled while AI Apply is paused. Activity
CSV includes each
visible run's outcome reason, attempt count, and charged-credit state. Setup exposes the
current site accounts after a fresh overview read when opened; long account lists stay searchable
and render in 20-account batches. Setup also exposes the account's encrypted AI provider
integrations: one
active personal provider handles screening drafts; the platform client is the fallback for the
owner and admins only. AI resolution is skipped when saved/profile answers cover the request. Those answers can
fill choice fields. Each screening request indexes saved exact questions once before checking its
form fields. Explicit no-AI instructions, human-completion declarations, and prompts addressed to an AI tool
are excluded from AI and template drafting, including offline extension suggestions.
AI drafts only unanswered free-text fields; template fallback answers report
`template` instead of `ai` as their source. The same provider
connection can serve AI Coach and Jobs, and account owners can save
multiple providers while choosing one active runtime or return to platform AI without deleting keys.
The AI Apply connections card shows each configured provider and treats a usable legacy OpenAI key
as personal AI when no newer provider selection exists.
When platform AI is selected, the provider manager opens on a configured key if one exists.
The owner can explicitly verify a saved provider key and model without re-entering the secret;
the server reuses its connection check and returns only the refreshed status.
Job catalog and résumé-query embeddings use local Pad ML when configured, keeping both sides in
one model space. Without local embeddings, the résumé query uses the selected personal provider
when it supports embeddings, or platform AI for staff. Vector retrieval runs once the newest
public primary postings it would rank (and the member's own captures) all carry that model's
vector; if the provider cannot embed or that set is still being backfilled, matching uses
deterministic scoring.
The automatic runner reuses only exact saved questions and does not reuse motivation answers across
jobs because Answer Library entries have no employer scope. Manual web and extension suggestions use
saved answers and verified profile facts first. Unknown legal, demographic, compensation, credential,
and experience-count facts return `none` instead of reaching AI; unsupported narratives receive no
generic template. Safe motivation prompts may use a neutral template when AI is unavailable, and the
extension's offline fallback follows the same rule.
Activity logs how many screening answers the form accepted from the profile, saved answers, AI, and
neutral templates without recording the answer text in step details. AI-authored answers also name
the selected provider or LinearBits AI without recording the key, model, or answer text. The
Activity timeline and CSV export show those provider names for each run.
Unfinished `[[detail]]` or `{{field}}` tokens are rejected on answer and cover-letter saves and
ignored in older saved content before AI Apply fills employer forms.
Companion cover-letter generation uses personal AI or, for staff, platform AI; its offline fallback
only names skills or roles present in saved candidate data.
Platform selection also suppresses a legacy saved OpenAI key in AI Coach and résumé tools.
Saving or replacing a provider key preserves the selected runtime, including platform AI; a newly
connected provider becomes active only after the owner chooses **Use for AI**.
Removing the active key returns to platform AI, which only staff can use; another saved key stays inactive
until the owner selects it.
Provider writes require the AI Coach personalization or Jobs auto-apply entitlement for an enabled
surface; account owners can still read connections and remove saved keys after access ends.
The server verifies each new key or model against the provider within 20 seconds; the browser allows
30 seconds for that write before timing out. Platform AI (the server's env-var keys) is reserved
for the owner and admins (`profile.Repository.IsAIPlatformEligible` loads the profile and asks
`HasStaffEntitlements`, so the staff email-domain and owner-email checks apply) in user and
background modes; every other member, Pro included, brings their own key and gets no AI without
one, whatever `platform_fallback_enabled` says. A profile store that cannot answer the staff
question gets no platform client. `GET /api/resumes/ai-route`
reports which AI the résumé studio would use (`byok`, `platform` or `none`) without calling a
provider or returning a key.
Personal keys use fixed provider endpoints, including OpenAI; the server's optional
`OPENAI_BASE_URL` override affects only its platform client and cannot redirect a customer's key.
Runner screening drafts use the tailored résumé variant linked to the application when present,
otherwise its linked résumé; only an application with no résumé selection uses the latest résumé.
Run-scoped résumé downloads and verification-email reads require the current runner ID and an
unexpired running lease, so another extension connection cannot read a claimed run's documents or code.
Screening answers and site-account reports use the same live lease; event writes cannot renew an
expired one. A runner submission updates its run and application in one transaction. If a runner
loses contact near Submit, the run asks the candidate to verify the outcome before retrying.
The Retry API requires an explicit `confirmNotSubmitted` acknowledgment when the runner reached
Submit, even after cancellation; otherwise it rejects the request. The candidate can also mark a
waiting or post-submit run as submitted after confirming the employer received it.
That confirmation atomically closes any newer queued or running run for the same application.
Retry preserves the earlier trace behind a `retry` step. Progress, retry protection, and expired
lease handling use only steps after that marker, so an old Submit cannot make a later pre-submit
timeout look like another uncertain submission. Requeued runs clear the old start time; Queue cards
show the latest queue time and waiting state while keeping earlier steps available in Activity.
`attempts` counts runner claims since the last manual retry for the three-try limit;
`total_attempts` counts every claim for the activity card and CSV.
The runner's first autofill pass handles core contact fields only. Saved screening answers stay on
the server and are resolved through `/answers`, where personal facts require a saved value or an
exact saved question; unresolved required fields pause for the candidate.
Signature fields and questions about other people also pause rather than borrowing the applicant's
name, contact details, or work-eligibility answers. Required legal declarations pause even when the
candidate allowed automatic privacy and data-processing consent. Generic terms also pause for
candidate review.
Setup links to the application kit, including
32 categorized cover-letter starters and 52 categorized profile-answer starters. These are local
examples; bracketed personal details must be replaced before a sample can be saved.
The compact field guide advances through each distinct prompt, replacing repeated prompts together;
answers must contain text before they can be saved or edited.
Saved answers search question and answer text on the server while loading 10 per category with
category totals and on-demand continuation. Saved cover letters search title, role, company, and
body on the server and load 12 full letters per page. Long libraries stay easy to scan without
downloading or rendering every entry at once; unpaged endpoints remain available to application-kit
and extension callers.
New apply-inbox addresses use the applicant's name, account display name, or email local part,
normalized to at most 24 characters, followed by eight random hexadecimal characters
(`ada.lovelace.a1b2c3d4@careers.linearbits.com`). Allocation retries unique collisions under a profile lock. An alias registry retains earlier addresses
while legacy random addresses acquire a named preferred address on access or
the identity worker’s next pass. Existing employer accounts retain their original sign-in email
separately from the preferred inbox address; both old and new addresses route to the same owner.
Aliases are included in account export. Account erasure deletes the alias registry, disables the
inbox and clears the preferred address, and inbound routing ignores suspended or erased accounts,
so none of an erased account's addresses receives mail.
Settings reports inbox readiness separately from whether an address has been allocated.

Saved-search monitoring reads the oldest unexamined active roles in batches of 200, using
`cursor_at` plus `cursor_job_id` so ingest bursts and equal timestamps cannot skip
pending matches. Scoring evaluates that exact batch rather than rescoring a separate newest-job
window. A row lock serializes dispatches for one search; hit records, the in-app notification,
the cursor and opted-in email outbox entries commit together. Failed notifications roll the batch
back, and the cursor stops before deferred matches until their daily cap permits delivery.
Matching emails use the existing notification outbox and respect the account's `job_match`
cadence and quiet hours. Webhooks run only after the batch commits.

Inbound application confirmations, interviews, offers and rejections advance the linked pipeline
application when classification confidence is at least 60. The transition checks ownership and the
current stage under a database lock; delayed messages cannot regress a stage, reopen an ended
application, or replace an offer. A new thread may link automatically only when both the literal
role title and company identify exactly one of the candidate's recent applications; ambiguous or
unmatched mail remains in the inbox for review. A failed stage write leaves the message unlabeled
and returns a retryable webhook error instead of acknowledging a lost update.

Every candidate signs up on employer sites with one centralized identity: the apply-inbox email,
one stable username (`jobtrace_ai_apply_settings.site_username`, their name plus digits) for forms
that ask for a username too, and either their envelope-encrypted shared portal password
(`PUT /api/jobs/ai-apply/credentials`) or a strong random per-site password when no shared password
is set (or when an employer portal rejects the shared password policy). The `jobs-apply-identity`
worker gives every member (a profile with an email) the email and username within ten minutes of
sign-up, and backfills existing members; guests get theirs when they first open Jobs.
`/jobs/settings/pipeline` (`GET /api/jobs/portal-identity`, available to every signed-in account
regardless of AI Apply entitlement) hosts the Apply inbox, portal email/username/shared password,
and saved `jobtrace_site_accounts`, synced with **AI Apply → Setup** and each application's
**Employer portal** card (expanded by default with its own **Portal** jump tab in
Application Detail). Job Companion exposes the same identity (`GET /api/extension/v1/credentials`,
explicit audited `POST /api/extension/v1/credentials/reveal`, `POST /api/extension/v1/accounts`
with optional `useSharedPassword`, requiring `vault:read` when copying the shared password),
catalog matching (`POST /api/extension/v1/catalog/match`, strictly scoped to public catalog rows
plus the caller's own clips), résumé upload (`POST /api/extension/v1/resumes`, requiring
`applications:write` and `vault:read` and delegating to `resume.Handler`), and full plain-text Apply Inbox reader
(`GET /api/extension/v1/inbox/threads`, `GET /api/extension/v1/inbox/threads/{id}`,
`POST /api/extension/v1/inbox/threads/{id}/read`) so manual Chrome applications and AI Apply share
one identity, login vault, and inbox. Candidates can update a saved employer-site password after
changing it on the site; the next runner sign-in and extension fill use the new encrypted value.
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
- An unsure match comes back as `possibleDuplicate` with a `reason`: `another_posting` (a second ad on
  the same website, or another requisition id), `unclear_place` (remote against a city, or several
  saved places), or `older` (last touched over 180 days ago). Nothing is merged; the person decides.
- `separate: true` on a by-URL save keeps the page as its own application.
- A capture with `applicationId` joins the page to that application ("same job"), and
  `PATCH /api/extension/v1/applications/{id}` with `undoCapture: true` takes back a job Job Companion
  just added: only while it is under 30 minutes old and nothing has been done with it (still saved, no
  notes, tags, priority or follow-up). The check and the delete share one row lock.
- LinkedIn and Indeed ads opened beside search results are saved under the ad's own address
  (`jobparse.BoardAdURL`), and `jobparse.SameJobSite` treats a board's country hosts, or one
  employer's board on two hosts of an applicant system, as one website.
- Tracking a catalog job (`POST /api/jobs/applications`) returns the application already saved for it
  from another website (`FindSavedSameJob`).
- A job typed in by hand (`POST /api/jobs/applications/manual`) that is already saved answers 409
  `already_tracked` with that application, and the form shows it. `separate: true` adds a different
  opening on purpose; a link that is already saved is still refused.

Apply-inbox MX health is cached per handler for five minutes when healthy and 30 seconds when
unhealthy, so overview reads do not repeat the same DNS wait for every action or tab focus.

On `/jobs`, `JobsLayout` portals only compact workspace utilities (`RoleSwitcher` and
`JobsHeaderTools`, which carries the Jobs nav drawer and command jump trigger) into `AppHeaderActions`,
leaving `AppHeader`'s center empty while the persistent platform rail hosts desktop navigation.
Standalone embeds without `AppHeader` keep the full `JobsTopBar` in page flow.
The interview date ("Set your interview") lives in Job tracker › Interviews and the Home
interviews card, not in the header. The scheduler is part of Jobs mode: for viewers Jobs is open to,
Collaboration Scheduling (`/interviews/scheduling`, plus legacy `/calendly` redirects) hands off to
`/jobs/pipeline/scheduler`, carrying the tab or booking in the hash
(`../linear-bits/web/src/surfaces/career/calendly/CalendlyRoute.tsx`, `../linear-bits/web/src/lib/navigation/calendlyRoute.ts`); everyone else sees Scheduling inside
`/interviews/scheduling`.

Every Jobs page uses one compact frame (`web/apps/jobs/shell/layout/JobsSectionFrame.tsx`): a 40px
section bar with the area's sub-pages and actions, then a body that owns its scrolling (Learn's
shell clips the route). Pages carry no hero banners; the page `h1` sits in the
section bar. Job cards are plain list rows or compact cards with the company logo, no artwork.

Home tiles load independently so a slow résumé match does not hold the tracker, saved searches, or
interviews. The Needs attention menu shows time-sensitive work other than follow-ups, which have
their own card; setup actions live in the cards below.
Search Insights summarizes the current result page; its catalog total is labeled as a
global figure. A failed search request keeps the last loaded page
visible with a retry notice. Market Pulse uses the server's canonical-employer grouping; the client
does not combine different company IDs by display name because each card links to one search slug.

Jobs reuses Learn instead of duplicating it: settings for AI providers, storage, and Jobs
notifications live in Learn Profile (Integrations and Notifications); credentials are Learn
Certifications; skills come from the Tech Encyclopedia; guest data migrates through Learn's
app-wide sign-in migrator (`../linear-bits/web/src/store/guestPersistence/productMigrators.ts`); and one résumé
strength score (`../linear-bits/web/src/lib/resume/resumeGrade.ts`) is shared by Jobs, the Interview Room
résumé panel, and the Command Center. Jobs settings live under the revisioned `jobs` key of the
merged `/api/profiles/me/settings` blob. Job board preferences (results view, default sort and
work mode, posting signals) are a Learn preference (`../linear-bits/web/src/store/user-prefs/jobSearchPrefs.ts`)
edited at Profile → Jobs; the board's view switch writes the same store, and
`../linear-bits/web/src/surfaces/account/settings/useJobSearchPrefsSync.ts` carries it under `jobs.discovery` in that blob for
signed-in accounts. The live copy records its owning account; at sign-out that account's copy is set
aside under `<key>@<accountId>` and the signed-out reader starts from the defaults, so the next
account to sign in never inherits (or pushes) it. A signed-out reader's picks are kept: the next
account takes them as its local copy, and an account whose set-aside copy is here gets that copy
back with the picks laid over it. Operator defaults for the board (view, sort, featured Home roles) and the
extension store links are the `jobs` block of Learn's site config, edited only at Admin → Jobs → Settings
(Site Config → Jobs just links there, and its saves leave the block out) and read through `useJobsSiteConfig()`; a reader's own pick wins over the operator default. Learn's
command palette (⌘K) lists the Jobs destinations for viewers Jobs is open to. Operators work in
the admin console's Jobs module, one tab each: Overview, Sources (feeds, company boards, duplicate
review), Moderation (non-tech postings), Mail (undelivered notifications and forwards, email applications to
resolve), Employers (verification), Extension (tokens),
Settings (the site-config block above) and AI Providers (which providers members may connect,
saved only with Site Config manage) (`../linear-bits/web/src/surfaces/platform/admin/modules/jobs/JobsWorkbench.tsx` mounting `@jobs-platform` from `web/jobsPlatform/`).

> **Note (Zero-Crawl Career OS):** The `backend/jobs/ingest` subsystem described historically below has been retired and removed from the codebase; operators manage Mail Outbox, Employer verification, Extension tokens, AI Providers, and AI Apply pacing via `backend/jobs/admin_ops.go`.

Ingest (`backend/jobs/ingest`, on with `JOBS_INGEST_ENABLED`) reads two kinds of
source globally by default (the operator's ingest setting `market`, `global` unless set to `us`) and deduplicates cross-source sightings via multi-layer exact + same-employer fuzzy matching (distinct requisition IDs on one board never auto-merge), rich field merging, provenance tracking (`jobtrace_job_sources`, preferring Direct ATS > JSON-LD/RSS/Sitemap > Manual > Curated > YC/HN > Aggregators, auto-promoting active siblings on closure), and permanent operator split exclusions (`jobtrace_dedupe_exclusions`). Ingestion and scheduled sweeps both preserve distinct requisitions on a single board. Repeat ingestion keeps the fuller description, unions skills and benefits, and preserves populated location, department, and application links when a later response omits them. Extension reimports retain richer descriptions and nonempty capture fields within the owning account; private captures never overwrite public catalog data. Admin duplicate review prioritizes historical clusters with conflicting same-board requisition IDs. Splitting validates current cluster membership, restores the child's provenance and sighting dates, excludes every member of the former cluster, and invalidates affected job hashes and board HTTP validators so the next successful poll restores source-owned fields. **Company boards** are polled per employer through each ATS's public API or robots-allowed public feed: Greenhouse, Lever,
Ashby, Workable, Recruitee, SmartRecruiters, Workday, Rippling, Gem, Breezy HR, Personio, BambooHR,
Pinpoint, Teamtailor, Dover, JazzHR, Jobvite, Comeet, iCIMS, Phenom People, Oracle Taleo, Oorwin public careers API, Bullhorn public career portals, and company website `career_jsonld` pages (supporting conditional `ETag`/`If-Modified-Since` caching, `<link rel="alternate">` RSS/Atom feeds, `sitemap.xml` discovery, bounded same-host listing links, and `schema.org/JobPosting` extraction),
and, for large employers' own career sites, Eightfold (Microsoft, Netflix, Qualcomm), Oracle Cloud HCM
(Oracle, JPMorgan Chase, Texas Instruments, Ford) and amazon.jobs, Atlassian's own
careers listing, plus SAP SuccessFactors career sites (Paramount, Teradyne, L3Harris),
whose listing pages are read only as far as the site's robots.txt allows (enforced strictly per host on iCIMS, Phenom, Taleo, SuccessFactors, and company websites) and only over
connections to a public address (checked on initial resolve and redirect hops, so a rebinding DNS answer or internal redirect cannot reach
the internal network)
Website, Oorwin, iCIMS and Taleo collectors stop when robots.txt is inaccessible, rate limited, oversized or failing; only a successful policy response or an explicit 404/410 permits collection.
JazzHR falls back from missing (404/410) or malformed RSS feeds to robots-allowed public careers
listings; access refusals, rate limits, server failures and transport errors remain failed polls
without extra fallback requests. The fallback is always partial, so absent jobs are not closed. Company enrichment preserves the
existing employer identity when another company owns its proposed domain, retaining unrelated
metadata and never transferring the domain identifier as a side effect of a failed update.
The company, domain identifier, revision and event commit together; an identifier or audit-write
failure rolls back the entire enrichment update before the queue retries it.
(`FetchBoardListingConditional`; a capped Workday, SmartRecruiters, Eightfold, Oracle HCM, Amazon or SuccessFactors listing is persisted as partial so
roles past the cap are never marked closed; a role no source has listed for 21 days, or 63 on a capped
source, is closed while its board or feed is still polling). Website URLs submitted via Admin or `/jobs/companies` run `DiscoverCompanyCareerSource` to auto-detect embedded ATS boards, RSS feeds, sitemaps, or JSON-LD and promote verified companies into fast-lane polling. A board sweep, scheduled or an operator's
Poll now, holds a Postgres advisory lock, so two sweeps never walk the same boards at once.
Individual board re-polls use the same per-company lock and pool budget as scheduled polls,
with a five-minute deadline; unavailable lock connections never fall back to an unlocked poll.
`../linear-bits/backend/db/seeds/jobtrace_seed.sql` carries about 2,300 tech
employers' boards (startups through Fortune 500 tech orgs), each verified live when it was added. **Job feeds** return many employers per
call: USAJOBS, Arbeitnow, Jobicy, RemoteOK, Himalayas, We Work Remotely (across all tech RSS categories), Remotely, Remotive, Working
Nomads, Hacker News (monthly "Who is hiring?" and YC job posts), the SimplifyJobs new-grad and
internship lists, Landing.jobs, Jobspresso, The Muse, BuiltIn, Golang Cafe, PythonJobs, DevITjobs, YC Jobs (`yc_jobs`), 4 Day Week, and the keyed Adzuna, Jooble, Reed and Findwork APIs
(skipped until their keys are set). SerpAPI and JSearch provide keyed multi-board discovery;
being enabled does not make a feed ready without its key. JSearch uses the provider's
[`search-v2` cursor API](https://github.com/OpenWeb-Ninja/openwebninja-skills/blob/main/openwebninja/apis/jsearch/README.md),
with at most five pages per query and a shared fetch cap. `JSEARCH_MAX_PAGES` and
`SERPAPI_MAX_PAGES` can reduce the per-query page limit (1–5, default 5). Both adapters accept semicolon-separated
queries; JSearch also accepts `JSEARCH_DATE_POSTED` and `JSEARCH_EMPLOYMENT_TYPES` (configuration
examples in `../linear-bits/backend/.env.example`) to target recent contract and part-time roles. Before enabling
credentials, set each source's polling interval and fetch cap to fit its provider quota: four queries,
one page per query and a 1,440-minute interval budget at most 124 scheduled requests in a 31-day
month per provider, plus manual polls and probes. This limit reduces sampling depth; it does not
enforce a monthly quota or guarantee complete coverage. Index coverage
is sampled, not a guarantee that every posting from every board is present. Explicit employment
labels and contract durations are normalized during ingestion. A full-time source label can describe
contractor hours: an explicit contract title or role-type label takes precedence over it, as does
an explicit part-time title. Other
structured employment values retain priority. A feed posting that links to a public ATS board registers that
board for polling (`discovered_from`; up to 100 a poll, and a discovered board that fails five polls
in a row stops polling). LinkedIn, Indeed, Glassdoor, Wellfound and Dice are not directly polled; discover their
indexed postings through configured multi-board feeds or capture a viewed posting with Job Companion. Every posting passes the operator's ingest policy
(`linear_job.jobtrace_ingest_settings`): the market (worldwide by default, or filtered)
and the tech role categories kept (`internal/roles.Classify`). Operators tune each feed's
cap (up to 50,000), priority and interval, switch whole ATS providers off, poll or probe a feed live, edit the policy, resolve company/job duplicate clusters and suggestions, and
see last successful listing completeness (full, partial, or unmeasured), including paused boards, filter incomplete coverage, and see live roles, 24h yield/error health, and new roles per source (24 h / 7 d / 30 d) at Admin → Jobs → Sources (Boards, Feeds & ATS,
Where jobs come from, and Duplicates & Suggestions).
Feed settings save together. Source health records partial fetch failures and duplicate sightings,
and live-role totals count public primary postings, as do the admin KPI and platform dashboard
"active jobs" figures (one shared count). Scheduled polls and manual probes respect a
feed's minimum interval. Test ATS connectivity from an individual board.

**Lifecycle.** A posting is `active`, `gone` or `unverified` (`jobtrace_jobs.status`). A
complete listing that drops a role, or 21 days unseen (63 on a capped source) while its source
still polls, closes it as `gone`. When the source itself dies (a paused, switched-off, failing
or dead board or feed), a role unseen for twice the limit (three times on a capped source) leaves
the active set too (`ExpireUnseenJobs`): `gone` when its board has answered 404/410 five polls in
a row, `unverified` otherwise; a revived source that still does not list it closes it as `gone`.
Employer postings, Job Companion captures and private clips are never expired this way. A new
sighting reopens either state with a `resurrected` event. Neither state can be applied to
(`eligibility.Evaluate`, `jobEligibility`); the board and saved-search alerts treat anything but
`active` as closed. A merge (ingest clustering, dedupe sweeps, company merges) or the
promotion of a sibling when a primary closes preserves the posting's identity.
`RepointJobIdentity` transfers source sightings, match scores, saved-search hits and member
reports for a selected pair or all replacements in an expiry pass. The surviving hit is the
delivery ledger, so a delivery counts once. Earlier dates carry over when the canonical
apply URL matches or the old source is at least as trusted as its replacement.

**Credibility.** `backend/jobs/policyrules` is the one table of sponsorship, clearance and
citizenship wording (US, UK, Australian and Canadian), posting-health heuristics and scam
signals. `go generate ./jobs/policyrules` writes `jobs/policyrules/rules.json` for Job Companion
(ECMAScript-compatible patterns, flag `i`); a test fails when it is stale. Ingest reads the
posting's full text into `risk_flags` and `ghost_score` = staleness + flag weights + member
reports (capped at 100); the ingest worker's `credibility` loop recomputes every active posting
every six hours, so scores age without a poll. Members report a posting from the job detail's
More menu (`POST /api/jobs/jobs/{id}/report`: signed in, 10 a minute and 30 new postings a day,
one report per member and posting in `jobtrace_job_reports`). Reports count toward the score
only once two members have reported a posting, which also adds `user_reported`.

**Source compliance.** BuiltIn's API is undocumented and JSearch and SerpAPI resell text copied
from other boards, so their postings are snippet plus link-out: ingest stores only an excerpt
(at most 500 characters, cut at the last sentence end past 300) with `link_out` and the original
`link_out_url`, and the job detail shows "Read the full posting on <source>". Structured fields
(skills, pay, work mode, sponsorship, risk flags) come from the full text at ingest; the text is
not kept, re-fetched or served, and fit scoring and tailoring read the excerpt and the structured
fields. Clearance and citizenship requirements read from the full text are kept in
`work_restrictions` (`clearance`, `citizenship:<us|uk|au|ca|any>`), which AI Apply and the board
read for link-out postings. The worker's `content-backfill` loop cuts text stored before this
rule, in batches, after reading its requirements, and fills `work_restrictions` for older rows.

**Geocoding.** Forward geocoding (job coordinates for radius search, and location autocomplete)
uses Open-Meteo's geocoding API. Its free endpoint takes no key and is for non-commercial use
(about 10,000 calls a day); ingest keeps a 200 ms floor between calls, caches places per
process and backs off on 429. A commercial deployment sets `JOBS_GEOCODER_URL` (for example
Open-Meteo's customer endpoint) and `JOBS_GEOCODER_API_KEY`; `JOBS_GEOCODER=off` turns geocoding
off. These settings do not control reverse lookup for "near me".
When `JOBS_BIGDATACLOUD_API_KEY` is set, the server sends coordinates to BigDataCloud's
[server endpoint](https://www.bigdatacloud.com/docs/reverse-geocoding/reverse-geocode-to-city-api)
with the [X-BDC-Key header](https://www.bigdatacloud.com/docs/authentication). Redirects are refused.
Without that key, valid requests return 503 before any upstream call. If the lookup is unavailable,
[Near me](../web/apps/jobs/shell/hub/job-search/useNearbyLocation.ts) keeps the coordinates for radius search.
See [location service terms](../ATTRIBUTIONS.md#location-services).

Feed publishers without recognized ATS application links now enter the shared company discovery
queue, independently of saved applications. The feed poll retains its source and
a sample public URL without treating the distribution URL as an employer website. Exact
case-insensitive names coalesce queue entries; legal-name suffixes are not stripped for this
identity decision. Admin company discovery shows contributing feeds, sample posting links and last-seen
times, and paginates all investigations. Partial website collection is explicitly labeled
in the discovery summary; it is never represented as a complete vacancy census.
Official homepages may link to external Manatal careers pages; those allowlisted hosted
listings are inspected with the same public-address and robots checks. Linked-detail
collection remains partial and does not reuse a listing ETag to skip detail refreshes. Automatically discovered RSS entries require vacancy-shaped links so generic company blog feeds do not count as job coverage. Explicitly configured feeds keep their existing parser. Linked RSS feeds and sitemap job details also invalidate landing-page validators, because their postings can change independently of that page.
JSON-LD descriptions with literal control characters are escaped before a second strict
JSON parse; other structural errors remain rejected. Identified JobDiva and Oorwin
links that cannot be collected produce an explicit `unsupported` queue state rather
than implying that the employer website is unknown. JobDiva public
portal tenant URLs resolve to the provider's published RSS endpoint with all required
filter parameters; they use the existing robots-aware, partial-feed collector. The
Bullhorn public careers collection reads the linked portal configuration and only the public JobOrder API, with separate robots checks on both hosts. Pagination is bounded to 2,000 records and complete only when unique requisitions match the reported total; failed, repeated or truncated pages cannot close unseen jobs. Custom division filters require explicit connector support. Prudent’s US portal is seeded separately from its India careers route. `dateLastPublished` is publication/republication evidence, not proof of a vacancy’s original creation date.

The recurring source seed includes the verified Eliassen, eStaff, Mfinite, Capstone IT and
Primary Talent Partners, Motion Recruitment contract and Pyramid Consulting Sprockets boards without overriding operator edits or paused sources. Motion category navigation is excluded from the bounded detail crawl; Motion and Sprockets collection remains partial. Oorwin's
public careers API is a separate provider: it reads listing pages and
public job descriptions without credentials, checks the API host's robots policy,
and never crawls the tenant portal HTML. The 20-page cap returns partial coverage;
failed pages cannot close unseen jobs. Magicforce's official careers link and the
API's company identity agree on its `eappstech` tenant, which is seeded for polling. Recent sightings
keep investigations eligible for 30 days without overriding operator pauses or active leases.

Saving an application also schedules employer discovery. The database trigger
covers catalog saves, URL captures, imports and existing applications; one durable task per company
coalesces applicants without sharing their application content. `ingest/application_discovery.go`
claims at most ten companies per fifteen-minute pass, uses expiring claim tokens and bounded retries,
and respects the ingest switch, auto-discovery policy and paused providers. It reuses known boards,
then inspects captured company domains and public career links; name-only fallback requires one exact
company match in free Wikidata data. Ambiguous employers and unsupported sites remain unresolved.
No paid search API or server-side LinkedIn scraping is used. Verified sources join the existing
board poller, including its conditional requests, completeness rules and failure-safe closure logic.
Polling pauses and failed source checks suspend age-based expiry. A complete listing can confirm
closure, while a posting excluded by current ingest policy is hidden separately from its source
status. Successful unchanged responses refresh the posting and its source sightings together.
Automatic deduplication checks all members of both clusters for conflicting board requisition IDs
and operator splits. Generic application URLs need matching employer, title, and location evidence.
Each merged pay range keeps one source's units and currency, and tracking a new primary reuses
any application already saved under its cluster.
Moderation restores only active primary postings. Hiding a posting removes its public detail
and related evidence and refreshes the drawer's pay benchmark on its next request. Operator
category decisions survive ingest and classification sweeps. A duplicate sweep runs one at a time
(a second click gets 409) on its own bounded context, and a sweep, merge or split clears the
market caches (benchmark, directory, board, pulse, trends, stats). A refused merge or split answers
with the operator's reason (400, or 409 when the catalog's state refuses it) and a missing job or
company with 404; any other failure is logged and shown as a generic error.
Boards with open applications updated in the last 90 days join the bounded fast lane when an hour
has passed since the last poll attempt; older or ended applications use the normal board cadence.
A periodic local reconciliation links a captured application to one unambiguous public posting by
URL or exact employer/title/location fingerprint, preserving the original link and application stage.
Admin → Jobs → Sources → Company discovery shows the queue and accepts an operator-verified careers
URL, retry or pause. Discovery pause affects the investigation only; board polling has its own switch.
Operator-requested checks run even when automatic discovery is off or the original feed sighting
has aged out. A board becomes watched after a successful poll, and temporary connection failures
remain eligible for retry. Clearing the careers URL lets the worker find it again from evidence.
Repeated company suggestions reuse the member's existing review. Approval and board creation
commit together, reviewers can page through submissions and their notes, and approval reports
whether a poll was requested.

Jobs is open to everyone. The `jobs` flag closes the whole module, admins included. Turning
**Jobs for everyone** (`jobs_customers`, on by default) off at `/admin/flags` makes it an admin
preview again: only the platform owner and admins who are not impersonating can open `/jobs`, see
its navigation, or call its API (others get a 404 page and a 403 from the API). Each major part —
Résumé Studio, AI Apply, the inbox, interviews, market & salaries, the Writing Kit, the Hiring
studio, the Job Companion and assistant connectors — has its own flag in the Jobs group, on by
default; see [FEATURE-FLAGS.md § Jobs module flags](https://github.com/LinearBits/linear-bits/blob/main/docs/FEATURE-FLAGS.md#jobs-module-flags). AI
résumé tools follow the `ai_resume` entitlement (`GET /api/jobs/access`, whose `unknown` state means
the plan could not be read and the client asks again).

The old Resume Studio route `/resume` redirects to `/jobs/resumes`. The Interview Room keeps its
own résumé analysis panel (`../linear-bits/web/src/surfaces/career/interview/console/panels/ResumeAnalysisPanel.tsx`), which can
also use a résumé from Jobs; its state lives in `../linear-bits/web/src/surfaces/career/resume/lib/resumeStore.ts`. The panel is
open to the owner and admins only, closes with the `resume_studio` flag, and calls
`/api/resume/{parsers,formats,parse,questions,evaluate}` (the `/api/resume/health` probe remains
public).

Job search, pipeline tracking, and follow-up organization support multi-select job types (`full_time`,
`part_time`, `contract`, `temporary`, `internship`), contract subtypes (`w2`, `c2c`, `1099`,
`contract_to_hire`, `freelance`, `fractional`) derived during ingest (`jobs/ingest/normalize.go`) and
indexed on `jobtrace_jobs.contract_type`, and hourly/annual pay filtering (`payPeriod=hour|year`
annualized at 2,080 h/yr, plus `payUnit=hour` filtering for explicitly hourly postings). Applications
store server-synced lead metadata (`priority` 1–3, `lead_source`, `employment_type`, `contract_type`,
`work_mode`, `comp_min`/`comp_max`/`comp_currency`/`comp_unit`, `tags`, `next_follow_up_at`,
`next_action`, `snoozed_until`) and support manual/recruiter lead entry without a public URL
(`POST /api/jobs/applications/manual`). Network CRM contacts (`jobtrace_contacts`) track
`staffing_agency` and `founder` relationships, `lead_status`, `next_follow_up_at`, `tags`, and
`extension`/`linkedin` capture sources. Unified Follow-Ups (`GET /api/jobs/follow-ups`,
`POST /api/jobs/follow-ups/act`) combine explicit follow-up dates, smart cadences (including 3-day
fast-track cadences for contract, part-time, and P1 leads), and due CRM contacts with server-synced
done, snooze, outreach logging, Apply-Inbox email send, and optional AI draft polishing. Fast-Track
planning (`GET /api/jobs/fast-track/daily-plan`, `POST /api/jobs/fast-track/playbook`) provides a
Daily Battle Plan, actionable fast-hire playbooks, per-role speed scoring, zero-scraping LinkedIn
decision-maker search URLs, warm CRM contact matches, deterministic role/type outreach scripts with
optional AI polish, and pipeline funnel conversion diagnostics by job type and lead source
(`GET /api/jobs/applications/velocity`). The Job Companion extension shares this state through
`/api/extension/v1/{follow-ups,follow-ups/act,daily-plan,fast-track/playbook,goal,network/overview}`
and exposes `followUpSync`, `fastTrack`, and `personClipper` bridge capabilities for rich
Web→Extension handoffs and explicit active-tab LinkedIn lead clipping.
