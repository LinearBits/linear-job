import { resumeLabel } from '@jobs/shell/resumes/library/resumeSummary';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRoundIcon, Loader2Icon, PlayIcon, Trash2Icon } from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { formatShortDate } from '@jobs/lib/format';
import { listResumesResult, type ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import { preferredAIProvider, useAIProviderStatus } from '@jobs/shell/settings/useAIProviderStatus';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import { applicationCompany, applicationTitle } from '../../applications/applicationText';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SOFT,
  APPLY_INPUT,
  APPLY_LABEL,
  APPLY_TEXTAREA,
} from '@jobs/shell/apply/applyUi';
import {
  createMockInterview,
  deleteMockInterview,
  listMockInterviews,
  type MockInterview,
  type MockInterviewDifficulty,
  type MockInterviewFocus,
} from './mockInterviewApi';

type SourceMode = 'pipeline' | 'paste';

const STATUS_ORDER: Record<string, number> = { interviewing: 0, applied: 1, offer: 2, saved: 3 };

export function mockInterviewPath(id?: string): string {
  return id ? `${JOBS_PATHS.mockInterviews}/${encodeURIComponent(id)}` : JOBS_PATHS.mockInterviews;
}

function MockInterviewAILink() {
  const connectAI = useJobsConnectAIOptional();
  if (connectAI) {
    return (
      <button
        tabIndex={0}
        type="button"
        onClick={() =>
          connectAI.openConnectAi({
            reason:
              'Connect your LLM provider for tailored mock interview questions on your own tokens.',
          })
        }
        className="inline-flex items-center gap-1 font-medium text-ink2 underline hover:text-ink"
      >
        <KeyRoundIcon className="size-3" aria-hidden />
        Connect LLM
      </button>
    );
  }
  return (
    <Link
      to={`${JOBS_PATHS.settings}#ai-keys`}
      className="inline-flex items-center gap-1 font-medium text-ink2 underline hover:text-ink"
    >
      <KeyRoundIcon className="size-3" aria-hidden />
      AI keys
    </Link>
  );
}

function MockInterviewAINote() {
  const { status, providers } = useAIProviderStatus(true);
  const active = status ? preferredAIProvider(status) : undefined;
  if (active) {
    const label = providers.find((provider) => provider.id === active)?.label ?? 'your LLM';
    return <span>Questions and feedback come from {label}.</span>;
  }
  return (
    <>
      <span>Uses your connected LLM when set; otherwise template questions.</span>
      <MockInterviewAILink />
    </>
  );
}

function scoreTone(score: number): string {
  if (score >= 75) return 'bg-good/10 text-good';
  if (score >= 50) return 'bg-warn/10 text-warn';
  return 'bg-bad/10 text-bad';
}

/** Mock interviews: start one for a role, and pick up or review past ones. */
export function MockInterviewsList() {
  const runtime = useAppRuntime();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const listQuery = useQuery(
    {
      queryKey: ['jobs', 'mock-interviews'],
      queryFn: ({ signal }) => listMockInterviews(signal),
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const items: MockInterview[] | null = listQuery.isPending ? null : (listQuery.data ?? []);
  const error =
    deleteError ??
    (listQuery.isError
      ? listQuery.error instanceof Error
        ? listQuery.error.message
        : 'Could not load your mock interviews'
      : null);

  const remove = async (id: string) => {
    if (deleting) return;
    setDeleting(id);
    setDeleteError(null);
    try {
      await deleteMockInterview(id);
      runtime.queryClient.setQueryData<MockInterview[]>(
        ['jobs', 'mock-interviews'],
        (prev) => prev?.filter((item) => item.id !== id) ?? prev,
      );
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete that interview');
    } finally {
      setDeleting(null);
      setConfirming(null);
    }
  };

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <NewMockInterviewForm />
      <section
        aria-labelledby="mock-history-title"
        className="jobs-card flex min-w-0 flex-col gap-2.5 p-3.5"
      >
        <h2 id="mock-history-title" className="text-[length:var(--fs-sm)] font-semibold text-ink">
          Your mock interviews
        </h2>
        {error ? (
          <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
            {error}
          </p>
        ) : null}
        {items === null ? (
          <div role="status" aria-label="Loading your mock interviews" className="grid gap-1.5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-4/5" />
          </div>
        ) : items.length === 0 ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            <span className="font-medium text-ink2">No mock interviews yet</span>
            <span aria-hidden> · </span>
            Start one and get feedback on every answer.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-edge rounded-xl border border-edge">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[length:var(--fs-sm)] font-medium text-ink">
                    {item.title || 'Mock interview'}
                    {item.company ? ` · ${item.company}` : ''}
                  </p>
                  <p className="text-[length:var(--fs-2xs)] tabular-nums text-ink3">
                    {item.status === 'completed'
                      ? `Finished · ${item.total} questions`
                      : `${item.answered} of ${item.total} answered`}
                    {' · '}
                    {formatShortDate(item.createdAt, { empty: '' })}
                    {item.source === 'template' ? ' · template questions' : ''}
                  </p>
                </div>
                {typeof item.score === 'number' ? (
                  <span
                    title="Average score across your answers"
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[length:var(--fs-2xs)] font-semibold tabular-nums',
                      scoreTone(item.score),
                    )}
                  >
                    <span className="sr-only">Score </span>
                    {item.score}/100
                  </span>
                ) : null}
                {confirming === item.id ? (
                  <span className="flex items-center gap-1.5">
                    <span className="text-[length:var(--fs-2xs)] text-ink2">Delete it?</span>
                    <button
                      tabIndex={deleting === item.id ? -1 : 0}
                      type="button"
                      className={cn(APPLY_BTN_SOFT, 'text-bad')}
                      disabled={deleting === item.id}
                      onClick={() => void remove(item.id)}
                    >
                      {deleting === item.id ? 'Deleting…' : 'Delete'}
                    </button>
                    <button
                      tabIndex={0}
                      type="button"
                      className={APPLY_BTN_SOFT}
                      onClick={() => setConfirming(null)}
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Link
                      to={mockInterviewPath(item.id)}
                      className={APPLY_BTN_SOFT}
                      aria-label={`${item.status === 'completed' ? 'Review' : 'Continue'} ${
                        item.title || 'mock interview'
                      }`}
                    >
                      {item.status === 'completed' ? 'Review' : 'Continue'}
                    </Link>
                    <button
                      tabIndex={0}
                      type="button"
                      className={APPLY_BTN_SOFT}
                      aria-label={`Delete mock interview for ${item.title || 'this role'}`}
                      onClick={() => setConfirming(item.id)}
                    >
                      <Trash2Icon className="size-3.5" aria-hidden />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function NewMockInterviewForm() {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const baseId = useId();
  const presetApplication = params.get('applicationId') ?? '';
  const presetJobId = params.get('jobId') ?? '';
  const presetTitle = params.get('title') ?? '';
  const presetCompany = params.get('company') ?? '';
  const presetDescription = params.get('description') ?? '';
  const presetResumeId = params.get('resumeId') ?? '';
  const hasPresetRole = Boolean(presetJobId || presetTitle || presetDescription);

  const [mode, setMode] = useState<SourceMode>(
    hasPresetRole && !presetApplication ? 'paste' : 'pipeline',
  );
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [resumeId, setResumeId] = useState(presetResumeId);
  const [applicationId, setApplicationId] = useState(presetApplication);
  const [title, setTitle] = useState(presetTitle);
  const [company, setCompany] = useState(presetCompany);
  const [description, setDescription] = useState(presetDescription);
  const [focus, setFocus] = useState<MockInterviewFocus>('mixed');
  const [difficulty, setDifficulty] = useState<MockInterviewDifficulty>('mid');
  const [questionCount, setQuestionCount] = useState<number>(6);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sourcesQuery = useQuery(
    {
      queryKey: ['jobs', 'mock-interview-sources'],
      queryFn: async () => {
        const [resumeResult, page] = await Promise.all([
          listResumesResult().catch(() => null),
          fetchApplicationsPage(100).catch(() => null),
        ]);
        const nextResumes: ResumeSummary[] = resumeResult?.ok ? resumeResult.data : [];
        const apps = (page?.applications ?? [])
          .filter((app) => app.status !== 'rejected' && app.status !== 'withdrawn')
          .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9));
        return { resumes: nextResumes, applications: apps };
      },
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    if (!sourcesQuery.data) return;
    const { resumes: nextResumes, applications: apps } = sourcesQuery.data;
    setResumes(nextResumes);
    setResumeId((current) => current || nextResumes[0]?.id || '');
    setApplications(apps);
    // A preset the list does not hold (beyond the first page, or closed)
    // would start an interview for a role the picker is not showing.
    setApplicationId((current) =>
      current && apps.some((a) => a.id === current) ? current : apps[0]?.id || '',
    );
    if (apps.length === 0 || (hasPresetRole && !presetApplication)) setMode('paste');
    setLoading(false);
  }, [sourcesQuery.data, hasPresetRole, presetApplication]);

  const canStart =
    mode === 'pipeline' ? applicationId !== '' : title.trim() !== '' || description.trim() !== '';

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const interview = await createMockInterview({
        ...(resumeId ? { resumeId } : {}),
        ...(focus !== 'mixed' ? { focus } : {}),
        ...(difficulty !== 'mid' ? { difficulty } : {}),
        questionCount,
        ...(mode === 'pipeline'
          ? { applicationId }
          : {
              ...(presetJobId ? { jobId: presetJobId } : {}),
              title: title.trim(),
              company: company.trim(),
              jobDescription: description.trim(),
            }),
      });
      void navigate(mockInterviewPath(interview.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the mock interview');
      setStarting(false);
    }
  };

  return (
    <section aria-labelledby={`${baseId}-title`} className="jobs-card flex flex-col gap-3 p-3.5">
      <div>
        <h2 id={`${baseId}-title`} className="text-[length:var(--fs-sm)] font-semibold text-ink">
          Start a mock interview
        </h2>
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Questions written for your résumé and the role.
        </p>
      </div>
      {loading ? (
        <div role="status" aria-label="Loading your résumés and roles" className="grid gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-2/3" />
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canStart && !starting) void start();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Résumé</span>
            <select
              className={APPLY_INPUT}
              value={resumeId}
              onChange={(e) => setResumeId(e.target.value)}
            >
              {resumes.length === 0 ? (
                <option value="">No résumé (general questions)</option>
              ) : null}
              {resumes.map((resume) => (
                <option key={resume.id} value={resume.id}>
                  {resumeLabel(resume)}
                </option>
              ))}
            </select>
          </label>

          <fieldset className="flex flex-col gap-2">
            <legend className={cn(APPLY_LABEL, 'mb-1')}>Interviewing for</legend>
            <div
              className="flex flex-wrap gap-1.5"
              role="radiogroup"
              aria-label="Where the role comes from"
              onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                if (applications.length === 0) return;
                e.preventDefault();
                const next: SourceMode = mode === 'pipeline' ? 'paste' : 'pipeline';
                setMode(next);
                e.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus();
              }}
            >
              {(
                [
                  ['pipeline', 'A role in my pipeline'],
                  ['paste', 'Paste a job'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  data-mode={value}
                  tabIndex={mode === value ? 0 : -1}
                  disabled={value === 'pipeline' && applications.length === 0}
                  className={cn(
                    'min-h-9 rounded-lg border px-2.5 py-1.5 text-[length:var(--fs-xs)] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]',
                    mode === value
                      ? 'border-ink bg-panel2 text-ink'
                      : 'border-edge text-ink2 hover:bg-panel2/50 disabled:opacity-50',
                  )}
                  onClick={() => setMode(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === 'pipeline' ? (
              <label className="flex flex-col gap-1">
                <span className="sr-only">Role</span>
                <select
                  className={APPLY_INPUT}
                  value={applicationId}
                  onChange={(e) => setApplicationId(e.target.value)}
                >
                  {applications.map((app) => (
                    <option key={app.id} value={app.id}>
                      {applicationTitle(app)} · {applicationCompany(app)}
                      {app.status === 'interviewing' ? ' (interviewing)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className={APPLY_LABEL}>Role</span>
                    <input
                      className={APPLY_INPUT}
                      value={title}
                      placeholder="Senior Backend Engineer"
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={APPLY_LABEL}>Company</span>
                    <input
                      className={APPLY_INPUT}
                      value={company}
                      placeholder="Optional"
                      onChange={(e) => setCompany(e.target.value)}
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1">
                  <span className={APPLY_LABEL}>Job description</span>
                  <textarea
                    className={cn(APPLY_TEXTAREA, 'min-h-28')}
                    value={description}
                    placeholder="Paste the posting so the questions match it"
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
              </div>
            )}
          </fieldset>

          <div className="grid gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className={APPLY_LABEL}>Focus</span>
              <select
                className={APPLY_INPUT}
                value={focus}
                onChange={(e) => setFocus(e.target.value as MockInterviewFocus)}
              >
                <option value="mixed">Mixed</option>
                <option value="behavioral">Behavioral</option>
                <option value="technical">Technical</option>
                <option value="system_design">System design</option>
                <option value="leadership">Leadership</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={APPLY_LABEL}>Level</span>
              <select
                className={APPLY_INPUT}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as MockInterviewDifficulty)}
              >
                <option value="junior">Junior</option>
                <option value="mid">Mid-level</option>
                <option value="senior">Senior</option>
                <option value="staff">Staff+</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={APPLY_LABEL}>Questions</span>
              <select
                className={APPLY_INPUT}
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
              >
                <option value={5}>5 questions</option>
                <option value={6}>6 questions</option>
                <option value={8}>8 questions</option>
                <option value={10}>10 questions</option>
              </select>
            </label>
          </div>

          {error ? (
            <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
              {error}
            </p>
          ) : null}
          <button
            tabIndex={!canStart || starting ? -1 : 0}
            type="submit"
            className={cn(APPLY_BTN_PRIMARY, 'self-start')}
            disabled={!canStart || starting}
          >
            {starting ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <PlayIcon className="size-3.5" aria-hidden />
            )}
            {starting ? 'Writing your questions…' : 'Start mock interview'}
          </button>
          <p className="flex flex-wrap items-center gap-1.5 text-[length:var(--fs-2xs)] text-ink3">
            <MockInterviewAINote />
          </p>
        </form>
      )}
    </section>
  );
}
