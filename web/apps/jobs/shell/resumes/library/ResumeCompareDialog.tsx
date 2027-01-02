import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Columns2Icon, Loader2Icon } from 'lucide-react';
import { hasImpactMetric } from '@/lib/resume/resumeGrade';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import type { Resume, ResumeSummary } from '../data/resumesApi';
import { coachResume, formatMonths } from '../coach/resumeCoach';
import { countResumeContent, estimateResumePages } from '../customize/resumeEditorInsights';
import { scoreResume } from '../resumeScore';
import { bulletList } from '../resumeEditorHelpers';

interface CompareStats {
  strength: number;
  polish: number;
  pages: number;
  words: number;
  bullets: number;
  quantified: number;
  roles: number;
  experience: number;
  fixes: number;
  skills: string[];
}

export function compareStats(resume: Resume): CompareStats {
  const mapping = resume.mapping;
  const coach = coachResume(mapping);
  const counts = countResumeContent(mapping);
  const bullets = [...(mapping.experience ?? []), ...(mapping.projects ?? [])].flatMap((entry) =>
    bulletList(entry.bullets).map((b) => b.text),
  );
  const quantified = bullets.filter((text) => hasImpactMetric(text)).length;
  return {
    strength: scoreResume(mapping).overallScore,
    polish: coach.polish,
    pages: estimateResumePages(mapping).estimatedPageCount,
    words: counts.wordCount,
    bullets: bullets.length,
    quantified: bullets.length ? Math.round((quantified / bullets.length) * 100) : 0,
    roles: (mapping.experience ?? []).length,
    experience: coach.timeline.coveredMonths,
    fixes: coach.counts.critical + coach.counts.warning,
    skills: [...new Set((mapping.skills ?? []).map((skill) => skill.name.trim()).filter(Boolean))],
  };
}

type Row = {
  label: string;
  value: (stats: CompareStats) => string;
  /** Which way is better, for the green highlight. */
  better?: (stats: CompareStats) => number;
};

const ROWS: readonly Row[] = [
  { label: 'Strength', value: (s) => `${s.strength}/100`, better: (s) => s.strength },
  { label: 'Writing polish', value: (s) => `${s.polish}/100`, better: (s) => s.polish },
  { label: 'Findings to fix', value: (s) => String(s.fixes), better: (s) => -s.fixes },
  { label: 'Quantified bullets', value: (s) => `${s.quantified}%`, better: (s) => s.quantified },
  { label: 'Estimated length', value: (s) => `${s.pages} page${s.pages === 1 ? '' : 's'}` },
  { label: 'Words', value: (s) => s.words.toLocaleString() },
  { label: 'Bullets', value: (s) => String(s.bullets) },
  { label: 'Roles', value: (s) => String(s.roles) },
  {
    label: 'Experience covered',
    value: (s) => (s.experience ? formatMonths(s.experience) : '—'),
  },
  { label: 'Skills listed', value: (s) => String(s.skills.length) },
];

function useLoadedResume(
  id: string,
  load: (id: string) => Promise<Resume | null>,
): { resume: Resume | null; loading: boolean; error: boolean } {
  const runtime = useAppRuntime();
  const query = useQuery(
    {
      queryKey: ['resumes', 'compare-item', id],
      queryFn: () => load(id),
      enabled: Boolean(id),
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  if (!id) return { resume: null, loading: false, error: false };
  if (query.isPending) return { resume: null, loading: true, error: false };
  return {
    resume: query.data ?? null,
    loading: false,
    error: query.isError || !query.data,
  };
}

/**
 * Two résumés side by side: strength, polish, length, quantification, and
 * which skills each one carries that the other doesn't — so you know which
 * source to tailor from.
 */
export function ResumeCompareDialog({
  open,
  onClose,
  resumes,
  load,
}: {
  open: boolean;
  onClose: () => void;
  resumes: readonly ResumeSummary[];
  load: (id: string) => Promise<Resume | null>;
}) {
  const [first, setLeftId] = useState(resumes[0]?.id ?? '');
  const [second, setRightId] = useState(resumes[1]?.id ?? '');
  // A refresh can remove a choice while the switcher is open. Keep two distinct documents.
  const leftId = resumes.some((item) => item.id === first) ? first : (resumes[0]?.id ?? '');
  const rightId =
    second !== leftId && resumes.some((item) => item.id === second)
      ? second
      : (resumes.find((item) => item.id !== leftId)?.id ?? '');

  const left = useLoadedResume(open ? leftId : '', load);
  const right = useLoadedResume(open ? rightId : '', load);
  const leftStats = useMemo(() => (left.resume ? compareStats(left.resume) : null), [left.resume]);
  const rightStats = useMemo(
    () => (right.resume ? compareStats(right.resume) : null),
    [right.resume],
  );
  const skills = useMemo(() => {
    if (!leftStats || !rightStats) return null;
    const a = new Set(leftStats.skills.map((s) => s.toLowerCase()));
    const b = new Set(rightStats.skills.map((s) => s.toLowerCase()));
    return {
      onlyLeft: leftStats.skills.filter((s) => !b.has(s.toLowerCase())),
      both: leftStats.skills.filter((s) => b.has(s.toLowerCase())),
      onlyRight: rightStats.skills.filter((s) => !a.has(s.toLowerCase())),
    };
  }, [leftStats, rightStats]);

  const title = (id: string) => resumes.find((r) => r.id === id)?.title || 'Untitled résumé';
  const loading = left.loading || right.loading;

  return (
    <JobsDialog
      open={open}
      onClose={onClose}
      size="xlarge"
      hue="indigo"
      icon={Columns2Icon}
      title="Compare résumés"
      subtitle="Compare strengths, experience and skills."
      loading={loading}
      padded={false}
      className="max-w-3xl"
    >
      <div className="resume-compare">
        <div className="resume-compare__pickers">
          <select
            id="resume-compare-first"
            name="firstResume"
            value={leftId}
            onChange={(event) => {
              if (event.target.value === rightId) setRightId(leftId);
              setLeftId(event.target.value);
            }}
            aria-label="First résumé"
          >
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || 'Untitled résumé'}
              </option>
            ))}
          </select>
          <select
            id="resume-compare-second"
            name="secondResume"
            value={rightId}
            onChange={(event) => {
              if (event.target.value === leftId) setLeftId(rightId);
              setRightId(event.target.value);
            }}
            aria-label="Second résumé"
          >
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || 'Untitled résumé'}
              </option>
            ))}
          </select>
        </div>
        <div className="resume-compare__body">
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-ink3" role="status">
              <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
              Loading résumés…
            </p>
          ) : left.error || right.error || !leftStats || !rightStats ? (
            <p className="text-xs text-bad" role="alert">
              Couldn’t open one of these résumés — try another pair.
            </p>
          ) : (
            <>
              <table className="resume-compare__table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Measure</span>
                    </th>
                    <th scope="col" className="text-ink">
                      {title(leftId)}
                    </th>
                    <th scope="col" className="text-ink">
                      {title(rightId)}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((row) => {
                    const a = row.better?.(leftStats);
                    const b = row.better?.(rightStats);
                    return (
                      <tr key={row.label}>
                        <th scope="row">{row.label}</th>
                        <td
                          data-better={a !== undefined && b !== undefined && a > b ? '' : undefined}
                        >
                          {row.value(leftStats)}
                        </td>
                        <td
                          data-better={a !== undefined && b !== undefined && b > a ? '' : undefined}
                        >
                          {row.value(rightStats)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {skills ? (
                <div className="resume-compare__skills">
                  {(
                    [
                      [`Only in ${title(leftId)}`, skills.onlyLeft, 'warn'],
                      ['In both', skills.both, 'good'],
                      [`Only in ${title(rightId)}`, skills.onlyRight, 'warn'],
                    ] as const
                  ).map(([label, list, tone], index) => (
                    <div key={index} className="resume-panel__section min-w-0">
                      <h3 className="resume-panel__heading min-w-0" title={label}>
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        <span className="resume-panel__heading-aside shrink-0">{list.length}</span>
                      </h3>
                      {list.length ? (
                        <div className="resume-chips">
                          {list.slice(0, 30).map((skill) => (
                            <span key={skill} className="resume-chip" data-tone={tone}>
                              {skill}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="resume-panel__hint">None.</p>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </JobsDialog>
  );
}
