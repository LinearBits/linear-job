import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheckIcon, Loader2Icon, Trash2Icon } from 'lucide-react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  deleteApplicantScorecard,
  listApplicantScorecards,
  upsertApplicantScorecard,
  type ScorecardRecommendation,
} from './employerScorecardsApi';

const RECOMMENDATION_LABELS: Record<ScorecardRecommendation, string> = {
  strong_yes: 'Strong yes',
  yes: 'Yes',
  mixed: 'Mixed',
  no: 'No',
  strong_no: 'Strong no',
};

const DEFAULT_CRITERIA = ['Technical depth', 'Problem solving', 'Communication'] as const;

export function EmployerScorecardPanel({
  organizationId,
  submissionId,
}: {
  organizationId: string;
  submissionId: string;
}) {
  const runtime = useAppRuntime();
  const queryClient = useQueryClient(runtime.queryClient);
  const queryKey = ['employer', 'scorecards', organizationId, submissionId];

  const [stage, setStage] = useState('interview');
  const [overallScore, setOverallScore] = useState(4);
  const [recommendation, setRecommendation] = useState<ScorecardRecommendation>('yes');
  const [summary, setSummary] = useState('');
  const [criteria, setCriteria] = useState(() =>
    DEFAULT_CRITERIA.map((label) => ({ label, score: 4, note: '' })),
  );

  const query = useQuery(
    {
      queryKey,
      queryFn: () => listApplicantScorecards(organizationId, submissionId),
    },
    runtime.queryClient,
  );

  const saveMutation = useMutation(
    {
      mutationFn: () =>
        upsertApplicantScorecard(organizationId, submissionId, {
          stage: stage.trim(),
          overallScore,
          recommendation,
          rubric: criteria,
          summary,
        }),
      onSuccess: () => {
        setSummary('');
        void queryClient.invalidateQueries({ queryKey });
      },
    },
    runtime.queryClient,
  );

  const deleteMutation = useMutation(
    {
      mutationFn: (scorecardId: string) =>
        deleteApplicantScorecard(organizationId, submissionId, scorecardId),
      onSuccess: () => void queryClient.invalidateQueries({ queryKey }),
    },
    runtime.queryClient,
  );

  const resetSave = saveMutation.reset;
  const resetDelete = deleteMutation.reset;
  useEffect(() => {
    setStage('interview');
    setOverallScore(4);
    setRecommendation('yes');
    setSummary('');
    setCriteria(DEFAULT_CRITERIA.map((label) => ({ label, score: 4, note: '' })));
    resetSave();
    resetDelete();
  }, [submissionId, resetSave, resetDelete]);

  const confirmDelete = async (scorecardId: string) => {
    if (deleteMutation.isPending) return;
    if (
      !(await requestConfirm({
        title: 'Delete scorecard?',
        body: 'Remove this interview scorecard? This can’t be undone.',
        confirmLabel: 'Delete scorecard',
      }))
    ) {
      return;
    }
    deleteMutation.mutate(scorecardId);
  };

  const data = query.data;
  const cleanStage = stage.trim();

  return (
    <section
      aria-label="Structured interview scorecards"
      className="jobs-studio-surface grid gap-3 p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheckIcon className="size-4 text-[var(--jobs-green-ink)]" aria-hidden />
          <h3 className="text-sm font-semibold text-ink">Interview scorecards</h3>
        </div>
        {data && data.summary.count > 0 ? (
          <span className="text-xs font-medium tabular-nums text-ink2">
            {data.summary.count} submitted · avg {data.summary.averageScore.toFixed(1)} / 5
          </span>
        ) : null}
      </header>

      {query.isError ? (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs text-bad">
          <span>Could not load scorecards.</span>
          <button
            tabIndex={0}
            type="button"
            className="shrink-0 font-semibold text-accent hover:underline"
            onClick={() => void query.refetch()}
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Stage
          <input
            type="text"
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className="h-8 rounded-lg border border-edge bg-panel px-2.5 text-xs text-ink"
          />
        </label>
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Overall score
          <select
            value={overallScore}
            onChange={(e) => setOverallScore(Number(e.target.value))}
            className="h-8 rounded-lg border border-edge bg-panel px-2.5 text-xs text-ink"
          >
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} / 5
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Recommendation
          <select
            value={recommendation}
            onChange={(e) => setRecommendation(e.target.value as ScorecardRecommendation)}
            className="h-8 rounded-lg border border-edge bg-panel px-2.5 text-xs text-ink"
          >
            {(Object.keys(RECOMMENDATION_LABELS) as ScorecardRecommendation[]).map((rec) => (
              <option key={rec} value={rec}>
                {RECOMMENDATION_LABELS[rec]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-1.5">
        {criteria.map((item, idx) => (
          <div key={item.label} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="w-36 font-medium text-ink2">{item.label}</span>
            <select
              aria-label={`${item.label} score`}
              value={item.score}
              onChange={(e) =>
                setCriteria((prev) =>
                  prev.map((row, rIdx) =>
                    rIdx === idx ? { ...row, score: Number(e.target.value) } : row,
                  ),
                )
              }
              className="h-7 rounded-md border border-edge bg-panel px-2 text-xs tabular-nums text-ink"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Optional evidence note"
              value={item.note}
              onChange={(e) =>
                setCriteria((prev) =>
                  prev.map((row, rIdx) => (rIdx === idx ? { ...row, note: e.target.value } : row)),
                )
              }
              className="h-7 min-w-[10rem] flex-1 rounded-md border border-edge bg-panel px-2 text-xs text-ink"
            />
          </div>
        ))}
      </div>

      <textarea
        rows={2}
        placeholder="Summary signal, strengths, and open risks…"
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        className="w-full rounded-lg border border-edge bg-panel px-2.5 py-2 text-xs text-ink"
      />
      <div className="flex items-center justify-end gap-2">
        {saveMutation.isError ? (
          <span role="alert" className="mr-auto text-xs text-bad">
            Could not save scorecard.
          </span>
        ) : null}
        <button
          type="button"
          tabIndex={saveMutation.isPending || !cleanStage ? -1 : 0}
          disabled={saveMutation.isPending || !cleanStage}
          onClick={() => {
            if (!cleanStage) return;
            saveMutation.mutate();
          }}
          className="jobs-btn-hue"
        >
          {saveMutation.isPending ? (
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          ) : null}
          Save scorecard
        </button>
      </div>

      {deleteMutation.isError ? (
        <p role="alert" className="text-xs text-bad">
          Could not delete scorecard.
        </p>
      ) : null}

      {(data?.scorecards ?? []).length > 0 ? (
        <ul className="grid gap-2 border-t border-[var(--jobs-hairline)] pt-2.5">
          {(data?.scorecards ?? []).map((card) => (
            <li
              key={card.id}
              className="grid gap-1 rounded-lg border border-edge bg-panel p-2.5 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold text-ink">{card.stage}</span>
                <span className="jobs-tag tabular-nums">{card.overallScore}/5</span>
                <span className="jobs-tag">
                  {RECOMMENDATION_LABELS[card.recommendation] ?? card.recommendation}
                </span>
                <button
                  type="button"
                  tabIndex={deleteMutation.isPending ? -1 : 0}
                  disabled={deleteMutation.isPending}
                  aria-label="Delete scorecard"
                  onClick={() => void confirmDelete(card.id)}
                  className="ml-auto text-ink3 hover:text-bad disabled:opacity-50"
                >
                  <Trash2Icon className="size-3.5" aria-hidden />
                </button>
              </div>
              {card.summary ? <p className="text-ink2">{card.summary}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
