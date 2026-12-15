import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';

/**
 * The Job Companion's install links and connection keys, here while AI Apply
 * is switched off; AI Apply › Setup holds them otherwise. A pairing link to
 * Setup lands here then (see `JobsModuleGate`).
 */
export function CompanionSettingsCard() {
  const extensionOn = useFeatureFlag('jobs_extension');
  const aiApplyOn = useFeatureFlag('jobs_ai_apply');
  if (!extensionOn || aiApplyOn) return null;
  return (
    <div id={APPLY_CARDS.extension.id} className="min-w-0 scroll-mt-3">
      <ExtensionPanel />
    </div>
  );
}
