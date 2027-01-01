import { useDeferredValue, useId, useMemo, useState } from 'react';
import { AlertTriangleIcon, CheckIcon as Check, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ResumeMapping } from './data/resumesApi';
import { checkTone, scoreResume, scoreTone, type ScoreTone } from './resumeScore';

const TONE_TEXT: Record<ScoreTone, string> = {
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
};

/**
 * A 0–100 score drawn as a ring, coloured by how good it is — or, with
 * `tone="accent"`, a neutral ring with an accent stroke (the command row's).
 */
export function StrengthRing({
  score,
  size = 34,
  stroke = 3,
  tone = 'score',
  showValue = true,
  className,
}: {
  score: number;
  size?: number;
  stroke?: number;
  tone?: 'score' | 'accent';
  showValue?: boolean;
  className?: string;
}) {
  const radius = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, score));
  return (
    <span
      className={cn(
        'resume-ring-score relative grid shrink-0 place-items-center',
        tone === 'accent' ? 'text-ink' : TONE_TEXT[scoreTone(clamped)],
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-edge/70"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          stroke={tone === 'accent' ? 'var(--accent)' : 'currentColor'}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
        />
      </svg>
      {showValue ? (
        <span
          className="absolute font-semibold tabular-nums"
          style={{ fontSize: Math.max(12, Math.round(size * 0.34)) }}
          aria-hidden
        >
          {Math.round(clamped)}
        </span>
      ) : null}
    </span>
  );
}

const CHECK_STATUS_TEXT: Record<ScoreTone, string> = {
  good: 'passes',
  warn: 'partly there',
  bad: 'missing',
};

function CheckIcon({ tone }: { tone: ScoreTone }) {
  if (tone === 'good') return <Check className="h-3 w-3 shrink-0 text-good" aria-hidden />;
  if (tone === 'warn')
    return <AlertTriangleIcon className="h-3 w-3 shrink-0 text-warn" aria-hidden />;
  return <XIcon className="h-3 w-3 shrink-0 text-bad" aria-hidden />;
}

/** Every strength check with what would raise it, folded until asked for. */
export function ResumeStrengthCard({ mapping }: { mapping: ResumeMapping }) {
  const deferred = useDeferredValue(mapping);
  const score = useMemo(() => scoreResume(deferred), [deferred]);
  const checks = score.checks ?? [];
  const advice = new Map((score.suggestions ?? []).map((s) => [s.id, s.detail]));
  const issues = checks.filter((c) => c.status !== 'complete').length;
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (checks.length === 0) return null;
  return (
    <div className="resume-strength" data-inline="">
      <button
        tabIndex={0}
        type="button"
        className="rstudio-link resume-strength__toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        {open
          ? 'Hide the strength checks'
          : issues > 0
            ? `${issues} of ${checks.length} strength checks would raise it`
            : `All ${checks.length} strength checks pass`}
      </button>
      {open ? (
        <ul className="resume-strength__list" id={listId}>
          {checks.map((c) => (
            <li key={c.id} className="resume-strength__item">
              <CheckIcon tone={checkTone(c.status)} />
              <div className="min-w-0 flex-1">
                <p className="resume-strength__check">
                  {c.label}
                  <span className="sr-only">, {CHECK_STATUS_TEXT[checkTone(c.status)]},</span>
                  <span className="tabular-nums text-ink3">
                    {c.score}/{c.maxScore}
                    <span className="sr-only"> points</span>
                  </span>
                </p>
                {c.status !== 'complete' && advice.get(c.id) ? (
                  <p className="resume-strength__advice">{advice.get(c.id)}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
