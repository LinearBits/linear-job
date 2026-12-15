import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { JOBS_MODULE_NAMES, type JobsModuleFlag } from '@jobs/lib/jobsModules';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { JobsScrollFrame } from './JobsSectionFrame';

/** The page a switched-off module shows in place of its own. */
function JobsModuleOff({ flag }: { flag: JobsModuleFlag }) {
  const name = JOBS_MODULE_NAMES[flag];
  return (
    <JobsScrollFrame>
      <div className="grid flex-1 place-items-center p-6">
        <div role="status">
          <h1 className="sr-only">{name} is switched off</h1>
          <JobsEmptyState
            art="search"
            title={`${name} is switched off for now`}
            hint="This part of Jobs is paused. Search, companies and your tracker work as usual."
            actions={
              <>
                <Link to={JOBS_PATHS.home} className="jobs-btn-hue">
                  Go to Jobs Home
                </Link>
                <Link to={JOBS_PATHS.pipeline} className="jobs-btn-soft">
                  Open your tracker
                </Link>
              </>
            }
          />
        </div>
      </div>
    </JobsScrollFrame>
  );
}

/** Renders `children` while the module's flag is on, a "switched off" page otherwise. */
export function JobsModuleGate({ flag, children }: { flag: JobsModuleFlag; children: ReactNode }) {
  const on = useFeatureFlag(flag);
  const extensionOn = useFeatureFlag('jobs_extension');
  const { search, hash } = useLocation();
  if (on) return children;
  // Pairing links name AI Apply › Setup; with AI Apply off, Settings holds the Companion.
  if (flag === 'jobs_ai_apply' && extensionOn && hash === `#${APPLY_CARDS.extension.id}`) {
    return <Navigate to={`${JOBS_PATHS.settings}${search}${hash}`} replace />;
  }
  return <JobsModuleOff flag={flag} />;
}
