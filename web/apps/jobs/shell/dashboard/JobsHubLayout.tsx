import { Outlet } from 'react-router-dom';
import { JOBS_SECTION_TABS } from '@jobs/jobsPaths';
import { SectionTabs } from '@jobs/shell/pipeline/SectionTabs';
// Filter pills and their popovers, shared by every Home view.
import '@jobs/shell/hub/shared/jobSearch.css';
import './home.css';

/**
 * Jobs Home: For you (the search hero over your week), Find jobs (the board)
 * and Companies (the directory) as three views of one page under one slim
 * view bar. Each view keeps its own route, so deep links, saved searches and
 * `?job=` dialogs work as before.
 */
export function JobsHubLayout() {
  return (
    <div className="jobs-hub flex min-h-0 flex-1 flex-col">
      <div className="jobs-hub-bar">
        <SectionTabs tabs={JOBS_SECTION_TABS.home} label="Home views" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <Outlet />
      </div>
    </div>
  );
}
