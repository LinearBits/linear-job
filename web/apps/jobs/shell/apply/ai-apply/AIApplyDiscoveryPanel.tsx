import { Link } from 'react-router-dom';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { HomeDiscover } from '@jobs/shell/dashboard/HomeDiscover';
import { useHomeDiscover } from '@jobs/shell/dashboard/useHomeDiscover';

export function AIApplyDiscoveryPanel() {
  const data = useHomeDiscover();
  return (
    <div className="grid min-w-0 gap-3">
      <nav aria-label="Role capture" className="flex flex-wrap gap-2">
        <Link to={JOBS_PATHS.search} className="jobs-btn-hue">
          Save a role
        </Link>
        <Link
          to={`${JOBS_PATHS.settings}/connections#${APPLY_CARDS.extension.id}`}
          className="jobs-btn-soft"
        >
          Job Companion
        </Link>
      </nav>
      <HomeDiscover data={data} />
    </div>
  );
}
