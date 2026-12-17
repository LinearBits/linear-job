import { Outlet } from 'react-router-dom';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
import '@jobs/shell/hub/shared/jobSearch.css';

/** Offer & Comp Lab: interactive calculator and static official pay bands. */
export function MarketLayout() {
  return (
    <JobsSectionFrame title="Offer & Comp Lab" width="wide">
      <Outlet />
    </JobsSectionFrame>
  );
}
