import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configureExtensionStorageTarget } from '@linearbits/shell-kit/persistence/moduleState';
import { publicAppUrl } from '@linearbits/shared/api/config';
import { AppHeaderProvider } from '@linearbits/shell-kit/chrome/AppHeaderContext';
import { AppConfirmDialogHost } from '@linearbits/shell-kit/chrome/AppConfirmDialogHost';
import { ToastProvider } from '@linearbits/shell-kit/chrome/ToastProvider';
import { StandaloneSiteConfigProvider as SiteConfigProvider } from '@linearbits/shell-kit/config/siteConfigContext';
import {
  createAppRuntime,
  registerQueryRuntime,
} from '@linearbits/shell-kit/runtime/createAppRuntime';
import { RuntimeProvider } from '@linearbits/shell-kit/runtime/RuntimeContext';
import { useProductTheme } from '@linearbits/shell-kit/config/productTheme';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_SITE_CONFIG } from './lib/siteConfig';
import {
  jobsPublicSubpath,
  pagePath,
  registerRouterNavigate,
  sanitizeNavigationTarget,
} from './lib/navigation/appRoute';
import { StandaloneAuthProvider } from './StandaloneAuth';
import {
  WorkspaceAppearanceContext,
  WorkspaceNavigationContext,
  type WorkspaceAppearanceCtx,
  type WorkspaceNavigationCtx,
} from './store/workspace/useWorkspace';
import { JobsApp } from '../apps/jobs/JobsApp';
import { JobsPublicPage } from '../apps/jobs/shell/legal/JobsPublicPage';

export { StandaloneAuthProvider };

const standaloneQueryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

registerQueryRuntime({
  createClient: () => standaloneQueryClient,
  Provider: QueryClientProvider,
});

export function WorkspaceContextBridge({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  useEffect(
    () =>
      registerRouterNavigate((url, opts) => {
        void navigate(url, opts?.replace ? { replace: true } : undefined);
      }),
    [navigate],
  );
  const theme = useProductTheme();
  const appearance = useMemo<WorkspaceAppearanceCtx>(
    () => ({ theme, density: 'compact', palette: 'default' }),
    [theme],
  );
  const coreBase = publicAppUrl().replace(/\/+$/, '');
  const navigation = useMemo<WorkspaceNavigationCtx>(
    () => ({
      enterLearn: (tab) => {
        const hash = typeof tab === 'string' && tab ? `#${tab}` : '';
        window.location.assign(`${coreBase}${pagePath('learn')}${hash}`);
      },
      openProblem: (id) => {
        window.location.assign(`${coreBase}${pagePath('learn')}?item=${encodeURIComponent(id)}`);
      },
      enterProfile: (hash) => {
        const h = hash ? `#${hash.replace(/^#/, '')}` : '';
        window.location.assign(`${coreBase}${pagePath('profile')}${h}`);
      },
      enterPricing: () => {
        window.location.assign(`${coreBase}${pagePath('pricing')}`);
      },
      enterInterviews: () => {
        window.location.assign(`${coreBase}${pagePath('interviews')}`);
      },
      navigateToAppUrl: (url, opts) => {
        const safeTarget = sanitizeNavigationTarget(url, coreBase);
        if (!safeTarget) return false;
        if (safeTarget.kind === 'jobs') {
          void navigate(safeTarget.path, opts?.replace ? { replace: true } : undefined);
          return true;
        }
        window.location.assign(safeTarget.url);
        return true;
      },
    }),
    [coreBase, navigate],
  );

  return (
    <WorkspaceAppearanceContext.Provider value={appearance}>
      <WorkspaceNavigationContext.Provider value={navigation}>
        {children}
      </WorkspaceNavigationContext.Provider>
    </WorkspaceAppearanceContext.Provider>
  );
}

function JobsRouteSwitch() {
  const { pathname } = useLocation();
  if (!pathname.startsWith('/jobs')) {
    return <Navigate to="/jobs" replace />;
  }
  const publicSubpath = jobsPublicSubpath(pathname);
  if (publicSubpath) {
    return <JobsPublicPage subpath={publicSubpath} />;
  }
  return <JobsApp />;
}

export function StandaloneRoot() {
  const [runtime] = useState(() => createAppRuntime());

  useEffect(() => {
    configureExtensionStorageTarget({ scope: 'core' });
  }, []);

  return (
    <RuntimeProvider runtime={runtime}>
      <QueryClientProvider client={standaloneQueryClient}>
        <ToastProvider>
          <SiteConfigProvider scope="jobs" defaults={DEFAULT_SITE_CONFIG}>
            <StandaloneAuthProvider>
              <AppHeaderProvider>
                <BrowserRouter>
                  <WorkspaceContextBridge>
                    <AppConfirmDialogHost />
                    <Routes>
                      <Route path="*" element={<JobsRouteSwitch />} />
                    </Routes>
                  </WorkspaceContextBridge>
                </BrowserRouter>
              </AppHeaderProvider>
            </StandaloneAuthProvider>
          </SiteConfigProvider>
        </ToastProvider>
      </QueryClientProvider>
    </RuntimeProvider>
  );
}
