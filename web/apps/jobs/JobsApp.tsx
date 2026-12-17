import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { registerJobsGuestMigrator } from '@jobs/shell/guestPersistence/jobsGuestMigrator';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { PrivateSurfaceNotice, type PrivateSurface } from '@jobs/components/PrivateSurfaceNotice';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { JobsPageFallback } from '@jobs/shell/layout/JobsLayout';
import { JobsModuleGate } from '@jobs/shell/layout/JobsModuleGate';
import { JobsRootLayout } from '@jobs/shell/onboarding/JobsRootLayout';
import { ResumeParserRoot } from '@jobs/shell/resume-parser/ResumeParserRoot';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { JobsHubLayout } from '@jobs/shell/dashboard/JobsHubLayout';
import { JobsRedirect } from '@jobs/shell/layout/JobsRedirect';
import './styles/jobs.css';
import './styles/jobs-design.css';
import './styles/jobs-command.css';

// Guest pipeline, résumés, letters, and answers move to the account through
// Learn's app-wide sign-in migration once this module has loaded.
registerJobsGuestMigrator();

const ApplicationsPage = lazy(() =>
  import('@jobs/shell/pipeline').then((m) => ({ default: m.ApplicationsPage })),
);
const InboxPage = lazy(() =>
  import('@jobs/shell/pipeline').then((m) => ({ default: m.InboxPage })),
);
const InterviewsHubPage = lazy(() =>
  import('@jobs/shell/pipeline').then((m) => ({ default: m.InterviewsHubPage })),
);
const NetworkCrmPage = lazy(() =>
  import('@jobs/shell/pipeline').then((m) => ({ default: m.NetworkCrmPage })),
);
const PipelineLayout = lazy(() =>
  import('@jobs/shell/pipeline').then((m) => ({ default: m.PipelineLayout })),
);
const AIApplyPage = lazy(() =>
  import('@jobs/shell/apply').then((m) => ({ default: m.AIApplyPage })),
);
const ApplyKitLayout = lazy(() =>
  import('@jobs/shell/apply').then((m) => ({ default: m.ApplyKitLayout })),
);
const WritingKitHubPage = lazy(() =>
  import('@jobs/shell/apply').then((m) => ({ default: m.WritingKitHubPage })),
);
const JobsSearchRoute = lazy(() =>
  import('@jobs/shell/hub/job-search/JobsSearchRoute').then((m) => ({
    default: m.JobsSearchRoute,
  })),
);
const EmployerRoute = lazy(() =>
  import('@jobs/shell/employer/EmployerRoute').then((m) => ({ default: m.EmployerRoute })),
);

const JobsHome = lazy(() =>
  import('@jobs/shell/dashboard/JobsHome').then((m) => ({ default: m.JobsHome })),
);
const WorkSearchPage = lazy(() =>
  import('@jobs/shell/hub/workSearch/WorkSearchPage').then((m) => ({ default: m.WorkSearchPage })),
);
const JobsSettingsPage = lazy(() =>
  import('@jobs/shell/settings/JobsSettingsPage').then((m) => ({ default: m.JobsSettingsPage })),
);
const PrivateWorkspace = lazy(() => import('@jobs/shell/privateWorkspace/PrivateWorkspace'));
const ConnectAppPage = lazy(() =>
  import('@jobs/shell/settings/ConnectAppPage').then((m) => ({ default: m.ConnectAppPage })),
);
const GetStartedPage = lazy(() =>
  import('@jobs/shell/onboarding/GetStartedPage').then((m) => ({ default: m.GetStartedPage })),
);
const JobsOverviewPage = lazy(() =>
  import('@jobs/shell/onboarding/JobsOverviewPage').then((m) => ({ default: m.JobsOverviewPage })),
);
const ResumesPage = lazy(() =>
  import('@jobs/shell/resumes/ResumesPage').then((m) => ({ default: m.ResumesPage })),
);
const ResumeParserPage = lazy(() => import('@jobs/shell/resume-parser/pages/ParserPage'));
const ResumeTemplatesPage = lazy(() => import('@jobs/shell/resume-parser/pages/TemplatesPage'));
const MarketLayout = lazy(() =>
  import('@jobs/shell/market').then((m) => ({ default: m.MarketLayout })),
);
const MarketHubPage = lazy(() =>
  import('@jobs/shell/market').then((m) => ({ default: m.MarketHubPage })),
);
const CompaniesPage = lazy(() =>
  import('@jobs/shell/market').then((m) => ({ default: m.CompaniesPage })),
);

/** A Jobs address with no page: say so, with the way back. */
function JobsNotFound() {
  const { pathname } = useLocation();
  return (
    <JobsScrollFrame className="bg-studio">
      <div className="grid flex-1 place-items-center p-6">
        <div role="status" className="rounded-lg border border-border-default bg-surface-100 px-6 py-4">
          <h1 className="sr-only">Page not found</h1>
          <JobsEmptyState
            art="search"
            title="This Jobs page doesn’t exist"
            hint={
              <>
                Nothing lives at <span className="break-all font-medium">{pathname}</span>. The link
                may be old or mistyped.
              </>
            }
            actions={
              <>
                <Link to={JOBS_PATHS.home} className="jobs-btn-hue">
                  Go to Jobs Home
                </Link>
                <Link to={JOBS_PATHS.search} className="jobs-btn-soft">
                  Find jobs
                </Link>
              </>
            }
          />
        </div>
      </div>
    </JobsScrollFrame>
  );
}

/** Home › Companies: the employer directory in Home's scrolling frame. */
function CompaniesRoute() {
  return (
    <JobsScrollFrame width="wide">
      <CompaniesPage />
    </JobsScrollFrame>
  );
}

/** A member's private surface; an impersonating admin sees a notice instead. */
function PrivateRoute({ surface, children }: { surface: PrivateSurface; children: ReactNode }) {
  const { hidden } = useJobsPrivateSurface();
  return hidden ? <PrivateSurfaceNotice surface={surface} /> : <>{children}</>;
}

/** Writing Kit pages: answers, letters, templates and kits share one hub. */
function WritingKitRoute() {
  return (
    <JobsModuleGate flag="jobs_writing_kit">
      <WritingKitHubPage />
    </JobsModuleGate>
  );
}

/** Route table mounted under `/jobs` inside the app router. */
export function JobsRoutes() {
  return (
    <Routes>
      <Route path="/jobs/overview" element={<JobsOverviewPage />} />
      <Route path="/jobs" element={<JobsRootLayout />}>
        <Route element={<JobsHubLayout />}>
          <Route index element={<JobsHome />} />
          <Route path="search" element={<JobsSearchRoute />} />
          <Route path="companies" element={<CompaniesRoute />} />
        </Route>
        <Route path="pipeline" element={<PipelineLayout />}>
          <Route index element={<ApplicationsPage />} />
          <Route
            path="inbox"
            element={
              <JobsModuleGate flag="jobs_inbox">
                <PrivateRoute surface="inbox">
                  <InboxPage />
                </PrivateRoute>
              </JobsModuleGate>
            }
          />
          <Route
            path="interviews"
            element={
              <JobsModuleGate flag="jobs_interviews">
                <PrivateRoute surface="interviews">
                  <InterviewsHubPage />
                </PrivateRoute>
              </JobsModuleGate>
            }
          />
          <Route
            path="interviews/mock/:mockId?"
            element={
              <JobsModuleGate flag="jobs_interviews">
                <PrivateRoute surface="interviews">
                  <InterviewsHubPage />
                </PrivateRoute>
              </JobsModuleGate>
            }
          />
          <Route
            path="scheduler"
            element={
              <JobsModuleGate flag="jobs_interviews">
                <PrivateRoute surface="scheduler">
                  <InterviewsHubPage />
                </PrivateRoute>
              </JobsModuleGate>
            }
          />
          <Route path="network" element={<NetworkCrmPage />} />
        </Route>
        <Route
          path="resumes"
          element={
            <JobsModuleGate flag="jobs_resumes">
              <ResumesPage />
            </JobsModuleGate>
          }
        />
        <Route
          path="resume-parser"
          element={
            <ResumeParserRoot>
              <ResumeParserPage />
            </ResumeParserRoot>
          }
        />
        <Route
          path="resume-parser/templates"
          element={
            <ResumeParserRoot>
              <ResumeTemplatesPage />
            </ResumeParserRoot>
          }
        />
        <Route path="cover-letters" element={<JobsRedirect to={JOBS_PATHS.applyCoverLetters} />} />
        <Route path="interviews" element={<JobsRedirect to={JOBS_PATHS.interviews} />} />
        <Route path="apply" element={<ApplyKitLayout />}>
          <Route index element={<JobsRedirect to={JOBS_PATHS.applyAI} />} />
          <Route
            path="ai"
            element={
              <JobsModuleGate flag="jobs_ai_apply">
                <PrivateRoute surface="aiApply">
                  <AIApplyPage />
                </PrivateRoute>
              </JobsModuleGate>
            }
          />
          <Route path="profile" element={<WritingKitRoute />} />
          <Route path="cover-letters" element={<WritingKitRoute />} />
          <Route path="templates" element={<WritingKitRoute />} />
          <Route path="kits" element={<WritingKitRoute />} />
        </Route>
        <Route
          path="market"
          element={
            <JobsModuleGate flag="jobs_market">
              <MarketLayout />
            </JobsModuleGate>
          }
        >
          <Route index element={<MarketHubPage />} />
          <Route path="salaries" element={<MarketHubPage />} />
        </Route>
        <Route path="settings/*" element={<JobsSettingsPage />} />
        <Route path="private-workspace" element={<PrivateWorkspace />} />
        <Route path="get-started" element={<GetStartedPage />} />
        <Route
          path="connect"
          element={
            <JobsModuleGate flag="jobs_connectors">
              <ConnectAppPage />
            </JobsModuleGate>
          }
        />
        <Route
          path="employer/:view?"
          element={
            <JobsModuleGate flag="jobs_hiring">
              <EmployerRoute />
            </JobsModuleGate>
          }
        />
        <Route element={<PipelineLayout />}>
          <Route path="work-search" element={<WorkSearchPage />} />
        </Route>
        <Route path="*" element={<JobsNotFound />} />
      </Route>
    </Routes>
  );
}

/**
 * The `/jobs` route subtree, rendered directly inside the app router (or a
 * `MemoryRouter` in unit tests).
 */
export function JobsAppBody() {
  return (
    <Suspense fallback={<JobsPageFallback />}>
      <JobsRoutes />
    </Suspense>
  );
}

/** The `/jobs` route entry. */
export function JobsApp() {
  return <JobsAppBody />;
}
