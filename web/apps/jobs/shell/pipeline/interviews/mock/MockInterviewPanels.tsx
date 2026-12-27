import { useMemo } from 'react';
import { CheckIcon, SparklesIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_BTN_SOFT } from '@jobs/shell/apply/applyUi';
import type { MockInterview, MockInterviewTurn } from './mockInterviewApi';

const STAR_PARTS = [
  ['situation', 'Situation'],
  ['task', 'Task'],
  ['action', 'Action'],
  ['result', 'Result'],
] as const;

function scoreTone(score: number): string {
  if (score >= 75) return 'text-good';
  if (score >= 50) return 'text-warn';
  return 'text-bad';
}

export function FeedbackPanel({ turn, stale }: { turn: MockInterviewTurn; stale: boolean }) {
  const feedback = turn.feedback;
  if (!feedback) {
    return (
      <aside className="jobs-card flex flex-col gap-2 p-4 text-[length:var(--fs-xs)] text-ink3">
        <p className="font-medium text-ink">Feedback</p>
        <p>Check your answer to see a score, what worked, what to add, and a stronger version.</p>
      </aside>
    );
  }
  const strengths = feedback.strengths ?? [];
  const gaps = feedback.gaps ?? [];
  return (
    <aside
      aria-label="Feedback"
      className={cn('jobs-card flex flex-col gap-3 p-4', stale && 'opacity-60')}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[length:var(--fs-xs)] font-medium text-ink">Feedback</p>
        <p
          className={cn(
            'text-[length:var(--fs-xl)] font-semibold tabular-nums',
            scoreTone(feedback.score),
          )}
        >
          {feedback.score}
          <span className="text-[length:var(--fs-xs)] text-ink3">/100</span>
        </p>
      </div>
      {stale ? (
        <p className="text-[length:var(--fs-2xs)] text-ink3">
          This feedback is for your previous answer.
        </p>
      ) : null}
      <ul aria-label="STAR coverage" className="flex flex-wrap gap-1.5">
        {STAR_PARTS.map(([key, label]) => {
          const present = feedback.starPresent?.[key];
          return (
            <li
              key={key}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[length:var(--fs-2xs)] font-medium',
                present ? 'bg-good/10 text-good' : 'bg-panel2 text-ink3',
              )}
            >
              {present ? (
                <CheckIcon className="size-3" aria-hidden />
              ) : (
                <XIcon className="size-3" aria-hidden />
              )}
              {label}
              <span className="sr-only">{present ? ', covered' : ', missing'}</span>
            </li>
          );
        })}
      </ul>
      {strengths.length > 0 ? (
        <div>
          <p className="text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wider text-ink3">
            What worked
          </p>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[length:var(--fs-xs)] text-ink2">
            {strengths.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {gaps.length > 0 ? (
        <div>
          <p className="text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wider text-ink3">
            What to add
          </p>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[length:var(--fs-xs)] text-ink2">
            {gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {feedback.coachingTip ? (
        <p className="flex items-start gap-2 rounded-lg bg-panel2/60 px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
          <SparklesIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
          {feedback.coachingTip}
        </p>
      ) : null}
      {feedback.improvedAnswer ? (
        <details>
          <summary className="cursor-pointer text-[length:var(--fs-xs)] font-medium text-ink">
            A stronger version of your answer
          </summary>
          <p className="mt-1.5 whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink2">
            {feedback.improvedAnswer}
          </p>
        </details>
      ) : null}
    </aside>
  );
}

export function MockInterviewSummary({
  interview,
  onReview,
}: {
  interview: MockInterview;
  onReview: (position: number) => void;
}) {
  const turns = useMemo(() => interview.turns ?? [], [interview.turns]);
  // No score yet (an answer still unscored) is shown as nothing, never as 0.
  const score = interview.score;
  return (
    <section
      aria-labelledby="mock-summary-title"
      className="jobs-card flex min-w-0 flex-col gap-4 p-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="mock-summary-title" className="text-[length:var(--fs-md)] font-semibold text-ink">
            Interview summary
          </h3>
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Average of {turns.length} {turns.length === 1 ? 'answer' : 'answers'}. Answer any
            question again to raise it.
          </p>
        </div>
        {typeof score === 'number' ? (
          <p
            className={cn('text-[2rem] font-semibold leading-none tabular-nums', scoreTone(score))}
          >
            {score}
            <span className="text-[length:var(--fs-sm)] text-ink3">/100</span>
          </p>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-edge p-3">
          <p className="text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wider text-good">
            What went well
          </p>
          <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-[length:var(--fs-xs)] text-ink2">
            {interview.summary.strengths.length ? (
              interview.summary.strengths.map((s) => <li key={s}>{s}</li>)
            ) : (
              <li>Keep practising to build a clear pattern.</li>
            )}
          </ul>
        </div>
        <div className="rounded-lg border border-edge p-3">
          <p className="text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wider text-warn">
            Improve next time
          </p>
          <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-4 text-[length:var(--fs-xs)] text-ink2">
            {interview.summary.improve.length ? (
              interview.summary.improve.map((s) => <li key={s}>{s}</li>)
            ) : (
              <li>No gaps flagged.</li>
            )}
          </ul>
        </div>
      </div>
      <ol className="flex flex-col divide-y divide-edge rounded-xl border border-edge">
        {turns.map((t) => (
          <li key={t.position} className="flex items-center gap-3 px-3 py-2">
            <span className="w-5 shrink-0 text-[length:var(--fs-2xs)] tabular-nums text-ink3">
              {t.position}
            </span>
            <p
              className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] text-ink"
              title={t.question}
            >
              {t.question}
            </p>
            {typeof t.score === 'number' ? (
              <span
                className={cn(
                  'text-[length:var(--fs-xs)] font-semibold tabular-nums',
                  scoreTone(t.score),
                )}
              >
                {t.score}
              </span>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              className={APPLY_BTN_SOFT}
              aria-label={`Review question ${t.position}`}
              onClick={() => onReview(t.position)}
            >
              Review
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
