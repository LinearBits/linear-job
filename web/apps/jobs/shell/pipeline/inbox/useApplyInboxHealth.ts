import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { getApplyInboxHealth } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export function useApplyInboxHealth(signedIn: boolean, retryKey: number) {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['jobs', 'apply-inbox-health', retryKey],
      queryFn: () => getApplyInboxHealth(),
      enabled: signedIn,
      staleTime: 0,
      placeholderData: keepPreviousData,
    },
    runtime.queryClient,
  );

  if (!signedIn || !query.data) {
    return {
      applyName: '',
      forwardingActive: null as boolean | null,
      sendBlock: null as 'off' | 'setup' | null,
      applyAddress: '',
    };
  }

  const health = query.data;
  const forwardingActive = Boolean(health.active && health.checks?.forwarding);
  const sendBlock: 'off' | 'setup' | null = !health.checks
    ? null
    : health.checks.outboundSender === false
      ? 'off'
      : !health.active && (health.status === 'unavailable' || !health.address)
        ? 'setup'
        : null;

  return {
    applyName: health.name ?? '',
    forwardingActive,
    sendBlock,
    applyAddress: health.address ?? '',
  };
}
