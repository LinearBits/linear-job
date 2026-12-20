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
  if (can('auto_apply')) return 'granted';
  if (!billing || billing.accountKey === 'anonymous') return 'locked';
  if (billing.meError || billing.meHidden) return 'unknown';
  return planPayloadUnread(billing) ? 'checking' : 'locked';
}
