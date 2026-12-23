import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import { ArrowLeftIcon } from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { APPLY_BTN_SOFT } from '@jobs/shell/apply/applyUi';
import { mockInterviewPath } from './MockInterviewsList';
import { getMockInterview, type MockInterview } from './mockInterviewApi';
import { MockInterviewSummary } from './MockInterviewPanels';
import { QuestionCard } from './MockInterviewQuestionCard';

function firstOpenPosition(interview: MockInterview): number {
  const open = interview.turns?.find((t) => !t.answeredAt);
  return open?.position ?? 1;
}

/** One mock interview: answer each question, check it, and read the summary. */
export function MockInterviewSession({ id }: { id: string }) {
  const runtime = useAppRuntime();
  const [navState, setNavState] = useState<{
    id: string;
    position: number;
    showSummary: boolean;
  } | null>(null);
  // Unchecked answers by "<interview>-<question>", kept while moving around.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const interviewQuery = useQuery(
    {
      queryKey: ['jobs', 'mock-interview', id],
      queryFn: ({ signal }) => getMockInterview(id, signal),
      staleTime: 0,
    },
    runtime.queryClient,
  );

  const interview: MockInterview | null = interviewQuery.data ?? null;
  const loadError = interviewQuery.isError
    ? interviewQuery.error instanceof ApiRequestError && interviewQuery.error.status === 404
      ? 'This mock interview no longer exists. It may have been deleted.'
      : interviewQuery.error instanceof Error
        ? interviewQuery.error.message
        : 'Could not load this mock interview.'
    : null;
  const position =
    navState?.id === id ? navState.position : interview ? firstOpenPosition(interview) : 1;
  const showSummary =
    navState?.id === id ? navState.showSummary : interview?.status === 'completed';

  const setPosition = useCallback(
    (nextPosition: number) =>
      setNavState((prev) => ({
        id,
        position: nextPosition,
        showSummary: prev?.id === id ? prev.showSummary : false,
      })),
    [id],
  );
  const setShowSummary = useCallback(
    (nextShow: boolean) =>
      setNavState((prev) => ({
        id,
        position: prev?.id === id ? prev.position : interview ? firstOpenPosition(interview) : 1,
        showSummary: nextShow,
      })),
    [id, interview],
  );

  const onAnswered = useCallback(
    (next: MockInterview) => {
      const currentPos =
        navState?.id === id ? navState.position : interview ? firstOpenPosition(interview) : 1;
      runtime.queryClient.setQueryData(['jobs', 'mock-interview', id], next);
      setNavState({
        id,
        position: currentPos,
        showSummary:
          next.status === 'completed'
            ? true
            : navState?.id === id
              ? navState.showSummary
              : false,
      });
    },
    [id, interview, navState, runtime.queryClient],
  );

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
            <ArrowLeftIcon className="size-3" aria-hidden />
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
              tabIndex={0}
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
                setNavState({ id, position: t.position, showSummary: false });
              }}
            >
              {t.position}
            </button>
          ))}
          {interview.status === 'completed' ? (
            <button
              tabIndex={0}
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
            setNavState({ id, position: p, showSummary: false });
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
