import { lazy, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/platform/session/authContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsRedirect } from '@jobs/shell/layout/JobsRedirect';
import type { EmployerWorkspaceRoute } from './types';

const EmployerWorkspace = lazy(() =>
  import('./EmployerWorkspace').then((m) => ({
    default: m.EmployerWorkspace,
  })),
);
const EmployerSignInGate = lazy(() =>
  import('./EmployerSignInGate').then((m) => ({
    default: m.EmployerSignInGate,
  })),
);

const EMPLOYER_ROUTES = {
  dashboard: true,
  jobs: true,
  candidates: true,
  inbox: true,
  settings: true,
} satisfies Record<EmployerWorkspaceRoute, true>;

function isEmployerRoute(route: string): route is EmployerWorkspaceRoute {
  return Object.hasOwn(EMPLOYER_ROUTES, route);
}

export function EmployerRoute() {
  const { view = 'dashboard' } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { loading, isAnonymous } = useAuth();
  const organizationId = searchParams.get('org');
  const organizationIdRef = useRef(organizationId);

  useEffect(() => {
    organizationIdRef.current = organizationId;
  }, [organizationId]);

  if (!isEmployerRoute(view)) return <JobsRedirect to={JOBS_PATHS.employer} />;
  if (loading) return <JobsPageFallback label="Loading hiring workspace…" />;
  if (isAnonymous) return <EmployerSignInGate />;

  return (
    <EmployerWorkspace
      route={view}
      organizationId={organizationId}
      initialInboxThreadId={searchParams.get('thread')}
      initialApplicantId={searchParams.get('applicant')}
      onRouteChange={(next) => {
        const nextParams = new URLSearchParams(searchParams);
        const switchedOrg =
          organizationIdRef.current && organizationIdRef.current !== searchParams.get('org');
        if (organizationIdRef.current) nextParams.set('org', organizationIdRef.current);
        else nextParams.delete('org');
        if (switchedOrg) {
          nextParams.delete('thread');
          nextParams.delete('applicant');
        }
        const nextSearch = nextParams.toString();
        void navigate({
          pathname: next === 'dashboard' ? JOBS_PATHS.employer : `${JOBS_PATHS.employer}/${next}`,
          search: nextSearch ? `?${nextSearch}` : '',
        });
      }}
      onOrganizationChange={(nextOrganizationId) => {
        organizationIdRef.current = nextOrganizationId;
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.set('org', nextOrganizationId);
            next.delete('thread');
            next.delete('applicant');
            return next;
          },
          { replace: true },
        );
      }}
      onInboxThreadOpened={(threadId) =>
        setSearchParams(
          (previous) => {
            if (previous.get('thread') !== threadId) return previous;
            const next = new URLSearchParams(previous);
            next.delete('thread');
            return next;
          },
          { replace: true },
        )
      }
      onApplicantOpened={(applicantId) =>
        setSearchParams(
          (previous) => {
            if (previous.get('applicant')?.trim() !== applicantId) return previous;
            const next = new URLSearchParams(previous);
            next.delete('applicant');
            return next;
          },
          { replace: true },
        )
      }
      onWorkspaceChange={() => void navigate(JOBS_PATHS.home)}
    />
  );
}
