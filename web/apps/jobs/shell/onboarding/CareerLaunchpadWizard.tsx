import { useRef, useState, type FormEvent } from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import { cn } from '@/lib/utils/cn';
import { Link } from 'react-router-dom';
import { BriefcaseBusiness, CheckCircle2, FileText, Loader2, Rocket, Sparkles } from 'lucide-react';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { JOBS_PATHS, LEARN_LINKS } from '@jobs/jobsPaths';
import {
  submitCareerLaunchpad,
  type CareerLaunchpadResponse,
} from '@jobs/shell/jobs/data/featuresApi';
import { getEnrichmentSummary } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  getCachedCandidateEnrichment,
  type ResumeEnrichmentMetadata,
} from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { APPLY_BTN_SOFT, APPLY_INPUT, APPLY_LABEL } from '@jobs/shell/apply/applyUi';

const TRACKS = [
  { id: 'backend', label: 'Backend Systems' },
  { id: 'fullstack', label: 'Full-Stack' },
  { id: 'frontend', label: 'Frontend' },
  { id: 'systems', label: 'Distributed Systems / Infra' },
  { id: 'ml', label: 'ML / AI Engineering' },
  { id: 'data', label: 'Data Engineering' },
] as const;

const TRACK_IDS = new Set<string>(TRACKS.map((t) => t.id));

function mapSeniorityToLaunchpadLevel(seniority?: string): string | null {
  switch (seniority) {
    case 'intern':
    case 'entry':
    case 'junior':
      return 'junior';
    case 'mid':
    case 'senior':
    case 'lead':
    case 'manager':
      return 'mid_senior';
    case 'staff':
    case 'principal':
    case 'director':
    case 'executive':
      return 'staff';
    default:
      return null;
  }
}

/**
 * Day-1 Unified Career & Prep Launchpad Wizard (#20).
 * Captures target roles, compensation floor, skills & weekly cadence in one pass
 * and returns live catalog matches, salary benchmark, skill gaps & curated Learn roadmap.
 */
export function CareerLaunchpadWizard({
  onApplied,
  enrichment,
  bare = false,
}: {
  onApplied?: () => void;
  enrichment?: ResumeEnrichmentMetadata | null;
  /** Inside a host disclosure that already names it: no card or title of its own. */
  bare?: boolean;
}) {
  const auth = useAuthOptional();
  const initialMeta =
    enrichment ?? getCachedCandidateEnrichment(auth?.profile?.id)?.metadata ?? null;
  // Starts from the parsed résumé when there is one; otherwise empty, never sample values
  // that would be sent as if they were the member's own.
  const [rolesInput, setRolesInput] = useState(() =>
    initialMeta?.targetTitles?.length ? initialMeta.targetTitles.slice(0, 3).join(', ') : '',
  );
  const [track, setTrack] = useState<string>(() =>
    initialMeta?.primaryTrack && TRACK_IDS.has(initialMeta.primaryTrack)
      ? initialMeta.primaryTrack
      : 'backend',
  );
  const [experienceLevel, setExperienceLevel] = useState(
    () => mapSeniorityToLaunchpadLevel(initialMeta?.seniorityLevel) ?? 'mid_senior',
  );
  const [workMode, setWorkMode] = useState<'remote' | 'hybrid' | 'onsite' | 'any'>('remote');
  const [minSalary, setMinSalary] = useState(0);
  const [skillsInput, setSkillsInput] = useState(() =>
    initialMeta?.topSkills?.length ? initialMeta.topSkills.slice(0, 8).join(', ') : '',
  );
  const [weeklyStudyGoal, setWeeklyStudyGoal] = useState(5);
  const [dailyApplyGoal, setDailyApplyGoal] = useState(5);
  const [prefilledFromResume, setPrefilledFromResume] = useState(Boolean(initialMeta?.mappingHash));
  const [prefilling, setPrefilling] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CareerLaunchpadResponse | null>(null);
  const changedDuringPrefill = useRef(new Set<string>());

  const applyEnrichmentMetadata = (meta: ResumeEnrichmentMetadata) => {
    const edited = changedDuringPrefill.current;
    if (!edited.has('roles') && meta.targetTitles?.length)
      setRolesInput(meta.targetTitles.slice(0, 3).join(', '));
    if (!edited.has('track') && meta.primaryTrack && TRACK_IDS.has(meta.primaryTrack))
      setTrack(meta.primaryTrack);
    const mappedLevel = mapSeniorityToLaunchpadLevel(meta.seniorityLevel);
    if (!edited.has('level') && mappedLevel) setExperienceLevel(mappedLevel);
    if (!edited.has('workMode') && meta.remoteOnly) setWorkMode('remote');
    if (!edited.has('skills') && meta.topSkills?.length)
      setSkillsInput(meta.topSkills.slice(0, 8).join(', '));
    setPrefilledFromResume(true);
  };

  const handlePrefillFromResume = async () => {
    if (prefilling) return;
    changedDuringPrefill.current.clear();
    setPrefilling(true);
    setError(null);
    try {
      const summary = await getEnrichmentSummary();
      if (summary.available && summary.metadata) {
        applyEnrichmentMetadata(summary.metadata);
      } else {
        setError('Upload and parse a résumé first to pre-fill your launchpad automatically.');
      }
    } catch {
      setError('Could not load parsed résumé details right now.');
    } finally {
      setPrefilling(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const targetRoles = rolesInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const skills = skillsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (targetRoles.length === 0) {
      setError('Add at least one job title.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await submitCareerLaunchpad({
      targetRoles,
      targetTrack: track,
      experienceLevel,
      workMode,
      minSalary,
      skills,
      weeklyStudyGoal,
      dailyApplyGoal,
    });
    setSubmitting(false);
    if (!res.ok || !res.data) {
      setError('Could not build your plan. Try again.');
      return;
    }
    setResult(res.data);
    onApplied?.();
  };

  return (
    <section
      aria-label="Plan your first week"
      data-testid="career-launchpad-wizard"
      className={cn('flex flex-col gap-3', bare ? 'p-3.5' : 'jobs-card p-3.5')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {bare ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Matching roles, market pay, skill gaps and a practice plan.
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <Rocket className="size-4 text-ink3" aria-hidden />
            <h2 className="text-[length:var(--fs-sm)] font-semibold text-ink">
              Plan your first week
            </h2>
          </div>
        )}
        <div className="flex items-center gap-2">
          {prefilledFromResume ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
              <Sparkles className="size-3" aria-hidden />
              Pre-filled from résumé
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void handlePrefillFromResume()}
              disabled={prefilling}
              className={APPLY_BTN_SOFT}
              title="Fill roles, track, level and skills from your parsed résumé"
            >
              {prefilling ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <FileText className="size-3" aria-hidden />
              )}
              <span>{prefilling ? 'Loading…' : 'Fill from résumé'}</span>
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        onChange={(e) => {
          // React 19 types a form's change target as the form; it is the control.
          const { name } = e.target as EventTarget & { name?: unknown };
          if (typeof name === 'string') changedDuringPrefill.current.add(name);
        }}
        className="grid gap-2.5 text-xs"
      >
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Target roles, separated by commas</span>
            <input
              type="text"
              name="roles"
              value={rolesInput}
              onChange={(e) => setRolesInput(e.target.value)}
              placeholder="e.g. Backend Engineer, Platform Engineer"
              className={APPLY_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Engineering track</span>
            <select
              aria-label="Engineering track"
              name="track"
              value={track}
              onChange={(e) => setTrack(e.target.value)}
              className={APPLY_INPUT}
            >
              {TRACKS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Work mode</span>
            <select
              aria-label="Work mode"
              name="workMode"
              value={workMode}
              onChange={(e) =>
                setWorkMode(e.target.value as 'remote' | 'hybrid' | 'onsite' | 'any')
              }
              className={APPLY_INPUT}
            >
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">On-site</option>
              <option value="any">Any</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Level</span>
            <select
              aria-label="Experience level"
              name="level"
              value={experienceLevel}
              onChange={(e) => setExperienceLevel(e.target.value)}
              className={APPLY_INPUT}
            >
              <option value="junior">Early career</option>
              <option value="mid_senior">Mid / Senior</option>
              <option value="staff">Staff / Principal</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Minimum pay (USD)</span>
            <input
              type="number"
              min={0}
              max={10_000_000}
              step={1}
              placeholder="Any"
              value={minSalary || ''}
              onChange={(e) => setMinSalary(Number(e.target.value) || 0)}
              className={APPLY_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Study days/wk</span>
            <input
              type="number"
              min={1}
              max={7}
              value={weeklyStudyGoal}
              onChange={(e) =>
                setWeeklyStudyGoal(Math.min(7, Math.max(1, Number(e.target.value) || 1)))
              }
              className={APPLY_INPUT}
            />
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Your core skills</span>
            <input
              type="text"
              name="skills"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="e.g. Go, TypeScript, SQL"
              className={APPLY_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={APPLY_LABEL}>Applies / day</span>
            <input
              type="number"
              min={1}
              max={50}
              value={dailyApplyGoal}
              onChange={(e) =>
                setDailyApplyGoal(Math.min(50, Math.max(1, Number(e.target.value) || 1)))
              }
              className={APPLY_INPUT}
            />
          </label>
        </div>

        {error ? (
          <p role="alert" className="text-bad">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end">
          <button type="submit" disabled={submitting} className="jobs-btn-hue">
            {submitting ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Sparkles className="size-3.5" aria-hidden />
            )}
            {submitting ? 'Building your plan…' : 'Build my plan'}
          </button>
        </div>
      </form>

      {result ? (
        <div
          data-testid="career-launchpad-result"
          className="mt-1 grid gap-3 border-t border-[var(--jobs-hairline)] pt-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-good">
              <CheckCircle2 className="size-4" aria-hidden />
              Plan ready · {result.marketSnapshot.matchingJobs} live match
              {result.marketSnapshot.matchingJobs === 1 ? '' : 'es'}
            </span>
            {result.marketSnapshot.medianSalary ? (
              <span className="rounded-full bg-[var(--jobs-muted-fill)] px-2.5 py-0.5 text-[11px] font-medium text-ink">
                Market median: ${Math.round(result.marketSnapshot.medianSalary / 1000)}k{' '}
                {result.marketSnapshot.salaryCurrency || 'USD'} ({result.marketSnapshot.sampleSize}{' '}
                samples)
              </span>
            ) : null}
          </div>

          {result.marketSnapshot.missingSkills.length > 0 ? (
            <p className="text-ink2">
              <strong className="text-ink">Top market skills to sharpen:</strong>{' '}
              {result.marketSnapshot.missingSkills.slice(0, 6).join(', ')}
            </p>
          ) : null}

          {result.marketSnapshot.topMarketSkills.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-ink">In-demand market skills:</span>
              {result.marketSnapshot.topMarketSkills.slice(0, 6).map((item) => (
                <span
                  key={item.skill}
                  className={
                    item.haveSkill
                      ? 'rounded-full bg-good/15 px-2 py-0.5 text-[11px] font-medium text-good'
                      : 'rounded-full bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[11px] text-ink2'
                  }
                >
                  {item.skill} ({item.jobCount})
                </span>
              ))}
            </div>
          ) : null}

          {result.studyPlan.problems.length > 0 ? (
            <div className="grid gap-1.5">
              <p className="font-semibold text-ink">Practice plan · {result.studyPlan.title}</p>
              <div className="flex flex-wrap gap-1.5">
                {result.studyPlan.problems.map((prob) => (
                  <LearnLink
                    key={prob.problemId}
                    href={prob.path || `${LEARN_LINKS.practice()}/${prob.problemId}`}
                    className="jobs-btn-soft h-7 px-2 text-[11px]"
                  >
                    {prob.title} →
                  </LearnLink>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Link to={JOBS_PATHS.search} className="jobs-btn-hue">
              <BriefcaseBusiness className="size-3.5" aria-hidden />
              Explore all matches
            </Link>
            <LearnLink href={LEARN_LINKS.practice()} className="jobs-btn-soft">
              Start practising in Learn
            </LearnLink>
          </div>
        </div>
      ) : null}
    </section>
  );
}
