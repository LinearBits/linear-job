import { Outlet } from 'react-router-dom';
// Filter pills and their popovers, shared by every Home view.
import '@jobs/shell/hub/shared/jobSearch.css';
import './home.css';

/**
 * Jobs Home: For you, Find jobs and Companies as three views of one page; the
 * header lists them. Each view keeps its own route, so deep links, saved
 * searches and `?job=` dialogs work as before.
 */
export function JobsHubLayout() {
  return (
    <div className="jobs-hub flex min-h-0 flex-1 flex-col">
      <Outlet />
    </div>
  );
}
