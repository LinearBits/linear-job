import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Skeleton } from '@linearbits/design/components';
import { JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
import type { SectionTab } from './SectionTabs';
import { InPipelineLayout } from './PipelineActions';
import { useInboxUnread } from './pipelineBadges';
import { useSchedulingAvailable } from './useSchedulingAvailable';

const PRIVATE_TABS = new Set(['inbox', 'interviews', 'scheduler']);

/** Pipeline: Tracker · Inbox · Interviews · Scheduler · Work search, one route each. */
export function PipelineLayout() {
  const { hidden } = useJobsPrivateSurface();
  const unread = useInboxUnread();
  const scheduling = useSchedulingAvailable();
  const tabs: SectionTab[] = JOBS_SECTION_TABS.pipeline
    .filter((tab) => !(hidden && PRIVATE_TABS.has(tab.id)))
    .filter((tab) => tab.id !== 'scheduler' || scheduling)
    .map((tab) =>
      tab.id === 'inbox' && unread > 0
        ? { ...tab, badge: unread, badgeLabel: `${unread} unread` }
        : tab,
    );

  return (
    <InPipelineLayout.Provider value>
      <JobsSectionFrame title="Pipeline" tabs={tabs} width="wide">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Outlet />
        </Suspense>
      </JobsSectionFrame>
    </InPipelineLayout.Provider>
  );
}
