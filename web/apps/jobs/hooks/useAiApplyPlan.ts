import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { getJobsFeatureState } from '@jobs/platform/api/jobsFeatureAccess';
import { useOptionalEntitlements } from '@linearbits/shared/billing/EntitlementsProvider';
import { planPayloadUnread } from '@linearbits/shared/billing/helpers';

/** Only `locked` is a plan without AI Apply; `checking` and `unknown` are no answer yet. */
export type AiApplyPlan = 'granted' | 'locked' | 'checking' | 'unknown';

/**
 * Whether the signed-in account's plan includes AI Apply, from the caller's
 * `useEntitlements().can`. Show "Pro" and open checkout only when `locked`: in
 * the other states the server decides when the member acts.
 */
export function useAiApplyPlan(can: (feature: 'auto_apply') => boolean): AiApplyPlan {
  const billing = useOptionalEntitlements();
  const { queryClient } = useAppRuntime();
  const granted = can('auto_apply');
  const checkTrial =
    !granted &&
    !!billing &&
    billing.accountKey !== 'anonymous' &&
    !billing.meError &&
    !billing.meHidden &&
    !planPayloadUnread(billing);
  const access = useQuery(
    {
      queryKey: ['jobs', 'ai-apply-access', billing?.accountKey],
      queryFn: () => getJobsFeatureState('auto_apply'),
      enabled: checkTrial,
      staleTime: 30_000,
    },
    queryClient,
  );
  if (granted || (checkTrial && access.data === 'granted')) return 'granted';
  if (!billing || billing.accountKey === 'anonymous') return 'locked';
  if (billing.meError || billing.meHidden) return 'unknown';
  if (planPayloadUnread(billing) || access.isPending) return 'checking';
  return access.isError || access.data === null ? 'unknown' : 'locked';
}
