import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_TEXTAREA,
} from '@jobs/shell/apply/applyUi';
import { mockInterviewPath } from './MockInterviewsList';
import {
  answerMockInterview,
  getMockInterview,
  type MockInterview,
  type MockInterviewTurn,
} from './mockInterviewApi';
import { useDictation } from './useDictation';

const STAR_PARTS = [
  ['situation', 'Situation'],
  ['task', 'Task'],
  ['action', 'Action'],
  ['result', 'Result'],
] as const;

const CATEGORY_LABEL: Record<string, string> = {
  behavioral: 'Behavioral',
  technical: 'Technical',
  leadership: 'Leadership',
  system_design: 'System design',
};

function scoreTone(score: number): string {
  if (score >= 75) return 'text-good';
  if (score >= 50) return 'text-warn';
  return 'text-bad';
}

function firstOpenPosition(interview: MockInterview): number {
  const open = interview.turns?.find((t) => !t.answeredAt);
  return open?.position ?? 1;
}

/** One mock interview: answer each question, check it, and read the summary. */
export function MockInterviewSession({ id }: { id: string }) {
  const [interview, setInterview] = useState<MockInterview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [position, setPosition] = useState(1);
  // Unchecked answers by "<interview>-<question>", kept while moving around.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showSummary, setShowSummary] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setInterview(null);
    setLoadError(null);
    getMockInterview(id, ctrl.signal)
      .then((next) => {
        if (ctrl.signal.aborted) return;
        setInterview(next);
        setShowSummary(next.status === 'completed');
        setPosition(firstOpenPosition(next));
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoadError(
          err instanceof ApiRequestError && err.status === 404
            ? 'This mock interview no longer exists. It may have been deleted.'
            : err instanceof Error
              ? err.message
              : 'Could not load this mock interview.',
        );
      });
    return () => ctrl.abort();
  }, [id]);

  const onAnswered = useCallback((next: MockInterview) => {
    setInterview(next);
    if (next.status === 'completed') setShowSummary(true);
  }, []);

  if (loadError) {
    return (
      <div className="jobs-card flex flex-col gap-2 p-4">
        <p role="alert" className="text-[length:var(--fs-sm)] text-bad">
          {loadError}
        </p>
        <Link to={mockInterviewPath()} className={cn(APPLY_BTN_SOFT, 'self-start')}>
          Back to mock interviews
        </Link>
      </div>
    );
  }
  if (!interview) {
    return (
      <div role="status" aria-label="Loading your mock interview" className="grid gap-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const turns = interview.turns ?? [];
  const turn = turns.find((t) => t.position === position) ?? turns[0];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="jobs-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <Link
            to={mockInterviewPath()}
            className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] text-ink3 hover:text-ink"
          >
            <ArrowLeft className="size-3" aria-hidden />
            All mock interviews
          </Link>
          <h2 className="truncate text-[length:var(--fs-md)] font-semibold text-ink">
            {interview.title || 'Mock interview'}
            {interview.company ? ` · ${interview.company}` : ''}
          </h2>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            {interview.answered} of {interview.total} answered
            {interview.source === 'ai' ? ' · questions written by AI' : ' · template questions'}
          </p>
        </div>
        <nav aria-label="Questions" className="flex flex-wrap gap-1">
          {turns.map((t) => (
            <button
              key={t.position}
              type="button"
              aria-label={`Question ${t.position}${t.answeredAt ? ', answered' : ''}`}
              aria-current={!showSummary && t.position === turn?.position ? 'step' : undefined}
              className={cn(
                'grid size-9 place-items-center rounded-full border text-[length:var(--fs-2xs)] font-semibold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))] sm:size-7',
                !showSummary && t.position === turn?.position
                  ? 'border-ink bg-ink text-panel'
                  : t.answeredAt
                    ? 'border-good/40 bg-good/10 text-good'
                    : 'border-edge text-ink2 hover:bg-panel2',
              )}
              onClick={() => {
                setPosition(t.position);
                setShowSummary(false);
              }}
            >
              {t.position}
            </button>
          ))}
          {interview.status === 'completed' ? (
            <button
              type="button"
              className={cn(APPLY_BTN_SOFT, showSummary && 'border-ink')}
              onClick={() => setShowSummary(true)}
            >
              Summary
            </button>
          ) : null}
        </nav>
      </div>

      {showSummary && interview.status === 'completed' ? (
        <MockInterviewSummary
          interview={interview}
          onReview={(p) => {
            setPosition(p);
            setShowSummary(false);
          }}
        />
      ) : turn ? (
        <QuestionCard
          key={`${interview.id}-${turn.position}`}
          interviewId={interview.id}
          source={interview.source}
          turn={turn}
          total={turns.length}
          initialDraft={drafts[`${interview.id}-${turn.position}`] ?? turn.answer}
          onDraftChange={(text) =>
            setDrafts((prev) => ({ ...prev, [`${interview.id}-${turn.position}`]: text }))
          }
          onAnswered={onAnswered}
          onMove={(next) => setPosition(next)}
        />
      ) : null}
    </div>
  );
}

function QuestionCard({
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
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
                <Clock className="size-3" aria-hidden />
                {timerLabel}
                <button
                  type="button"
                  className="-my-1 ml-0.5 grid size-8 place-items-center rounded font-medium hover:text-ink sm:size-6"
                  onClick={() => setTimerRunning((r) => !r)}
                  aria-label={timerRunning ? 'Pause practice timer' : 'Start practice timer'}
                >
                  {timerRunning ? (
                    <Pause className="size-3" aria-hidden />
                  ) : (
                    <Play className="size-3" aria-hidden />
                  )}
                </button>
                <button
                  type="button"
                  className="-my-1 grid size-8 place-items-center rounded hover:text-ink sm:size-6"
                  onClick={() => {
                    setTimerRunning(false);
                    setTimerSec(120);
                  }}
                  aria-label="Reset practice timer"
                >
                  <RotateCcw className="size-3" aria-hidden />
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
              type="submit"
              className={APPLY_BTN_PRIMARY}
              disabled={
                !draft.trim() || checking || dictation.listening || (!changed && !!feedback)
              }
              title={dictation.listening ? 'Stop dictating first' : undefined}
            >
              {checking ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Check className="size-3.5" aria-hidden />
              )}
              {feedback && changed ? 'Check new answer' : 'Check answer'}
            </button>
            {dictation.supported ? (
              <button
                type="button"
                className={cn(APPLY_BTN_SECONDARY, dictation.listening && 'border-bad text-bad')}
                aria-pressed={dictation.listening}
                onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
              >
                {dictation.listening ? (
                  <MicOff className="size-3.5" aria-hidden />
                ) : (
                  <Mic className="size-3.5" aria-hidden />
                )}
                {dictation.listening ? 'Stop dictating' : 'Speak answer'}
              </button>
            ) : null}
            {turn.sampleAnswer ? (
              <button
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
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={turn.position <= 1}
            onClick={() => onMove(turn.position - 1)}
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Previous
          </button>
          <button
            type="button"
            className={APPLY_BTN_SOFT}
            disabled={turn.position >= total}
            onClick={() => onMove(turn.position + 1)}
          >
            Next
            <ArrowRight className="size-3.5" aria-hidden />
          </button>
        </div>
      </section>

      <FeedbackPanel turn={turn} stale={!!feedback && changed} />
    </div>
  );
}

function FeedbackPanel({ turn, stale }: { turn: MockInterviewTurn; stale: boolean }) {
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
                <Check className="size-3" aria-hidden />
              ) : (
                <X className="size-3" aria-hidden />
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
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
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

function MockInterviewSummary({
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
            Average of {turns.length} answers. Answer any question again to raise it.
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
