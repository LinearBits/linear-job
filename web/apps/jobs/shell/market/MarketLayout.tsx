import { Outlet } from 'react-router-dom';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
// Filter pills and their popovers (the pill's on-state and panel styles).
import '@jobs/shell/hub/shared/jobSearch.css';

/** Discover: Trends and Salaries under one frame; the header lists them. */
export function MarketLayout() {
  return (
    <JobsSectionFrame title="Discover" width="wide">
      <Outlet />
    </JobsSectionFrame>
  );
}
