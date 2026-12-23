import { useEffect } from 'react';
import { GaugeIcon, XIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Button } from '@linearbits/shared/ui/formControls';
import { Admonition, focusRing } from '@linearbits/sdk/ui';
import { clearDailyJobLimit, useDailyJobLimit } from '@jobs/platform/api/dailyJobLimitSignal';
import { useUnlimitedJobsUpgrade } from '@jobs/hooks/useUpgradeCheckout';

/** Says the plan's daily job limit was reached, until it resets or is dismissed. */
export function DailyJobLimitNotice() {
  const runtime = useAppRuntime();
  const limit = useDailyJobLimit();
  const upgrade = useUnlimitedJobsUpgrade();
  const resetsAt = limit?.resetsAt ?? null;

  useEffect(() => {
    if (!resetsAt) return;
    const wait = new Date(resetsAt).getTime() - Date.now();
    if (!Number.isFinite(wait)) return;
    const timer = window.setTimeout(
      () => clearDailyJobLimit(runtime),
      Math.min(Math.max(wait, 0), 2 ** 31 - 1),
    );
    return () => window.clearTimeout(timer);
  }, [resetsAt, runtime]);

  if (!limit) return null;
  return (
    <Admonition
      type="warning"
      flush
      role="status"
      icon={<GaugeIcon className="size-3.5 shrink-0 self-center" aria-hidden="true" />}
      description={limit.message}
      className="shrink-0 border-b border-warn/40 px-4 py-2"
      actions={
        <div className="flex items-center gap-1.5">
          {limit.upgradable && upgrade ? (
            <Button size="sm" variant="primary" onClick={upgrade}>
              Upgrade to Pro
            </Button>
          ) : null}
          <button
            tabIndex={0}
            type="button"
            onClick={() => clearDailyJobLimit(runtime)}
            aria-label="Dismiss daily job limit"
            className={`${focusRing} grid size-6 shrink-0 place-items-center rounded text-ink3 transition hover:bg-panel2 hover:text-ink`}
          >
            <XIcon className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      }
    />
  );
}
