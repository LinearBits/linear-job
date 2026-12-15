import { useEffect, useRef, useState } from 'react';
import {
  CircleAlert,
  CircleCheck,
  Clock3,
  ExternalLink,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Save,
} from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { cn } from '@linearbits/shared/ui/cn';
import {
  applyMutationResult,
  consoleChrome,
  btnCls,
  ErrorRetry,
  inputCls,
  LoadingLine,
  useUnsavedChangesWarning,
  useToast,
} from './host';
import { pollIngestSource, updateIngestSource, type IngestSource } from './jobsAdminApi';
import { Badge, publicEvidenceUrl } from './jobsUi';
import { sourceLabel } from './jobsVocabulary';
import { countLabel } from '@/lib/utils/plural';

const CAP_RANGE = { min: 1, max: 50000 } as const;
const PRIORITY_RANGE = { min: 1, max: 1000 } as const;
const INTERVAL_RANGE = { min: 15, max: 10080 } as const;

function inRange(value: string, range: { min: number; max: number }): boolean {
  const n = Number(value);
  return Number.isInteger(n) && n >= range.min && n <= range.max;
}

/** "every 2 h", "every 45 min", "daily". */
export function intervalLabel(minutes: number): string {
  if (minutes >= 1440 && minutes % 1440 === 0) {
    return minutes === 1440 ? 'daily' : `every ${minutes / 1440} days`;
  }
  if (minutes >= 60 && minutes % 60 === 0) return `every ${minutes / 60} h`;
  return `every ${minutes} min`;
}

/** What the last poll did, as one line. */
export function sourceStatus(source: IngestSource): {
  tone: 'bad' | 'good' | 'idle' | 'warn';
  text: string;
} {
  if (source.implemented === false) {
    return { tone: 'warn', text: 'No client for this source on the API yet' };
  }
  if (source.missingCredentials && source.missingCredentials.length > 0) {
    return {
      tone: 'warn',
      text: `Skipped until ${source.missingCredentials.join(' and ')} ${
        source.missingCredentials.length === 1 ? 'is' : 'are'
      } set on the API service`,
    };
  }
  if (source.kind === 'ats' && source.boardHealth) {
    const { enabled, succeeded, failed } = source.boardHealth;
    if (enabled === 0) return { tone: 'idle', text: 'No boards have polling enabled' };
    const pending = Math.max(0, enabled - succeeded - failed);
    if (succeeded === 0 && failed === 0) {
      return { tone: 'idle', text: `${countLabel(enabled, 'board')} awaiting a first poll` };
    }
    const details = [
      `${succeeded}/${enabled} boards last polled successfully`,
      ...(failed > 0 ? [`${failed} last failed`] : []),
      ...(pending > 0 ? [`${pending} awaiting poll`] : []),
    ];
    return {
      tone: failed > 0 ? (succeeded > 0 ? 'warn' : 'bad') : pending > 0 ? 'warn' : 'good',
      text: details.join(' · '),
    };
  }
  if (source.lastError) return { tone: 'bad', text: source.lastError };
  if (!source.lastSucceededAt) return { tone: 'idle', text: 'Waiting for its first poll' };
  if (source.kind === 'ats') {
    return { tone: 'good', text: `Boards polled ${relativeTime(source.lastSucceededAt)}` };
  }
  const kept = source.lastKeptCount ?? source.lastJobCount;
  const skipped = source.lastSkippedCount ?? 0;
  return {
    tone: 'good',
    text: `${countLabel(source.lastJobCount, 'role')} fetched ${relativeTime(
      source.lastSucceededAt,
    )}: ${kept.toLocaleString()} kept, ${skipped.toLocaleString()} outside the market or not tech`,
  };
}

/**
 * A feed test, as one line. Roles read before a later page failed are a
 * partial run: the count shows with the page's error, as a poll records it.
 */
export function probeStatus(probe: { ok: boolean; count?: number; error?: string }): {
  className: string;
  text: string;
} {
  if (!probe.ok) return { className: 'text-bad', text: probe.error || 'failed' };
  const live = `${probe.count ?? 0} live`;
  if (!probe.error) return { className: 'text-good', text: live };
  return { className: 'text-warn', text: `${live} · partial: ${probe.error}` };
}

const STATUS_STYLE = {
  bad: { icon: CircleAlert, tone: 'text-bad' },
  warn: { icon: KeyRound, tone: 'text-warn' },
  good: { icon: CircleCheck, tone: 'text-good' },
  idle: { icon: Clock3, tone: 'text-ink3' },
} as const;

function SourceCard({ source, onChanged }: { source: IngestSource; onChanged: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);
  const [fetchCap, setFetchCap] = useState(String(source.fetchCap));
  const [priority, setPriority] = useState(String(source.priority));
  const interval = source.pollIntervalMinutes ?? 60;
  const [pollInterval, setPollInterval] = useState(String(interval));

  useEffect(() => {
    setFetchCap(String(source.fetchCap));
    setPriority(String(source.priority));
    setPollInterval(String(interval));
  }, [source.fetchCap, source.priority, interval]);

  const isFeed = source.kind !== 'ats';
  const name = source.displayName || sourceLabel(source.source);
  const dirty =
    fetchCap !== String(source.fetchCap) ||
    priority !== String(source.priority) ||
    (isFeed && pollInterval !== String(interval));
  useUnsavedChangesWarning(dirty);
  const valid =
    inRange(fetchCap, CAP_RANGE) &&
    inRange(priority, PRIORITY_RANGE) &&
    (!isFeed || inRange(pollInterval, INTERVAL_RANGE));
  const blocked = source.implemented === false;
  const needsKey = (source.missingCredentials?.length ?? 0) > 0;

  const run = async (patch: Parameters<typeof updateIngestSource>[1], success: string) => {
    setBusy(true);
    const res = await updateIngestSource(source.source, patch);
    setBusy(false);
    applyMutationResult(res, toast, { successMessage: success, onSuccess: onChanged });
  };

  const pollNow = async () => {
    setBusy(true);
    const res = await pollIngestSource(source.source);
    setBusy(false);
    applyMutationResult(res, toast, {
      successMessage: `${name} is polling; refresh in a minute for its yield`,
      onSuccess: () => {
        // The card may have unmounted while the request was in flight.
        if (!mounted.current) return;
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(onChanged, 15_000);
      },
    });
  };

  const status = sourceStatus(source);
  const StatusIcon = STATUS_STYLE[status.tone].icon;

  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-edge bg-panel p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <h3 className="truncate text-xs font-semibold text-ink">{name}</h3>
            <Badge>{isFeed ? 'Feed' : 'ATS'}</Badge>
            {needsKey ? <Badge tone="warn">needs key</Badge> : null}
            {(() => {
              const safeHomepageUrl = publicEvidenceUrl(source.homepageUrl);
              return safeHomepageUrl ? (
                <a
                  href={safeHomepageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${name}’s site`}
                  className="text-ink3 hover:text-accent"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ) : null;
            })()}
          </div>
          {source.description ? (
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-ink3">
              {source.description}
            </p>
          ) : null}
        </div>
        {isFeed ? (
          <button
            type="button"
            className={btnCls}
            disabled={busy || blocked || needsKey || !source.enabled}
            title={source.enabled ? `Poll ${name} now` : 'Switch the source on first'}
            onClick={() => void pollNow()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Poll {name} now</span>
          </button>
        ) : null}
        <button
          type="button"
          className={cn(btnCls, source.enabled ? 'text-good' : 'text-ink3')}
          aria-pressed={source.enabled}
          disabled={busy || (blocked && !source.enabled)}
          onClick={() =>
            void run(
              { enabled: !source.enabled },
              source.enabled ? `${name} switched off` : `${name} switched on`,
            )
          }
        >
          <Power className="h-3.5 w-3.5" aria-hidden="true" />
          {source.enabled ? 'On' : 'Off'}
          <span className="sr-only"> — {name} ingest</span>
        </button>
      </div>
      <p
        className={cn(
          'flex min-w-0 items-start gap-1.5 text-[11px]',
          STATUS_STYLE[status.tone].tone,
        )}
      >
        <StatusIcon className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{status.text}</span>
      </p>
      <form
        className="flex flex-wrap items-end gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty || !valid) return;
          void run(
            {
              fetchCap: Number(fetchCap),
              priority: Number(priority),
              ...(isFeed ? { pollIntervalMinutes: Number(pollInterval) } : {}),
            },
            `${name} limits saved`,
          );
        }}
      >
        <label className="flex flex-col text-[11px] text-ink3">
          {isFeed ? 'Fetch cap' : 'Cap'}
          <input
            className={cn(inputCls, 'mt-0.5 w-20 tabular-nums')}
            type="number"
            min={CAP_RANGE.min}
            max={CAP_RANGE.max}
            value={fetchCap}
            onChange={(event) => setFetchCap(event.target.value)}
            aria-invalid={!inRange(fetchCap, CAP_RANGE) || undefined}
          />
        </label>
        <label className="flex flex-col text-[11px] text-ink3">
          Priority
          <input
            className={cn(inputCls, 'mt-0.5 w-20 tabular-nums')}
            type="number"
            min={PRIORITY_RANGE.min}
            max={PRIORITY_RANGE.max}
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            aria-invalid={!inRange(priority, PRIORITY_RANGE) || undefined}
          />
        </label>
        {isFeed ? (
          <label className="flex flex-col text-[11px] text-ink3">
            <span title={intervalLabel(interval)}>Every (min)</span>
            <input
              className={cn(inputCls, 'mt-0.5 w-20 tabular-nums')}
              type="number"
              min={INTERVAL_RANGE.min}
              max={INTERVAL_RANGE.max}
              value={pollInterval}
              onChange={(event) => setPollInterval(event.target.value)}
              aria-invalid={!inRange(pollInterval, INTERVAL_RANGE) || undefined}
            />
          </label>
        ) : null}
        <button type="submit" className={btnCls} disabled={busy || !dirty || !valid}>
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Save
        </button>
        {dirty && !valid ? (
          <span role="alert" className="text-[11px] text-bad">
            Cap 1–50000, priority 1–1000{isFeed ? ', every 15–10080 min' : ''}.
          </span>
        ) : null}
      </form>
    </li>
  );
}

/** The job feeds and ATS providers: on/off, per-poll cap, priority, pacing. */
export function IngestSourcesList({
  sources,
  loading,
  error,
  onRetry,
  onChanged,
}: {
  sources: readonly IngestSource[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onChanged: () => void;
}) {
  const feeds = sources.filter((source) => source.kind !== 'ats');
  const providers = sources.filter((source) => source.kind === 'ats');
  const enabled = sources.filter((source) => source.enabled).length;
  const waitingOnKeys = feeds.filter((source) => (source.missingCredentials?.length ?? 0) > 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
      {error ? <ErrorRetry message={error} onRetry={onRetry} layout="banner" /> : null}
      {loading && sources.length === 0 ? (
        <LoadingLine>Loading ingest sources…</LoadingLine>
      ) : sources.length === 0 && !error ? (
        <div className={consoleChrome.empty}>No ingest sources are configured.</div>
      ) : (
        <>
          <p className="mb-2 text-[11px] text-ink3">
            {enabled} of {sources.length} on. A feed is polled when its interval has passed and
            takes up to its fetch cap of newest postings; lower priority numbers poll first. An ATS
            provider switched off pauses every company board on it. The market and tech-role filters
            in Where jobs come from apply to every source.
            {waitingOnKeys.length > 0
              ? ` ${countLabel(waitingOnKeys.length, 'keyed feed')} wait for API keys.`
              : ''}
          </p>
          {feeds.length > 0 ? (
            <section aria-label="Job feeds" className="mb-3">
              <h3 className={cn(consoleChrome.metaLabel, 'mb-1.5')}>Job feeds ({feeds.length})</h3>
              <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
                {feeds.map((source) => (
                  <SourceCard key={source.source} source={source} onChanged={onChanged} />
                ))}
              </ul>
            </section>
          ) : null}
          {providers.length > 0 ? (
            <section aria-label="ATS providers">
              <h3 className={cn(consoleChrome.metaLabel, 'mb-1.5')}>
                ATS providers ({providers.length})
              </h3>
              <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
                {providers.map((source) => (
                  <SourceCard key={source.source} source={source} onChanged={onChanged} />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
