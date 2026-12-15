import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Skeleton } from '@linearbits/design/components';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { InPipelineLayout } from './PipelineActions';

/** Pipeline: each page (Applications, Inbox, Interviews…) under one frame; the header lists them. */
export function PipelineLayout() {
  return (
    <InPipelineLayout.Provider value>
      <JobsSectionFrame title="Pipeline" width="wide">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Outlet />
        </Suspense>
      </JobsSectionFrame>
    </InPipelineLayout.Provider>
  );
}
