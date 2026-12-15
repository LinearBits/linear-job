import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { JOBS_PATHS, LEARN_LINKS } from '@jobs/jobsPaths';

/** Global market by default; empty string means all countries worldwide. */
export const JOBS_COUNTRY = '';

export interface JobsNavigation {
  goHome: () => void;
  enterResumes: () => void;
  /** Jobs Settings' AI keys card, without leaving the app. */
  openSettings: () => void;
  /** Export storage lives on the Learn Profile's Integrations card. */
  openStorageSettings: () => void;
}

/** In-module navigation for surfaces that hand callbacks to their children. */
export function useJobsNavigation(): JobsNavigation {
  const navigate = useNavigate();
  return useMemo(
    () => ({
      goHome: () => void navigate(JOBS_PATHS.home),
      enterResumes: () => void navigate(JOBS_PATHS.resumes),
      openSettings: () => void navigate(`${JOBS_PATHS.settings}#ai-keys`),
      openStorageSettings: () => window.location.assign(LEARN_LINKS.profileIntegrations()),
    }),
    [navigate],
  );
}
