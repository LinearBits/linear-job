import { useEffect, useState } from 'react';
import { getApplyInboxHealth } from '@jobs/shell/hub/auto-apply/autoApplyApi';

export function useApplyInboxHealth(signedIn: boolean, retryKey: number) {
  const [applyName, setApplyName] = useState('');
  const [forwardingActive, setForwardingActive] = useState<boolean | null>(null);
  const [sendBlock, setSendBlock] = useState<'off' | 'setup' | null>(null);
  const [applyAddress, setApplyAddress] = useState('');

  useEffect(() => {
    if (!signedIn) {
      setForwardingActive(null);
      return;
    }
    let alive = true;
    getApplyInboxHealth()
      .then((health) => {
        if (alive) {
          setForwardingActive(health ? Boolean(health.active && health.checks?.forwarding) : null);
          setSendBlock(
            !health || !health.checks
              ? null
              : health.checks.outboundSender === false
                ? 'off'
                : !health.active && (health.status === 'unavailable' || !health.address)
                  ? 'setup'
                  : null,
          );
          if (health?.address) setApplyAddress(health.address);
          setApplyName(health?.name ?? '');
        }
      })
      .catch(() => {
        if (alive) {
          setForwardingActive(null);
          setSendBlock(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [signedIn, retryKey]);

  return { applyName, forwardingActive, sendBlock, applyAddress };
}
