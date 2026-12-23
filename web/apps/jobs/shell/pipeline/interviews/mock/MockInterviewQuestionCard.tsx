import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  LightbulbIcon,
  Loader2Icon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_TEXTAREA,
} from '@jobs/shell/apply/applyUi';
import {
  answerMockInterview,
  type MockInterview,
  type MockInterviewTurn,
} from './mockInterviewApi';
import { FeedbackPanel } from './MockInterviewPanels';
import { useDictation } from './useDictation';

const CATEGORY_LABEL: Record<string, string> = {
  behavioral: 'Behavioral',
  technical: 'Technical',
  leadership: 'Leadership',
  system_design: 'System design',
};

export function QuestionCard({
  interviewId,
  source,
  turn,
  total,
  initialDraft,
  onDraftChange,
  onAnswered,
  onMove,
}: {
  interviewId: string;
  source: MockInterview['source'];
  turn: MockInterviewTurn;
  total: number;
  /** The unchecked answer kept while the reader moves between questions. */
  initialDraft: string;
  onDraftChange: (text: string) => void;
  onAnswered: (next: MockInterview) => void;
  onMove: (position: number) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  useEffect(() => {
    onDraftChange(draft);
    // onDraftChange is a fresh closure each render; the draft alone drives it.
  }, [draft]);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showModel, setShowModel] = useState(false);
  const [timerSec, setTimerSec] = useState(120);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerSec((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const wordCount = useMemo(() => {
    const trimmed = draft.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draft]);
  const spokenSeconds = Math.round((wordCount / 130) * 60);
  const timerLabel = `${Math.floor(timerSec / 60)}:${String(timerSec % 60).padStart(2, '0')}`;
  const appendSpoken = useCallback((text: string) => {
    if (!text) return;
    setDraft((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
  }, []);
  const dictation = useDictation(appendSpoken);
  const answeredText = turn.answer;
  const feedback = turn.feedback;
  const changed = draft.trim() !== answeredText.trim();

  const check = async () => {
    // Check waits until dictation stops: the last phrase arrives after stop().
    if (dictation.listening) return;
    setChecking(true);
    setError(null);
    setChecked('');
    try {
      const next = await answerMockInterview(interviewId, turn.position, draft.trim());
      onAnswered(next);
      const score = next.turns?.find((t) => t.position === turn.position)?.feedback?.score;
      setChecked(
        typeof score === 'number' ? `Answer checked: ${score} out of 100.` : 'Answer checked.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check your answer');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <section
        aria-labelledby={`q-${turn.position}`}
        className="jobs-card flex min-w-0 flex-col gap-3 p-4"
      >
        <div className="flex flex-wrap items-center gap-2 text-[length:var(--fs-2xs)] text-ink3">
          <span className="font-semibold uppercase tracking-wider">
            Question {turn.position} of {total}
          </span>
          {turn.category ? (
            <span className="rounded-full bg-panel2 px-2 py-0.5 font-medium text-ink2">
              {CATEGORY_LABEL[turn.category] ?? turn.category}
            </span>
          ) : null}
        </div>
        <h3
          id={`q-${turn.position}`}
          className="text-[length:var(--fs-lg)] font-semibold leading-snug text-ink"
        >
          {turn.question}
        </h3>
        {turn.rationale ? (
          <p className="text-[length:var(--fs-xs)] text-ink2">
            <span className="font-medium text-ink">Why they ask: </span>
            {turn.rationale}
          </p>
        ) : null}
        {turn.starGuidance ? (
          <p className="flex items-start gap-2 rounded-lg bg-panel2/60 px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
            <LightbulbIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
            {turn.starGuidance}
          </p>
        ) : null}

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim() && !checking) void check();
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={`answer-${turn.position}`}
              className="text-[length:var(--fs-xs)] font-medium text-ink"
            >
              Your answer
            </label>
            <div className="flex flex-wrap items-center gap-2 text-[length:var(--fs-2xs)] text-ink3">
              <span className="tabular-nums">
                {wordCount} {wordCount === 1 ? 'word' : 'words'}
                {wordCount > 0 ? ` · ~${spokenSeconds}s spoken` : ''}
              </span>
              <span aria-hidden>·</span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border border-edge px-1.5 py-0.5 tabular-nums',
                  timerSec === 0 ? 'border-warn text-warn' : 'text-ink2',
                )}
              >
                <ClockIcon className="size-3" aria-hidden />
                {timerLabel}
                <button
                  tabIndex={0}
                  type="button"
                  className="-my-1 ml-0.5 grid size-8 place-items-center rounded font-medium hover:text-ink sm:size-6"
                  onClick={() => setTimerRunning((r) => !r)}
                  aria-label={timerRunning ? 'Pause practice timer' : 'Start practice timer'}
                >
                  {timerRunning ? (
                    <PauseIcon className="size-3" aria-hidden />
                  ) : (
                    <PlayIcon className="size-3" aria-hidden />
                  )}
                </button>
                <button
                  tabIndex={0}
                  type="button"
                  className="-my-1 grid size-8 place-items-center rounded hover:text-ink sm:size-6"
                  onClick={() => {
                    setTimerRunning(false);
                    setTimerSec(120);
                  }}
                  aria-label="Reset practice timer"
                >
                  <RotateCcwIcon className="size-3" aria-hidden />
                </button>
              </span>
            </div>
          </div>
          <textarea
            id={`answer-${turn.position}`}
            className={cn(APPLY_TEXTAREA, 'min-h-40')}
            value={dictation.interim ? `${draft}${draft ? ' ' : ''}${dictation.interim}` : draft}
            placeholder="Answer as you would out loud. Situation, task, what you did, and the result."
            readOnly={dictation.listening}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            aria-keyshortcuts="Control+Enter Meta+Enter"
          />
          <p role="status" className="sr-only">
            {checked}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              tabIndex={0}
              type="submit"
              className={APPLY_BTN_PRIMARY}
              disabled={
                !draft.trim() || checking || dictation.listening || (!changed && !!feedback)
              }
              title={dictation.listening ? 'Stop dictating first' : undefined}
            >
              {checking ? (
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <CheckIcon className="size-3.5" aria-hidden />
              )}
              {feedback && changed ? 'Check new answer' : 'Check answer'}
            </button>
            {dictation.supported ? (
              <button
                tabIndex={0}
                type="button"
                className={cn(APPLY_BTN_SECONDARY, dictation.listening && 'border-bad text-bad')}
                aria-pressed={dictation.listening}
                onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
              >
                {dictation.listening ? (
                  <MicOffIcon className="size-3.5" aria-hidden />
                ) : (
                  <MicIcon className="size-3.5" aria-hidden />
                )}
                {dictation.listening ? 'Stop dictating' : 'Speak answer'}
              </button>
            ) : null}
            {turn.sampleAnswer ? (
              <button
                tabIndex={0}
                type="button"
                className={APPLY_BTN_SOFT}
                aria-expanded={showModel}
                onClick={() => setShowModel((v) => !v)}
              >
                {showModel ? 'Hide model answer' : 'Show model answer'}
              </button>
            ) : null}
          </div>
          {dictation.error ? (
            <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
              {dictation.error}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
              {error}
            </p>
          ) : null}
        </form>

        {showModel && turn.sampleAnswer ? (
          <div className="rounded-lg border border-edge px-3 py-2">
            <p className="text-[length:var(--fs-2xs)] font-semibold uppercase tracking-wider text-ink3">
              Model answer
            </p>
            {source === 'template' ? (
              <p className="text-[length:var(--fs-2xs)] text-ink3">
                An example of the shape. Swap in your own facts and numbers.
              </p>
            ) : null}
            <p className="mt-1 whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink2">
              {turn.sampleAnswer}
            </p>
          </div>
        ) : null}

        <div className="flex justify-between gap-2 border-t border-edge pt-3">
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={turn.position <= 1}
            onClick={() => onMove(turn.position - 1)}
          >
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            Previous
          </button>
          <button
            tabIndex={0}
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={turn.position >= total}
            onClick={() => onMove(turn.position + 1)}
          >
            Next
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </button>
        </div>
      </section>

      <FeedbackPanel turn={turn} stale={!!feedback && changed} />
    </div>
  );
}
