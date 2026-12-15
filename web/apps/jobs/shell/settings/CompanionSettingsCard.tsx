import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';

/**
 * The Job Companion's install links and connection keys, here while AI Apply
 * is switched off; AI Apply › Setup holds them otherwise. A pairing link to
 * Setup lands here then (see `JobsModuleGate`).
 */
export function useCompanionSettingsVisible() {
  const extensionOn = useFeatureFlag('jobs_extension');
  const aiApplyOn = useFeatureFlag('jobs_ai_apply');
  return extensionOn && !aiApplyOn;
}

export function CompanionSettingsCard() {
  const visible = useCompanionSettingsVisible();
  if (!visible) return null;
  return (
    <div id={APPLY_CARDS.extension.id} tabIndex={-1} className="min-w-0 scroll-mt-20">
      <ExtensionPanel />
    </div>
  );
}
