/**
 * Host seam for feature plan-access checks and upgrade prompts in Linear Jobs.
 * Isolated from `jobsHostSeam` because `featurePlanAccess` pulls in upgrade prompt UI.
 */
export { useFeaturePlanPrompt } from '../surfaces/learning/learn/premium/featurePlanAccess';
export { useFeaturePlanAccess } from '../surfaces/learning/learn/premium/featurePlanLock';
