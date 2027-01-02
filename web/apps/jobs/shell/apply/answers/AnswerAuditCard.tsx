import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon, RefreshCwIcon, ShieldCheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  auditSavedAnswers,
  type AnswerAuditIssue,
  type AnswerAuditReport,
} from '@jobs/shell/jobs/data/featuresApi';
import { APPLY_BTN_SOFT } from '../applyUi';

const KIND_LABELS: Record<AnswerAuditIssue['kind'], string> = {
  conflict: 'Conflict',
  duplicate: 'Duplicate',
  stale: 'Over 90 days old',
  unfinished: 'Unfinished',
  drift: 'Résumé differs',
};

/**
 * Surfaces contradictory or repeated answers, stale (>90d) responses, résumé drift,
 * and unfinished [[placeholder]] tokens across the Answer Library.
 */
export function AnswerAuditCard({
  hasAnswers,
  revision,
  onFilterByQuestion,
}: {
  hasAnswers: boolean;
  revision: number;
  onFilterByQuestion: (prompt: string) => void;
}) {
  const [audit, setAudit] = useState<AnswerAuditReport | null>(null);
  const [loading, setLoading] = useState(false);
  const requestSeqRef = useRef(0);

  const runAudit = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    if (!hasAnswers) {
      setAudit(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const report = await auditSavedAnswers();
      if (seq === requestSeqRef.current) setAudit(report);
    } catch {
      if (seq === requestSeqRef.current) setAudit(null);
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [hasAnswers]);

  useEffect(() => {
    void runAudit();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [runAudit, revision]);

  if (!hasAnswers || !audit) return null;

  const healthy = audit.issueCount === 0;

  return (
    <section
      aria-label="Answer health audit"
      className={cn(
        'flex flex-col gap-2 rounded-xl border px-3.5 py-2.5',
        healthy ? 'border-[var(--jobs-hairline)] bg-panel' : 'border-warn/35 bg-warnbg',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[length:var(--fs-xs)] font-semibold text-ink">
          {healthy ? (
            <ShieldCheckIcon className="size-4 text-good" aria-hidden />
          ) : (
            <AlertTriangleIcon className="size-4 text-warn" aria-hidden />
          )}
          <span>Answer Health · {audit.healthScore}%</span>
          <span className="text-[12px] font-normal text-ink3">
            {healthy
              ? `All ${audit.totalAnswers} saved answers look consistent and fresh.`
              : `${audit.issueCount} issue${audit.issueCount === 1 ? '' : 's'} across ${audit.totalAnswers} answers`}
          </span>
        </div>
        <button
          tabIndex={loading ? -1 : 0}
          type="button"
          onClick={() => void runAudit()}
          disabled={loading}
          className={cn(APPLY_BTN_SOFT, 'h-7 px-2 text-[12px]')}
        >
          <RefreshCwIcon className={cn('size-3', loading && 'animate-spin')} aria-hidden />
          Re-audit
        </button>
      </div>

      {audit.issues.length > 0 ? (
        <ul className="grid gap-1.5">
          {audit.issues.slice(0, 6).map((issue, idx) => (
            <li
              key={`${issue.kind}:${issue.bucket}:${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 py-1.5 text-[12px]"
            >
              <div className="min-w-0 flex-1">
                <span className="mr-1.5 inline-flex items-center gap-1 rounded bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-ink2">
                  {issue.severity === 'warning' ? (
                    <AlertTriangleIcon className="size-2.5 text-warn" aria-hidden />
                  ) : (
                    <CheckCircle2Icon className="size-2.5 text-ink3" aria-hidden />
                  )}
                  {KIND_LABELS[issue.kind]}
                </span>
                <span className="text-ink">{issue.summary}</span>
                {issue.values.length > 0 ? (
                  <p className="mt-0.5 truncate text-[12px] text-ink3">
                    Values: {issue.values.slice(0, 2).join(' vs ')}
                  </p>
                ) : null}
              </div>
              {issue.prompts[0] ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onFilterByQuestion(issue.prompts[0]!)}
                  className={cn(APPLY_BTN_SOFT, 'h-7 px-2 text-[12px]')}
                >
                  Find & fix
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
