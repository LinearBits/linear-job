import { Outlet } from 'react-router-dom';
import { JobsSectionFrame } from '@jobs/shell/layout/JobsSectionFrame';
import '@jobs/shell/hub/shared/jobSearch.css';

/** Salaries & offers: interactive calculator and static official pay bands. */
export function MarketLayout() {
  return (
    <JobsSectionFrame title="Salaries & offers" width="wide">
      <Outlet />
    </JobsSectionFrame>
  );
}
