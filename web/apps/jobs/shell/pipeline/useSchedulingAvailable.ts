import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useFeaturePlanAccess } from '@/surfaces/learning/learn/premium/featurePlanLock';
import { ROUTE_FLAG_GATES } from '@/lib/navigation/routeDefs';

interface SchedulingAccess {
  available: boolean;
  /** Why it is closed: the site flag is off, or the viewer's plan withholds it. */
  reason: 'flag-off' | 'plan' | null;
}

/**
 * Whether the scheduler is open to this viewer — the same answer Learn's
 * `/calendly` route gives: the flag, then plan access, which stays open while
 * Free still grants a booking link and while the plan is loading (no wall
 * flashes for a subscriber on a cold load).
 */
export function useSchedulingAccess(): SchedulingAccess {
  const gate = useFeatureGate();
  const { open } = useFeaturePlanAccess('scheduling');
  if (!gate(ROUTE_FLAG_GATES.interviews.keys)) return { available: false, reason: 'flag-off' };
  if (!open) return { available: false, reason: 'plan' };
  return { available: true, reason: null };
}

export function useSchedulingAvailable(): boolean {
  return useSchedulingAccess().available;
}
