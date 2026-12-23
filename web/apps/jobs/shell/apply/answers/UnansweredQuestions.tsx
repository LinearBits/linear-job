import { useId, useState } from 'react';
import { CircleHelpIcon, Loader2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import {
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_INPUT,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
} from '../applyUi';
import {
  answerAnswerRequest,
  dismissAnswerRequest,
  type AnswerRequest,
} from '../ai-apply/learningApi';
import { useAnswerRequests } from './useAnswerRequests';

const COLLAPSED_COUNT = 4;

/**
 * The questions AI Apply met on real application forms and could not answer.
 * Answering one here saves it to the library, so the next form fills it.
 */
export function UnansweredQuestions({ onAnswered }: { onAnswered?: () => void }) {
  const { requests, total, error, reload } = useAnswerRequests();
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();

  if (total === 0)
    return error ? (
      <ApplyErrorNotice
        title={error}
        description="Retry to check which questions need your answers."
        onRetry={reload}
      />
    ) : null;
  const shown = expanded ? requests : requests.slice(0, COLLAPSED_COUNT);

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-2.5 border-b border-[var(--jobs-hairline)] pb-4"
    >
      {error ? (
        <ApplyErrorNotice
          title={error}
          description="Showing the last loaded questions. Retry to refresh them."
          onRetry={reload}
        />
      ) : null}
      <div className="flex items-start gap-2">
        <CircleHelpIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0">
          <h3 id={titleId} className="text-[length:var(--fs-xs)] font-semibold text-ink">
            {total === 1
              ? '1 application question is still unanswered'
              : `${total} application questions are still unanswered`}
          </h3>
          <p className="text-[12px] text-ink3">
            AI Apply met these on real forms and had to stop or leave them for you. Answer once and
            future applications fill them in.
          </p>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-[var(--jobs-hairline)]">
        {shown.map((q) => (
          <UnansweredRow
            key={q.key}
            request={q}
            onDone={() => {
              reload();
              onAnswered?.();
            }}
          />
        ))}
      </ul>
      {requests.length > COLLAPSED_COUNT ? (
        <button
          tabIndex={0}
          type="button"
          className={cn(APPLY_BTN_SOFT, 'self-start')}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Show fewer' : `Show all ${requests.length}`}
        </button>
      ) : null}
    </section>
  );
}

function UnansweredRow({ request, onDone }: { request: AnswerRequest; onDone: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<'save' | 'dismiss' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputId = `answer-request-${request.key.replace(/[^a-z0-9]+/gi, '-')}`;
  const errorId = `${inputId}-error`;
  // The library's rules, checked as you type for length and on save for
  // unfilled [[detail]] slots; the server's refusal shows in the same place.
  const tooLong = overLimitMessage(value, ANSWER_MAX_CHARS, 'answer');
  const errorProps = error || tooLong ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
  const change = (next: string) => {
    setValue(next);
    setError(null);
  };

  const run = async (kind: 'save' | 'dismiss') => {
    if (kind === 'save') {
      const problem = tooLong ?? unfinishedTemplateMessage(value);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'save') {
        await answerAnswerRequest({
          key: request.key,
          question: request.label,
          answer: value.trim(),
        });
      } else {
        await dismissAnswerRequest(request.key);
      }
      onDone();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : kind === 'save'
            ? 'Could not save this answer. Try again.'
            : 'Could not dismiss this question. Try again.',
      );
    } finally {
      setBusy(null);
    }
  };

  const seen =
    request.seenCount > 1
      ? `Asked on ${request.seenCount} applications`
      : request.lastCompany
        ? `Asked by ${request.lastCompany}`
        : '';

  return (
    <li className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
      <label
        htmlFor={inputId}
        className="text-[length:var(--fs-xs)] font-medium leading-snug text-ink"
      >
        {request.label}
      </label>
      {seen ? <p className="text-[12px] text-ink3">{seen}</p> : null}
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) void run('save');
        }}
      >
        {request.options.length > 0 ? (
          <select
            id={inputId}
            className={cn(APPLY_INPUT, 'min-w-0 flex-1')}
            value={value}
            onChange={(e) => change(e.target.value)}
            {...errorProps}
          >
            <option value="">Choose…</option>
            {request.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : request.fieldType === 'textarea' ? (
          <textarea
            id={inputId}
            rows={3}
            className={cn(APPLY_TEXTAREA, 'min-w-0 basis-full')}
            value={value}
            placeholder="Your answer"
            onChange={(e) => change(e.target.value)}
            {...errorProps}
          />
        ) : (
          <input
            id={inputId}
            className={cn(APPLY_INPUT, 'min-w-0 flex-1')}
            value={value}
            placeholder="Your answer"
            onChange={(e) => change(e.target.value)}
            {...errorProps}
          />
        )}
        <button
          tabIndex={0}
          type="submit"
          className={APPLY_BTN_SECONDARY}
          disabled={!value.trim() || busy !== null}
        >
          {busy === 'save' ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          Save answer
        </button>
        <button
          tabIndex={0}
          type="button"
          className={APPLY_BTN_SOFT}
          disabled={busy !== null}
          onClick={() => void run('dismiss')}
        >
          Not relevant
        </button>
      </form>
      {error ? (
        <p id={errorId} role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : tooLong ? (
        <p id={errorId} className="text-[12px] text-bad">
          {tooLong}
        </p>
      ) : null}
    </li>
  );
}
