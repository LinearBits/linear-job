import { Outlet } from 'react-router-dom';
import { JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
// Filter pills and their popovers (the pill's on-state and panel styles).
import '@jobs/shell/hub/shared/jobSearch.css';

/** Discover: Trends · Salaries under one section bar (search and companies live on Home). */
export function MarketLayout() {
  return (
    <JobsSectionFrame title="Discover" tabs={JOBS_SECTION_TABS.discover} width="wide">
      <Outlet />
    </JobsSectionFrame>
  );
}
