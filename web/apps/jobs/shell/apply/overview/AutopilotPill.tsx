import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { BotIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import {
  getAutopilotStatus,
  setAutopilot,
  type AutopilotStatus,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';

const AUTOPILOT_POLL_MS = 15_000;
const AUTOPILOT_QUERY_KEY = ['jobs', 'apply', 'autopilot-status'] as const;

/** The single toggle offered: pause a live run, or (re-)enable a stopped one. */
function autopilotAction(status: AutopilotStatus): { kind: 'pause' | 'resume'; label: string } {
  if (status.enabled || status.run.state === 'running') return { kind: 'pause', label: 'Pause' };
  if (status.run.state === 'paused') return { kind: 'resume', label: 'Resume' };
  return { kind: 'resume', label: 'Enable' };
}

/**
 * `paused` is checked before `enabled` because pause writes the in-memory flag
 * and `autopilot_enabled=false` together — "Paused" is the truthful reading of
 * that pair, and "Off" is only correct once the flag is gone.
 */
function statusLabel(status: AutopilotStatus): {
  label: string;
  tone: 'good' | 'warn' | 'bad' | 'idle';
  live: boolean;
} {
  if (status.run.state === 'failed') return { label: 'Failed', tone: 'bad', live: false };
  if (status.run.state === 'paused') return { label: 'Paused', tone: 'warn', live: false };
  if (status.run.state === 'running') return { label: 'Finding jobs', tone: 'good', live: true };
  if (status.enabled) return { label: 'On', tone: 'good', live: false };
  return { label: 'Off', tone: 'idle', live: false };
}

const TONE_DOT = {
  good: 'bg-good',
  warn: 'bg-warn',
  bad: 'bg-bad',
  idle: 'bg-ink3',
} as const;

/**
 * The review autopilot (it deals fresh matches into the deck) as one pill with
 * a popover: live state, last run, and Pause / Resume. Polls on a stable 15 s
 * timer while the tab is visible.
 */
export function AutopilotPill() {
  const { queryClient } = useAppRuntime();
  const [mutating, setMutating] = useState(false);
  const [actionError, setActionError] = useState(false);
  const actionPending = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const query = useQuery<AutopilotStatus>(
    {
      queryKey: AUTOPILOT_QUERY_KEY,
      staleTime: 0,
      refetchInterval: AUTOPILOT_POLL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
      queryFn: async ({ signal }) => {
        const next = await getAutopilotStatus(signal);
        if (!next) throw new Error('Unavailable');
        return next;
      },
    },
    queryClient,
  );
  const status = query.data ?? null;
  const failed = query.isError;

  const run = useCallback(
    (kind: 'pause' | 'resume') => {
      if (actionPending.current) return;
      actionPending.current = true;
      void queryClient.cancelQueries({ queryKey: AUTOPILOT_QUERY_KEY });
      setMutating(true);
      setActionError(false);
      setAutopilot(kind)
        .then(
          async (next) => {
            // A poll that started during the request still holds the old status.
            if (next) await queryClient.cancelQueries({ queryKey: AUTOPILOT_QUERY_KEY });
            if (!mountedRef.current) return;
            if (next) {
              queryClient.setQueryData<AutopilotStatus>(AUTOPILOT_QUERY_KEY, next);
            } else {
              setActionError(true);
            }
          },
          () => {
            if (mountedRef.current) setActionError(true);
          },
        )
        .finally(() => {
          actionPending.current = false;
          if (mountedRef.current) setMutating(false);
        });
    },
    [queryClient],
  );

  const view = failed
    ? { label: 'Unavailable', tone: 'idle' as const, live: false }
    : status
      ? statusLabel(status)
      : null;
  const action = status && !failed ? autopilotAction(status) : null;

  return (
    <FilterDropdown
      label={view ? `Daily matches ${view.label.toLowerCase()}` : 'Daily matches'}
      active={view?.tone === 'good'}
      icon={BotIcon}
      align="end"
      width={300}
      ariaLabel={view ? `Daily matches: ${view.label}` : 'Daily matches'}
    >
      {() => (
        <div className="grid gap-2.5 p-3">
          <div className="flex items-center gap-2.5">
            {view ? (
              <span className="flex min-w-0 flex-1 items-center gap-2 text-[length:var(--fs-sm)] font-semibold text-ink">
                <span
                  aria-hidden
                  data-pulse={view.live ? 'true' : undefined}
                  className={cn('jobs-live-dot size-2 shrink-0 rounded-full', TONE_DOT[view.tone])}
                />
                Daily matches {view.label.toLowerCase()}
              </span>
            ) : (
              <span className="flex-1">
                <Loader2Icon
                  className="h-4 w-4 animate-spin text-ink3"
                  aria-label="Loading daily matches"
                />
              </span>
            )}
            {action ? (
              <button
                tabIndex={mutating ? -1 : 0}
                type="button"
                onClick={() => run(action.kind)}
                disabled={mutating}
                className={action.kind === 'pause' ? 'jobs-btn-soft' : 'jobs-btn-hue'}
              >
                {mutating ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" /> : action.label}
              </button>
            ) : null}
          </div>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            {failed
              ? 'Couldn’t check daily matches. Retrying.'
              : status?.run.lastRunAt
                ? `Last run ${relativeTime(status.run.lastRunAt)}.`
                : 'No run recorded yet.'}{' '}
            Daily matches adds new jobs to your deck, up to your daily cap. AI Apply only sends the
            ones you approve (or everything, in automatic mode).
          </p>
          {actionError ? (
            <p role="status" className="text-[length:var(--fs-2xs)] text-bad">
              Couldn’t update daily matches. Try again.
            </p>
          ) : null}
          {!failed && status?.run.state === 'failed' && status.run.error ? (
            <p className="rounded-lg border border-bad/30 bg-panel px-2.5 py-1.5 text-[length:var(--fs-2xs)] text-bad">
              {status.run.error}
            </p>
          ) : null}
        </div>
      )}
    </FilterDropdown>
  );
}
