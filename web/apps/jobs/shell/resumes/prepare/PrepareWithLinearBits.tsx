import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import { BookOpenIcon, GaugeIcon, MessagesSquareIcon, TargetIcon } from 'lucide-react';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { cn } from '@/lib/utils/cn';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ROUTE_FLAG_GATES } from '@/lib/navigation/routeDefs';
import { skillEntryFor } from '@jobs/shell/jobs/data/skillSpans';
import { useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { tidyResumeText } from '@/platform/api/resumesApi';
import { scoreResumeAgainstJob, type AtsScoreResult, type ResumeMapping } from '../data/resumesApi';
import { SkillInterviewPrep } from './SkillInterviewPrep';

const FIELD =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition placeholder:text-ink3 focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const ACTION_BUTTON =
  'inline-flex min-h-8 items-center gap-2 rounded-lg border border-edge bg-panel px-3 text-left text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:pointer-events-none disabled:opacity-50';

/** A pasted posting this long is enough for a keyword match to mean something. */
const ATS_MIN_JD_CHARS = 80;

/**
 * The server's deterministic match of this résumé against the pasted posting
 * (`/api/jobs/ats-score`): keyword and role coverage, never an AI credit.
 */
function useJobMatch(
  mapping: ResumeMapping,
  jobDescription: string,
  role: string,
):
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; result: AtsScoreResult }
  | { status: 'error' } {
  const runtime = useAppRuntime();
  // Compared by content after a pause: every edit on the page makes a new mapping.
  const mappingKey = useMemo(() => JSON.stringify(mapping), [mapping]);
  const settledMapping = useDebouncedValue(mappingKey, 1200);
  const jd = useDebouncedValue(jobDescription.trim(), 600);
  const title = useDebouncedValue(role.trim(), 600);
  const enabled = jd.length >= ATS_MIN_JD_CHARS;

  const query = useQuery(
    {
      queryKey: ['resumes', 'ats-job-match', settledMapping, jd, title],
      queryFn: async () => {
        const scored = await scoreResumeAgainstJob({
          mapping: JSON.parse(settledMapping) as ResumeMapping,
          jobDescription: jd,
          ...(title ? { jobTitle: title } : {}),
        });
        if (!scored.ok) throw new Error('Could not score this résumé');
        return scored.result;
      },
      enabled,
      staleTime: 60_000,
      networkMode: 'always',
    },
    runtime.queryClient,
  );

  if (!enabled) return { status: 'idle' };
  if (query.isPending) return { status: 'loading' };
  if (query.isError || !query.data) return { status: 'error' };
  return { status: 'ready', result: query.data };
}

/** One missing skill from the posting match, with key review points inside Jobs. */
function GapSkill({ skill, encyclopediaOn }: { skill: string; encyclopediaOn: boolean }) {
  const runtime = useAppRuntime();
  const entry = encyclopediaOn ? skillEntryFor(skill, runtime) : null;
  const label = entry?.name ?? skill;
  const points = entry?.reviewPoints?.slice(0, 2) ?? [];
  const learnHref = `/learn?q=${encodeURIComponent(label)}`;
  return (
    <li className="resume-prepare__chip">
      <div className="flex items-center justify-between gap-2">
        <span>{label}</span>
        <Link
          to={learnHref}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--jobs-green-ink)] underline-offset-2 hover:underline"
        >
          <BookOpenIcon className="size-3" aria-hidden />
          Study in Learn
        </Link>
      </div>
      {points.length > 0 ? (
        <ul className="resume-prepare__review" aria-label={`Review points for ${skill}`}>
          {points.map((rp) => (
            <li key={rp.point}>
              <span className="font-medium text-ink2">{rp.point}</span>
              {rp.detail ? ` — ${rp.detail}` : null}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Prepares for interviews inside Linear Jobs using the résumé being edited,
 * a target role or pasted posting, posting keyword coverage, and résumé-grounded
 * interview questions with Mock Interviews follow-up.
 */
export function PrepareWithLinearBits({
  mapping,
  resumeId = '',
  canUseAi = false,
  initialTarget,
}: {
  mapping: ResumeMapping;
  initialTarget?: { role: string; description: string } | undefined;
  resumeId?: string;
  canUseAi?: boolean;
}) {
  const headingId = useId();
  const roleId = useId();
  const jdId = useId();
  const featureGate = useFeatureGate();

  const [target, setTarget] = useState(() => ({
    role: initialTarget?.role.trim() || tidyResumeText(mapping.experience?.[0]?.role),
    jobDescription: initialTarget?.description ?? '',
  }));

  const { encyclopediaOn } = useSkillVocabulary();
  const jobMatch = useJobMatch(mapping, target.jobDescription, target.role);

  const mockOn = featureGate(['jobs_interviews']) || featureGate(ROUTE_FLAG_GATES.jobs.keys);
  const gapSkills = jobMatch.status === 'ready' ? jobMatch.result.missingSkills : [];

  return (
    <section aria-labelledby={headingId} className="resume-prepare">
      <header className="sr-only">
        <h2 id={headingId}>Interview Prep & Posting Match</h2>
        <p>
          Compare your résumé against a target role and job description, inspect missing skills, and
          practise role-specific interview questions inside Jobs.
        </p>
      </header>

      <div className="resume-prepare__target">
        <label htmlFor={roleId} className="resume-prepare__label">
          Target role
        </label>
        <input
          id={roleId}
          value={target.role}
          onChange={(event) => setTarget((prev) => ({ ...prev, role: event.target.value }))}
          placeholder="e.g. Staff Backend Engineer"
          className={FIELD}
        />
        <label htmlFor={jdId} className="resume-prepare__label">
          Job description <span className="font-normal text-ink3">(optional)</span>
        </label>
        <textarea
          id={jdId}
          value={target.jobDescription}
          onChange={(event) =>
            setTarget((prev) => ({ ...prev, jobDescription: event.target.value }))
          }
          rows={target.jobDescription.trim() ? 5 : 2}
          placeholder="Paste the posting to score keyword coverage and tailor interview questions."
          className={cn(FIELD, 'h-auto resize-y py-1.5 leading-relaxed')}
        />
      </div>

      {encyclopediaOn ? (
        <SkillInterviewPrep
          resumeId={resumeId}
          mapping={mapping}
          role={target.role}
          jobDescription={target.jobDescription}
          canUseAi={canUseAi}
        />
      ) : null}

      {gapSkills.length > 0 ? (
        <div className="resume-prepare__skills">
          <h3 className="resume-prepare__subtitle">
            <TargetIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Skills to strengthen
          </h3>
          <ul className="resume-prepare__chips" aria-label="Skills to strengthen">
            {gapSkills.map((skill) => (
              <GapSkill key={skill} skill={skill} encyclopediaOn={encyclopediaOn} />
            ))}
          </ul>
        </div>
      ) : null}

      {jobMatch.status !== 'idle' ? (
        <div className="resume-prepare__ats" aria-live="polite">
          <h3 className="resume-prepare__subtitle">
            <GaugeIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Match with this posting
          </h3>
          {jobMatch.status === 'loading' ? (
            <p className="text-sm text-ink3">Checking the posting’s keywords…</p>
          ) : jobMatch.status === 'error' ? (
            <p className="text-sm text-ink3">Couldn’t score this posting right now.</p>
          ) : (
            <>
              <p className="text-sm text-ink2">
                <strong className="text-ink tabular-nums">{jobMatch.result.score}/100</strong>{' '}
                keyword and role match
                {jobMatch.result.verdict ? ` · ${jobMatch.result.verdict}` : ''}
              </p>
              <p className="text-xs text-ink3">
                {jobMatch.result.matchedSkills.length} of the posting’s skills are on this résumé
                {jobMatch.result.missingSkills.length > 0
                  ? `; missing ${jobMatch.result.missingSkills.slice(0, 6).join(', ')}.`
                  : '.'}
              </p>
            </>
          )}
        </div>
      ) : null}

      {mockOn ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Link to={JOBS_PATHS.mockInterviews} className={ACTION_BUTTON}>
            <MessagesSquareIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Practice in Mock Interviews
          </Link>
        </div>
      ) : null}
    </section>
  );
}

/** Panel export mounted inside ResumeEditorDockContent without loading Learn providers. */
export function PrepareWithLinearBitsPanel(props: Parameters<typeof PrepareWithLinearBits>[0]) {
  return <PrepareWithLinearBits {...props} />;
}
