import { useEffect, useState } from 'react';
import { CheckIcon, Loader2Icon, SparklesIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { chromeText } from '@/shell/chromeUi';
import {
  QUANT_TIP_TITLE,
  METRIC_NUDGE_DEBOUNCE_MS,
  dismissMetricNudge,
  isMetricNudgeDismissed,
  lacksMetric,
  metricNudgeKey,
  quantificationTip,
} from './bulletMetrics';
import { rewriteBullet } from './data/resumesApi';
import { isOpenAIKeyError } from './formatResumeAiError';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import type { ScoreTone } from './resumeScore';

/**
 * In-place bullet coach: an "Improve with AI" action that shows the suggested
 * rewrite as a before/after with Accept / Discard (never auto-applies), plus a
 * deterministic quantification nudge when the bullet has no metric. Rendered
 * under a single experience/project bullet in the résumé editor.
 */
export function BulletImprover({
  resumeId,
  text,
  role,
  company,
  focus,
  canUseAI,
  quantStatus,
  showGradeLink = false,
  onAccept,
}: {
  resumeId: string;
  text: string;
  role?: string;
  company?: string;
  focus?: string;
  canUseAI: boolean;
  /** Overall résumé quantification check — softens tip color when already good. */
  quantStatus?: ScoreTone | undefined;
  /** When the résumé grader is visible, show a one-line score hint under the tip. */
  showGradeLink?: boolean;
  onAccept: (newText: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Bound to the text it rewrites: rows are keyed by index, so after a removal
  // or an edit the rewrite must not show (or be accepted) for another bullet.
  const [proposal, setProposal] = useState<{ for: string; text: string } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Debounced tip gate: only show after text has been stable briefly.
  const [tipReady, setTipReady] = useState(false);

  const runtime = useAppRuntime();
  const trimmed = text.trim();
  const connectAi = useJobsConnectAIOptional();
  const suggestion = proposal?.for === trimmed ? proposal.text : null;
  const nudgeKey = metricNudgeKey(text);
  const shouldNudge = lacksMetric(text) && !isMetricNudgeDismissed(nudgeKey, runtime) && !dismissed;

  useEffect(() => {
    setDismissed(isMetricNudgeDismissed(nudgeKey, runtime));
  }, [nudgeKey, runtime]);

  useEffect(() => {
    if (!shouldNudge || suggestion) {
      setTipReady(false);
      return;
    }
    setTipReady(false);
    const t = window.setTimeout(() => setTipReady(true), METRIC_NUDGE_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [shouldNudge, suggestion, trimmed]);

  const showTip = shouldNudge && tipReady && !suggestion;
  const tipWarn = quantStatus === 'bad' || quantStatus === 'warn' || quantStatus == null;

  const improve = async () => {
    if (busy || trimmed === '') return;
    setBusy(true);
    setError('');
    const res = await rewriteBullet(resumeId, {
      text: trimmed,
      ...(role?.trim() ? { role: role.trim() } : {}),
      ...(company?.trim() ? { company: company.trim() } : {}),
      ...(focus?.trim() ? { focus: focus.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      const message = res.error || 'Could not rewrite — please try again.';
      setError(message);
      if (connectAi && isOpenAIKeyError(message)) {
        connectAi.openConnectAi({
          reason: 'Connect your LLM provider to rewrite résumé bullets.',
          onConnected: () => void improve(),
        });
      }
      return;
    }
    setProposal({ for: trimmed, text: res.rewritten });
  };

  // Nothing to offer: no AI access and no tip to show (and none pending debounce).
  if (!canUseAI && !shouldNudge && !suggestion) return null;

  return (
    <div className="resume-bullet-improver mt-0.5 flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {canUseAI && (
          <button
            tabIndex={0}
            type="button"
            onClick={() => void improve()}
            disabled={busy || trimmed === ''}
            className="resume-bullet-improve inline-flex items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[11px] font-medium text-ink2 transition-colors hover:text-ink disabled:opacity-50"
          >
            {busy ? (
              <Loader2Icon className="h-3 w-3 animate-spin" />
            ) : (
              <SparklesIcon className="h-3 w-3" />
            )}
            {busy ? 'Improving…' : 'Improve with AI'}
          </button>
        )}
        {showTip && (
          <span className="inline-flex items-center gap-0.5">
            <span
              className={cn(tipWarn ? 'text-warn' : 'text-ink3', chromeText.xs)}
              title={QUANT_TIP_TITLE}
            >
              {quantificationTip(trimmed, role)}
            </span>
            <button
              tabIndex={0}
              type="button"
              aria-label="Dismiss tip"
              title="Dismiss for this session"
              onClick={() => {
                dismissMetricNudge(nudgeKey, runtime);
                setDismissed(true);
              }}
              className="rounded p-0.5 text-ink3 hover:text-ink2"
            >
              <XIcon className="h-3 w-3" />
            </button>
          </span>
        )}
      </div>

      {showTip && showGradeLink && (
        <p className={cn('text-ink3', chromeText.xs)}>Affects quantified impact score</p>
      )}

      {error && <p className="text-[11px] text-bad">{error}</p>}

      {suggestion && (
        <div className="resume-bullet-suggestion rounded-md border border-edge p-1.5">
          <p className={cn('mb-0.5 font-medium text-ink2', chromeText.xs)}>Suggested rewrite</p>
          <p className={cn('text-ink3 line-through', chromeText.xs)}>{text}</p>
          <p className={cn('mt-0.5 text-ink', chromeText.xs)}>{suggestion}</p>
          <div className="mt-1.5 flex gap-1.5">
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                onAccept(suggestion);
                setProposal(null);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] transition hover:brightness-95"
            >
              <CheckIcon className="h-3 w-3" /> Accept
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={() => setProposal(null)}
              className="inline-flex items-center gap-1 rounded-md border border-edge bg-panel2 px-1.5 py-0.5 text-[11px] font-medium text-ink2 transition hover:border-edge2"
            >
              <XIcon className="h-3 w-3" /> Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
