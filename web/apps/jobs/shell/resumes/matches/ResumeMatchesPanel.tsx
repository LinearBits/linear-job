import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ArrowRightIcon } from 'lucide-react';
import { openAuthDialog } from '@/platform/session/authDialogStore';
import { searchPath } from '@jobs/jobsPaths';
import type { ResumeMapping, ResumeSkill } from '../data/resumesApi';
import { getApplication, type Application } from '@jobs/shell/jobs/data/jobsApi';
import { skillDedupKey } from '@jobs/shell/jobs/data/skillSpans';
import { collectBullets, termPattern } from '../coach/resumeCoachText';
import { TrackerPicker } from '../studio/TailorPanelParts';
import { MAX_JOB_DESCRIPTION, targetLabel } from '../studio/targetJob';
import { trackedTarget } from '../studio/trackedTarget';
import type { StudioTailorState } from '../studio/useStudioTailor';
import type { TargetJobState } from '../studio/useTargetJob';

interface Props {
  resumeId: string;
  skills: readonly ResumeSkill[];
  isAnonymous: boolean;
  target: TargetJobState;
  mapping: ResumeMapping;
  tailor: StudioTailorState;
  onOpenTailored: () => void;
}

export function ResumeMatchesPanel(props: Props) {
  if (props.isAnonymous) {
    const labels = new Map<string, string>();
    for (const { name } of [...props.skills].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))) {
      const skill = name.trim();
      if (skill && !labels.has(skill.toLowerCase())) labels.set(skill.toLowerCase(), skill);
      if (labels.size === 5) break;
    }
    const query = labels.size ? `?skills=${encodeURIComponent([...labels.keys()].join(','))}` : '';
    return (
      <section className="resume-panel flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-ink">
          {labels.size ? 'Browse by skill' : 'Explore openings'}
        </h3>
        {labels.size > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {[...labels].map(([key, name]) => (
              <li key={key}>
                <Link
                  className="jobs-btn-soft"
                  to={searchPath(`?skills=${encodeURIComponent(key)}`)}
                >
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link to={searchPath(query)} className="jobs-btn-hue">
          {labels.size ? 'Browse jobs with these skills' : 'Browse jobs'}
          <ArrowRightIcon className="size-4" aria-hidden />
        </Link>
        <div className="border-t border-edge pt-3 text-xs leading-relaxed text-ink2">
          <p>
            Your draft stays on this device. Sign in to save résumés and score pasted job
            descriptions.
          </p>
          <button
            tabIndex={0}
            type="button"
            onClick={() => openAuthDialog({ source: 'jobs-resume-matches' })}
            className="jobs-btn-soft mt-3"
          >
            Sign in
          </button>
        </div>
      </section>
    );
  }
  return (
    <div className="resume-panel resume-matches-panel">
      <TrackedMatches key={props.resumeId} {...props} />
    </div>
  );
}

function TrackedMatches({
  resumeId,
  target,
  mapping,
  tailor,
  onOpenTailored,
}: {
  resumeId: string;
  target: TargetJobState;
  mapping: ResumeMapping;
  tailor: StudioTailorState;
  onOpenTailored: () => void;
}) {
  const [search, setSearch] = useSearchParams();
  const applicationId = search.get('application');
  const variantId = search.get('variant');
  const { update } = target;
  const [error, setError] = useState('');
  const runtime = useAppRuntime();
  const [editing, setEditing] = useState(!target.target.description);
  const [picking, setPicking] = useState(false);
  const { openVariant, variants } = tailor;
  const selected = variants.find((variant) => variant.id === variantId);
  const opened = useRef<string | null>(null);
  const descriptionId = useId();

  const applicationQuery = useQuery(
    {
      queryKey: ['resumes', 'match-application', applicationId],
      enabled: Boolean(applicationId),
      queryFn: async () => {
        const app = await getApplication(applicationId!);
        if (!app) throw new Error('This saved job is no longer available.');
        return trackedTarget(app);
      },
      retry: false,
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const job = applicationQuery.data;
  useEffect(() => {
    if (!applicationId || !job) return;
    update(job);
    setEditing(!job.description);
    setSearch(
      (params) => {
        const next = new URLSearchParams(params);
        next.delete('application');
        return next;
      },
      { replace: true },
    );
  }, [applicationId, job, setSearch, update]);

  useEffect(() => {
    if (!selected || opened.current === selected.id) return;
    opened.current = selected.id;
    openVariant(selected);
  }, [selected, openVariant]);

  const pick = async (app: Application) => {
    setError('');
    try {
      const job = await trackedTarget(app);
      update(job);
      setEditing(!job.description);
      setPicking(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this job.');
    }
  };

  if (applicationId) {
    return applicationQuery.isError ? (
      <div role="alert">
        <p>{applicationQuery.error.message}</p>
        <button
          type="button"
          tabIndex={0}
          className="jobs-btn-soft"
          onClick={() => void applicationQuery.refetch()}
        >
          Retry
        </button>
        <Link
          className="jobs-btn-soft"
          to={`?view=editor&resume=${encodeURIComponent(resumeId)}&panel=matches`}
        >
          Choose another job
        </Link>
      </div>
    ) : (
      <p role="status">Loading saved job…</p>
    );
  }

  const { coverage, keywords } = target;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          {target.isSet ? targetLabel(target.target) : 'Compare skills'}
        </h3>
        <button
          type="button"
          tabIndex={0}
          className="jobs-btn-soft"
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
        >
          From pipeline
        </button>
      </div>
      {picking && <TrackerPicker onPick={pick} />}
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
      {variantId && !selected && !tailor.draft && (
        <p role="status">The selected version is unavailable. Showing your base résumé.</p>
      )}
      {tailor.draft && <p className="text-xs text-ink2">{tailor.draft.label}</p>}
      {editing || !target.target.description ? (
        <div>
          <label htmlFor={descriptionId} className="text-xs text-ink2">
            Job description
          </label>
          <textarea
            id={descriptionId}
            className="rstudio-jd"
            value={target.target.description}
            placeholder="Paste a job description to compare skills."
            rows={5}
            maxLength={MAX_JOB_DESCRIPTION}
            onChange={(event) => {
              setError('');
              update({ description: event.target.value });
            }}
          />
          {target.target.description.trim() && (
            <button
              type="button"
              tabIndex={0}
              className="jobs-btn-soft"
              onClick={() => setEditing(false)}
            >
              Done
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          tabIndex={0}
          className="jobs-btn-soft"
          onClick={() => setEditing(true)}
        >
          Edit job description
        </button>
      )}
      {target.target.description.trim() &&
        (keywords.length ? (
          <>
            <p className="text-sm font-semibold">
              {coverage.covered.length} of {keywords.length} skills appear on this résumé
            </p>
            <SkillEvidence mapping={mapping} target={target} />
          </>
        ) : (
          <p>No skills found. Edit the description to include the job requirements.</p>
        ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" tabIndex={0} className="jobs-btn-hue" onClick={onOpenTailored}>
          Tailor résumé
        </button>
        <Link to={searchPath('')} className="jobs-btn-soft">
          Find jobs
        </Link>
      </div>
    </div>
  );
}

function SkillEvidence({ mapping, target }: { mapping: ResumeMapping; target: TargetJobState }) {
  const bullets = useMemo(() => collectBullets(mapping), [mapping]);
  const { coverage } = target;
  return (
    <div className="space-y-3">
      {[coverage.covered, coverage.missing].map(
        (skills, index) =>
          skills.length > 0 && (
            <section key={index}>
              <h4 className="text-xs font-medium text-ink2">
                {index === 0 ? 'Matched skills' : 'Missing from your résumé'}
              </h4>
              {skills.map((skill) => {
                const pattern = termPattern(skill.label);
                const bullet = bullets.find((item) => pattern.test(item.text));
                const listed = mapping.skills?.find(
                  (item) => skillDedupKey(item.name) === skill.key,
                );
                const evidence =
                  bullet?.text ?? (listed ? `Listed in Skills as ${listed.name}` : undefined);
                return (
                  <details key={skill.key} className="border-b border-edge py-2 text-xs">
                    <summary className="cursor-pointer font-medium">
                      {skill.label} · {skill.priority}
                    </summary>
                    {skill.requirement && <p className="mt-1 text-ink2">{skill.requirement}</p>}
                    <p className="mt-1">
                      {evidence ??
                        (index === 0
                          ? 'Mentioned elsewhere on this résumé.'
                          : 'Add evidence only if you have this skill.')}
                    </p>
                  </details>
                );
              })}
            </section>
          ),
      )}
    </div>
  );
}
