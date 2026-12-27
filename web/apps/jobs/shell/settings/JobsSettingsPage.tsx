import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useResolvedPath } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsSettingsWorkspace } from './JobsSettingsWorkspace';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from './settingsPaths';
import { SettingsHubPage } from './pages/SettingsHubPage';
import { SettingsIndexPage } from './pages/SettingsIndexPage';
import { FeatureConfigurationPage } from './pages/FeatureConfigurationPage';
import { SearchSettingsPage } from './pages/SearchSettingsPage';
import { PipelineInboxSettingsPage } from './pages/PipelineInboxSettingsPage';
import { NotificationsSettingsPage } from './pages/NotificationsSettingsPage';
import { DisplayPreferencesPage } from './pages/DisplayPreferencesPage';

const DataPrivacySettingsPage = lazy(() =>
  import('./pages/DataPrivacySettingsPage').then((m) => ({ default: m.DataPrivacySettingsPage })),
);

const GettingStartedSettingsPage = lazy(() =>
  import('./pages/GettingStartedSettingsPage').then((m) => ({
    default: m.GettingStartedSettingsPage,
  })),
);
const MatchingSettingsPage = lazy(() =>
  import('./pages/MatchingSettingsPage').then((m) => ({ default: m.MatchingSettingsPage })),
);
const AIApplySettingsPage = lazy(() =>
  import('./pages/AIApplySettingsPage').then((m) => ({ default: m.AIApplySettingsPage })),
);
const ConnectionsSettingsPage = lazy(() =>
  import('./pages/ConnectionsSettingsPage').then((m) => ({ default: m.ConnectionsSettingsPage })),
);

const P = JOBS_SETTINGS_SUBPATHS;

function LazySlot({ children }: { readonly children: React.ReactNode }) {
  return <Suspense fallback={<JobsPageFallback label="Loading settings…" />}>{children}</Suspense>;
}

/**
 * `/jobs/settings/*`: ERP-style Settings Workspace entry.
 * Works both nested under `<Route path="settings/*" />` in `JobsApp` and
 * mounted directly inside a `<MemoryRouter initialEntries={['/jobs/settings...']}>`.
 */
export function JobsSettingsPage() {
  const basePath = useResolvedPath('.').pathname.replace(/\/+$/, '');
  const isNested =
    basePath === JOBS_PATHS.settings || basePath.startsWith(`${JOBS_PATHS.settings}/`);

  const childRoutes = (
    <>
      <Route index element={<SettingsHubPage />} />
      <Route path={P.all} element={<SettingsIndexPage />} />
      <Route
        path={P.gettingStarted}
        element={
          <LazySlot>
            <GettingStartedSettingsPage />
          </LazySlot>
        }
      />
      <Route path={P.features} element={<FeatureConfigurationPage />} />
      <Route path={`${P.features}/:featureId`} element={<FeatureConfigurationPage />} />
      <Route path={P.search} element={<SearchSettingsPage />} />
      <Route
        path={P.matching}
        element={
          <LazySlot>
            <MatchingSettingsPage />
          </LazySlot>
        }
      />
      <Route path={P.pipeline} element={<PipelineInboxSettingsPage />} />
      <Route
        path={P.aiApply}
        element={
          <LazySlot>
            <AIApplySettingsPage />
          </LazySlot>
        }
      />
      <Route path={P.notifications} element={<NotificationsSettingsPage />} />
      <Route
        path={P.connections}
        element={
          <LazySlot>
            <ConnectionsSettingsPage />
          </LazySlot>
        }
      />
      <Route path={P.preferences} element={<DisplayPreferencesPage />} />
      <Route
        path={P.data}
        element={
          <LazySlot>
            <DataPrivacySettingsPage />
          </LazySlot>
        }
      />
      <Route path="*" element={<Navigate to={jobsSettingsPath('')} replace />} />
    </>
  );

  return (
    <Routes>
      {isNested ? (
        <Route element={<JobsSettingsWorkspace />}>{childRoutes}</Route>
      ) : (
        <Route path={JOBS_PATHS.settings} element={<JobsSettingsWorkspace />}>
          {childRoutes}
        </Route>
      )}
    </Routes>
  );
}
