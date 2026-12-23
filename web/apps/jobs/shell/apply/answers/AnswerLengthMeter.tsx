import { useCallback, useState } from 'react';
import { cn } from '@/lib/utils/cn';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';

/** Common maxlength values on application-form text fields. */
const ANSWER_CHAR_LIMITS = [255, 500, 1000, 2000] as const;
export type AnswerCharLimit = (typeof ANSWER_CHAR_LIMITS)[number];

export const ANSWER_CHAR_LIMIT_KEY = STORAGE_KEYS.ANSWER_CHAR_LIMIT;
const DEFAULT_LIMIT: AnswerCharLimit = 500;

function isCharLimit(value: number): value is AnswerCharLimit {
  return (ANSWER_CHAR_LIMITS as readonly number[]).includes(value);
}

function readCharLimit(): AnswerCharLimit {
  try {
    const stored = Number(localStorage.getItem(ANSWER_CHAR_LIMIT_KEY));
    return isCharLimit(stored) ? stored : DEFAULT_LIMIT;
  } catch {
    return DEFAULT_LIMIT;
  }
}

/** The form limit the learner checks answers against, remembered on this device. */
export function useAnswerCharLimit(): [AnswerCharLimit, (limit: AnswerCharLimit) => void] {
  const [limit, setLimit] = useState(readCharLimit);
  const update = useCallback((next: AnswerCharLimit) => {
    setLimit(next);
    try {
      localStorage.setItem(ANSWER_CHAR_LIMIT_KEY, String(next));
    } catch {
      // Private mode or blocked storage: the choice lasts for this visit only.
    }
  }, []);
  return [limit, update];
}

export function answerLength(text: string): number {
  return text.trim().length;
}

/**
 * Character counter against a chosen form limit. `id` names the count so the
 * answer textarea can point at it with `aria-describedby`.
 */
export function AnswerLengthMeter({
  id,
  text,
  limit,
  onLimitChange,
}: {
  id: string;
  text: string;
  limit: AnswerCharLimit;
  onLimitChange: (limit: AnswerCharLimit) => void;
}) {
  const count = answerLength(text);
  const over = count - limit;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Form character limit"
          className="flex flex-wrap items-center gap-1"
        >
          <span className="text-[length:var(--fs-2xs)] text-ink3">Form limit</span>
          {ANSWER_CHAR_LIMITS.map((value) => {
            const active = value === limit;
            return (
              <button
                tabIndex={0}
                key={value}
                type="button"
                aria-pressed={active}
                aria-label={`${value.toLocaleString()} characters`}
                onClick={() => onLimitChange(value)}
                className={cn(
                  'inline-flex h-6 items-center rounded-md px-1.5 text-[12px] font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                  active
                    ? 'bg-[var(--jobs-muted-fill)] text-ink'
                    : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
                )}
              >
                {value.toLocaleString()}
              </button>
            );
          })}
        </div>
        <span
          id={id}
          className={cn(
            'text-[length:var(--fs-2xs)] tabular-nums',
            over > 0 ? 'font-semibold text-bad' : count > limit * 0.9 ? 'text-warn' : 'text-ink3',
          )}
        >
          {count.toLocaleString()} / {limit.toLocaleString()} characters
          {over > 0 ? ` · ${over.toLocaleString()} over` : ''}
        </span>
      </div>
      {over > 0 ? (
        <p className="text-[length:var(--fs-2xs)] leading-relaxed text-bad">
          Forms that stop at {limit.toLocaleString()} characters will cut this answer off. Trim it,
          or save a shorter variant.
        </p>
      ) : null}
    </div>
  );
}
