# Configuration

Linear Jobs can run embedded inside the [LinearBits](https://github.com/LinearBits/linear-bits) server (setting variables in the host's environment, usually `../linear-bits/backend/.env` in dev) or standalone via `backend/cmd/server` and `backend/cmd/migrate` (see [Standalone server](#standalone-server) and `backend/.env.example`). The web app is built by the host's Vite project and reads `VITE_*` variables from there.

This page lists names, defaults and purposes. Never commit values. Keep keys and passwords in the
server's environment or secret store, and out of `VITE_*` variables, which end up in the browser.

- [Turning Jobs on](#turning-jobs-on)
- [Job Companion and reminders](#job-companion-and-reminders)
- [Résumé storage and parsing](#résumé-storage-and-parsing)
- [AI](#ai)
- [Saved secrets](#saved-secrets)
- [Mail](#mail)
- [Telegram](#telegram)
- [Public addresses](#public-addresses)
- [Private workspace](#private-workspace)
- [Web build](#web-build)
- [Tests and tools](#tests-and-tools)
- [Settings operators change in the app](#settings-operators-change-in-the-app)
- [Settings that no longer have an effect](#settings-that-no-longer-have-an-effect)

For on and off switches, the host accepts `1`, `true`, `yes` and `on` as on, and `0`, `false`, `no`
and `off` as off, unless a row says otherwise.

## Turning Jobs on

| Variable | Default | Purpose |
| --- | --- | --- |
| `JOBS_ENABLED` | `auto` | `auto` runs Jobs when it was compiled in and logs a warning if it cannot open. `true` stops the server from starting when Jobs is missing or cannot open. `false` turns the subsystem off |

Jobs is only present in a server built with `-tags jobs_embedded`. See
[Injecting Jobs into LinearBits](DEVELOPMENT.md#injecting-jobs-into-linearbits). Who can use it is
decided by [feature flags](ARCHITECTURE.md#release-flags-and-access), not by the environment.

## Job Companion and reminders

| Variable | Default | Purpose |
| --- | --- | --- |
| `JOBS_MIN_EXTENSION_VERSION` | `0.9.0` | Oldest Job Companion version allowed to run AI Apply. Older versions are told to update. The default is `DefaultMinExtensionVersion` in `backend/jobs/extension_connection.go` |
| `INTERVIEW_REMINDER_MINUTES` | `1440,60` | How many minutes before an interview to remind the candidate. A comma-separated list |

## Résumé storage and parsing

| Variable | Default | Purpose |
| --- | --- | --- |
| `RESUME_OBJECT_STORAGE_PRIMARY` | off | Only `true` turns it on. It removes the database copy of an original file after its copy in S3 storage has been verified. It has no effect with local disk storage. Read [Original résumé files](ARCHITECTURE.md#original-résumé-files) before you turn it on or off |
| `RESUME_PARSER_API_URL` | loopback address of the local parser | Base URL of the Python résumé parser, including its `/api` path |
| `LINEAR_ML_GATEWAY_URL` | unset | Shared gateway for the host's Python services. Used as `<gateway>/resume/api` when `RESUME_PARSER_API_URL` is unset |
| `RESUME_PARSER_API_KEY` | unset | Bearer key for the parser. Falls back to `LINEAR_ML_API__API_KEY`, then `LINEAR_ML_API_KEY` |

File storage itself (`S3_BUCKET` and related settings) belongs to the host. See its
[deployment guide](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md).

## AI

Members connect their own AI key in **Settings → Connections**. The variables below configure the
platform's own key, which only the owner and admins can use, except for the hosted résumé drafts
described in the table.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | unset | The platform's key. Without it there is no platform AI |
| `OPENAI_BASE_URL` | OpenAI's public API | Sends the platform client to another compatible endpoint. It never redirects a member's key |
| `OPENAI_MODEL` | set in the host's `shared/llm` package | Chat model for the platform client |
| `OPENAI_EMBEDDING_MODEL` | set in the host's `shared/llm` package | Model used to embed résumé sections |
| `OPENAI_MONTHLY_CEILING_CENTS` | unset | Monthly spending ceiling for the platform key. While it is unset, spending is recorded but not limited |
| `OPENAI_KILL_SWITCH` | off | Only `true` stops platform AI calls |
| `JOBS_HOSTED_EMBEDDINGS` | `auto` | Whether the platform client embeds résumé sections. `auto` turns this off when the host's Pad ML service is configured. `true` always allows it and `false` never does. Local vectors are used when it is off |
| `JOBS_HOSTED_RESUME_DRAFTS_ENABLED` | off | Lets signed-in members without a key use platform AI for a limited number of résumé drafts, within a daily budget |
| `ACCOUNT_AI_DAILY_CEILING_CENTS` | `50` | That daily budget for each account, in cents. `0` turns these drafts off |

## Saved secrets

| Variable | Default | Purpose |
| --- | --- | --- |
| `SECRETS_ENCRYPTION_KEY` | unset | A base64 value of 32 random bytes. Encrypts AI keys, the shared portal password and employer-site passwords. Features that save a secret are unavailable without it |
| `SECRETS_ENCRYPTION_KEY_PREVIOUS` | unset | Earlier keys, so existing secrets stay readable while you rotate |

Losing the key makes saved secrets unreadable. Set the previous key before you change the active one.

## Mail

Jobs sends notifications and apply mail through the host's mail service and receives apply mail at
`POST /api/mail/inbound/webhook`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `RESEND_API_KEY` | unset | Resend key for sending and for fetching received mail. Receiving needs a key with full access |
| `RESEND_API_BASE_URL` | Resend's public API | Another compatible origin. Plain HTTP is accepted only on loopback |
| `RESEND_WEBHOOK_SECRET` | unset | Verifies the inbound webhook. Without it the webhook answers 503 |
| `CAREERS_MAIL_DOMAIN` | unset | Domain of members' apply addresses. Apply mail is off while this and `APPLY_MAIL_DOMAIN` are both unset, except on LinearBits' own sites |
| `APPLY_MAIL_DOMAIN` | unset | Older name for `CAREERS_MAIL_DOMAIN` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | port `587`, others unset | SMTP delivery. `SMTP_FROM` is the sender address, and Resend needs it too |
| `MAIL_DAILY_SEND_MAX` | unset | Ceiling on mail the host sends in a day. Unset or `0` means no ceiling. Account mail such as password resets is exempt |
| `MAIL_OPERATOR_NAME`, `MAIL_SUPPORT_EMAIL`, `MAIL_POSTAL_ADDRESS` | unset | Sender details in message footers |
| `MAIL_ASSET_BASE_URL` | `APP_URL` | Where images in messages are loaded from |

## Telegram

The [Telegram summary](ARCHITECTURE.md#telegram) is off until you set a bot token.

| Variable | Default | Purpose |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | unset | Bot credentials. Unset turns the feature off |
| `TELEGRAM_BOT_USERNAME` | unset | Used to build the link that opens the bot |
| `TELEGRAM_WEBHOOK_SECRET` | unset | Expected in the header of every webhook request |
| `TELEGRAM_API_BASE` | Telegram's public API | Points tests at a local stand-in |

## Public addresses

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_URL` | unset | Public address of the web app. Links in mail start from it |
| `API_PUBLIC_URL` | unset | Public address of the API. The host uses it for sign-in callbacks and unsubscribe links |

## Private workspace

The [private workspace](ARCHITECTURE.md#private-workspace) is an encrypted archive for one
designated owner or admin. The embedded host supports a dedicated bucket or a local development
directory. Both require the owner's verified email and a base64-encoded 32-byte key.

| Variable | Default | Purpose |
| --- | --- | --- |
| `JOBS_PRIVATE_EMAIL` | unset | The one account allowed to open it |
| `JOBS_PRIVATE_KEY` | unset | Encryption key for the archive and the private tracker |
| `JOBS_PRIVATE_LOCAL_DIR` | unset | Absolute directory for development with a loopback `APP_URL`. Leave all S3 settings for the private workspace unset |
| `JOBS_PRIVATE_S3_BUCKET` | unset | Its own bucket. It must differ from the host's `S3_BUCKET` |
| `JOBS_PRIVATE_S3_ENDPOINT` | unset | HTTPS origin without a path |
| `JOBS_PRIVATE_S3_REGION` | `auto` | Bucket region |
| `JOBS_PRIVATE_S3_ACCESS_KEY_ID`, `JOBS_PRIVATE_S3_SECRET_ACCESS_KEY` | unset | Credentials for that bucket |

For local testing, set `APP_ENV=development` and use a dedicated directory outside public web
and media roots. The host reads the encrypted objects at `private/jobs-workspace/v1/manifest`
and `private/jobs-workspace/v1/<file-id>` under that directory. The same owner checks, archive
authentication and encrypted tracker sync apply to both storage backends.

## Web build

| Variable | Default | Purpose |
| --- | --- | --- |
| `LINEARBITS_REQUIRE_JOBS_SOURCE` | off | `1` makes a host web build fail when this repository is not beside it |
| `VITE_JOB_EXTENSION_CHROME_URL`, `VITE_JOB_EXTENSION_EDGE_URL`, `VITE_JOB_EXTENSION_FIREFOX_URL`, `VITE_JOB_EXTENSION_SAFARI_URL` | unset | Job Companion store links, used when the operator settings have none |
| `VITE_ANALYSIS_DEBUG` | on in development | Shows résumé analysis details. Set `false` to hide them. Production builds never show them |

## Tests and tools

| Variable | Default | Purpose |
| --- | --- | --- |
| `TEST_DATABASE_URL` | unset | Disposable database for [integration tests](DEVELOPMENT.md#integration-tests). Tests that need it are skipped when it is unset |
| `MIGRATIONS_DIR` | the sibling host's migrations | Where test helpers find the SQL migrations |
| `WORK_SEARCH_FORMS_DIR` | unset | Folder with the blank PDFs for [work-search form tests](DEVELOPMENT.md#work-search-form-tests) |
| `UPDATE_STORE_ACCESS_BASELINE`, `UPDATE_CORE_PUBLIC_TABLES_BASELINE` | off | `1` rewrites an architecture baseline after you lower its count. See [Architecture checks](DEVELOPMENT.md#architecture-checks) |
| `BILLING_DEV_UNLOCK`, `DEV_UNLOCK_ALL` | off | Host switches that unlock paid features. `BILLING_DEV_UNLOCK` accepts `1` or `true`, and `DEV_UNLOCK_ALL` also accepts `yes`. Both are ignored outside a development server |

## Standalone server

When running `backend/cmd/server` (`jobs-server`) and `backend/cmd/migrate` (`jobs-migrate`) independently from Core Platform (see `backend/.env.example` and `backend/Dockerfile`), set:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8082` | HTTP listen port |
| `DATABASE_URL` | required | Dedicated PostgreSQL 18 DSN (`jobs,public` search path) |
| `MIGRATIONS_DIR` | embedded | Optional override for SQL migration files |
| `MIGRATIONS_APPROVED_THROUGH` | unset | Production migration approval ceiling enforced by `jobs-migrate` |
| `CORE_API_URL` / `CORE_PLATFORM_URL` | required | Core Platform private-network origin (`CORE_API_URL` takes precedence) |
| `INTERNAL_SERVICE_JWT_SECRET` | required | Shared HS256 secret (min 16 bytes) matching Core Platform |
| `SERVICE_AUTH_ISSUER` | `linear-jobs` | Service JWT issuer claim |
| `SERVICE_AUTH_AUDIENCE` | `linear-core` | Service JWT audience claim |
| `TRUST_PROXY_HEADERS` | `false` | Accepts `1`/`true`/`yes`; enables forwarded `X-Request-ID` and HTTPS HSTS behind a controlled proxy |
| `ALLOWED_ORIGINS` | unset | Comma-separated allowed browser origins for CORS/preflight |
| `LOG_FORMAT` / `LOG_LEVEL` | `json` / `info` | Structured logging format and minimum level |

## Settings operators change in the app

Some behavior is stored in the database and edited in the admin console, under **Admin → Jobs**:

- which AI providers members may connect, and how fast AI Apply may run
- Job Companion store links and search defaults

Feature flags are at `/admin/flags`. See [Release flags and access](ARCHITECTURE.md#release-flags-and-access).

## Settings that no longer have an effect

Earlier versions collected postings from employer boards and job feeds. That code was
[removed](ARCHITECTURE.md#retired-catalog-ingest). You can delete these variables from an existing
environment.

**Not read by any code here (and no longer parsed by the host):** `JOBS_INGEST_ENABLED`,
`JOBS_IT_ONLY`, `JOBS_PRIORITY_ALERTS_ENABLED`, `JOBS_PRIORITY_ALERT_SOURCES`,
`JOBS_BIGDATACLOUD_API_KEY`, `JOBS_GEOCODER`, `JOBS_GEOCODER_URL`,
`JOBS_GEOCODER_API_KEY`, `LIVE_JOB_SOURCE_TEST`, the catalog polling settings
(`JOBTRACE_AGGREGATOR_POLL_HOURS`, `JOBTRACE_EXTENSION_ENRICHMENT_COMPANY_IDS`,
`JOBTRACE_FAST_POLL_MINUTES`, `JOBTRACE_LOGO_ENRICH_HOURS`, `JOBTRACE_OBSERVATION_RETENTION_DAYS`,
`JOBTRACE_POLL_BATCH`, `JOBTRACE_POLL_HOURS`, `JOBTRACE_TIER`, `JOBTRACE_UNSEEN_EXPIRY_DAYS`),
`JOBTRACE_WRITE_COST_TEST_DATABASE_URL`, and the job feed credentials that start with
`USAJOBS_`, `ADZUNA_`, `JOOBLE_`, `REED_`, `FINDWORK_`, `SERPAPI_` and `JSEARCH_`.

Jobs no longer sends coordinates to a location service, and **Near me** is gone, so nothing needs to
replace the geocoder settings.
