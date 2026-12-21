# Jobs operator console

The Jobs section of the LinearBits admin area. Staff use it to see how Jobs is running and to fix what
is stuck. The host imports `JobsPlatformConsole.tsx` as `@jobs-platform/JobsPlatformConsole` and wraps it
with the admin tables, dialogs and permissions it needs.

## Tabs

| Tab          | What you can do                                                                           | Code                                                     |
| ------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Overview     | See members, employers, AI Apply, credits and mail queues, with problems first            | `JobsOverviewPanel.tsx`                                  |
| Mail         | Retry a failed notification or forward, and mark an email application as sent or not sent | `JobsOutboxPanel.tsx`                                    |
| Employers    | Approve or reject a company's domain check                                                | `JobsEmployersPanel.tsx`                                 |
| Extension    | Find and revoke Job Companion keys                                                        | `JobsExtensionPanel.tsx`                                 |
| Settings     | Set search defaults, featured roles and extension store links                             | `JobsSettingsPanel.tsx`                                  |
| AI Providers | Choose the AI providers members may connect, and set the pace of AI Apply                 | `JobsAiProvidersPanel.tsx`, `JobsAiApplyPacingPanel.tsx` |

The tab is in the URL as `?tab=`.

## How it connects

- **Host.** `host.tsx` reads the admin components and permissions through
  `@/lib/jobsPlatform/adminHost`. On the host's side,
  `../linear-bits/web/src/surfaces/platform/admin/modules/jobs/JobsWorkbench.tsx` provides them.
- **API.** `jobsAdminApi.ts`, `adminAiProvidersApi.ts` and `adminAiApplyPacingApi.ts` call the operator
  endpoints. Those are handled in `backend/jobs/admin_ops.go` and its neighbors.
- **Boundaries.** This folder must not import the host's admin app or the ERP, or use a relative path that leaves
  the folder.
  `make web-arch` checks that.

## Test a change

From the root of the repository:

```bash
npm --prefix ../linear-bits/web run test:jobs -- JobsPlatformConsole.test.tsx
make web-arch
```

`testHost.testSupport.tsx` supplies a stand-in for the host. See
[Development](../../docs/DEVELOPMENT.md) for running the full app.
