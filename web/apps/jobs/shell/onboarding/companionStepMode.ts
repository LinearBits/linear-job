import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useCompanionBrowser } from '@jobs/shell/hub/shared/extensionStoreLinks';
import type { CompanionStepMode } from './onboardingApi';

/** The Job Companion's content script marks every Linear Jobs page it runs on. */
function companionInstalledHere(): boolean {
  return (
    typeof document !== 'undefined' &&
    Boolean(document.documentElement?.dataset?.linearJobCompanion)
  );
}

/**
 * How setup counts the Companion step here: required where this browser runs
 * (or can run) the Job Companion, optional (never holding up "all set") on
 * Firefox, Safari and phones, which get the bookmarklet and Email Apply instead,
 * hidden when the extension is switched off for this site.
 */
export function useCompanionStepMode(): CompanionStepMode {
  const extensionOn = useFeatureFlag('jobs_extension');
  const browser = useCompanionBrowser();
  if (!extensionOn) return 'hidden';
  return companionInstalledHere() || browser === 'supported' ? 'required' : 'optional';
}
