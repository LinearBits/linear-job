/**
 * Lightweight host seam for Linear Jobs (`../linear-job/web/apps/jobs/`).
 * Exposes small hooks, navigation/appearance contexts, tour anchors, and live
 * tech-skill reads without pulling heavy panels, asset packs, or lazy pages
 * into boot or non-settings chunks.
 */
export { useLiveTechSkills } from '../content/techSkillsLive';
export { useKeyedCopyFeedback } from '../hooks/useCopyFeedback';
export { pageTitle, useDocumentTitle } from '../hooks/useDocumentTitle';
export { useEntitlements } from '../hooks/useEntitlements';
export { usePersonalizationAccess } from '../hooks/usePersonalizationAccess';
export { useOptionalPremiumUpgrade } from '../store/billing/premiumUpgradeContext';
export {
  resolveJobSearchSort,
  resolveJobSearchView,
  updateJobSearchPrefs,
  useJobSearchPrefs,
  type JobSearchSignals,
} from '../store/user-prefs/jobSearchPrefs';
export { useOptionalWorkspaceNavigation, useWorkspaceNavigation } from '../store/workspace';
export { useOptionalWorkspaceAppearance } from '../store/workspace/useWorkspace';
export { useJobSearchPrefsSync } from '../surfaces/account/settings/useJobSearchPrefsSync';
export { useAppHeaderExtraNotificationHost } from './AppHeaderContext';
export { TOUR_ANCHORS, tourAnchor } from '../surfaces/learning/learn/tour';
