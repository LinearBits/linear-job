import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2Icon } from 'lucide-react';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useScrollToHashCard } from '@jobs/shell/apply/ApplyCard';
import { AccountsCard, IdentityCard } from '@jobs/shell/apply/ai-apply/AIApplySetupPanel';
import { getPortalIdentity, type PortalIdentityOverview } from './portalIdentityApi';

/**
 * Shared employer-portal identity (apply email, username, encrypted shared
 * password) and saved per-site logins on `/jobs/settings/pipeline`.
 * Available to every signed-in account, independent of AI Apply entitlement.
 */
export function PortalIdentitySettingsSection({ onSettled }: { onSettled?: () => void } = {}) {
  const [data, setData] = useState<PortalIdentityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await getPortalIdentity(controller.signal);
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      setData(next);
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not load portal login details.');
    } finally {
      if (!controller.signal.aborted && requestId === requestIdRef.current) {
        setLoading(false);
        onSettled?.();
      }
    }
  }, [onSettled]);

  useEffect(() => {
    void load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  useScrollToHashCard(Boolean(data));

  if (loading && !data) {
    return (
      <p role="status" className="inline-flex items-center gap-2 text-xs text-ink3">
        <Loader2Icon className="size-4 animate-spin" aria-hidden />
        Loading portal login details…
      </p>
    );
  }

  if (error && !data) {
    return <JobsInlineError message={error} onRetry={() => void load()} />;
  }

  if (!data) return null;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {error ? <JobsInlineError message={error} onRetry={() => void load()} /> : null}
      <IdentityCard
        overview={{ identity: data.identity, accountSites: data.accountSites }}
        onChanged={() => void load()}
      />
      <AccountsCard
        accounts={data.accounts}
        hasSharedPassword={Boolean(
          data.identity.hasCustomPassword && !data.identity.sharedPasswordWeak,
        )}
        secretsReady={data.identity.secretsReady}
        onChanged={() => void load()}
      />
    </div>
  );
}
