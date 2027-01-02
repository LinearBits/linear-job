import { useRef, useState, type FormEvent } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuthOptional } from '@/platform/session/authContext';
import { cn } from '@/lib/utils/cn';
import { Link } from 'react-router-dom';
import {
  BriefcaseBusinessIcon,
  CheckCircle2Icon,
  FileTextIcon,
  Loader2Icon,
  RocketIcon,
  SparklesIcon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  getApplyPreferences,
  getEnrichmentSummary,
  saveApplyPreferences,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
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
  const runtime = useAppRuntime();
  const auth = useAuthOptional();
  const initialMeta =
    enrichment ?? getCachedCandidateEnrichment(auth?.profile?.id, runtime)?.metadata ?? null;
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
  const [, setWeeklyGoal] = useWeeklyGoal();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    titles: string[];
    focus: string;
    days: number;
    daily: number;
    skills: string[];
  } | null>(null);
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
    if (submitting || auth?.impersonating) return;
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
    setResult(null);
    try {
      const existing = await getApplyPreferences().catch(() => null);
      const saved = await saveApplyPreferences({
        ...(existing?.locationPrefs ? { locationPrefs: existing.locationPrefs } : {}),
        titles: targetRoles,
        experienceLevels:
          experienceLevel === 'mid_senior'
            ? ['mid', 'senior']
            : experienceLevel === 'staff'
              ? ['staff', 'principal']
              : ['junior'],
        remotePref: workMode,
        ...(minSalary > 0 ? { minSalary, salaryCurrency: 'USD' } : {}),
      });
      setWeeklyGoal?.(Math.min(200, Math.max(1, dailyApplyGoal * 5)));
      setResult({
        titles: saved.titles,
        focus: TRACKS.find((t) => t.id === track)?.label ?? track,
        days: weeklyStudyGoal,
        daily: dailyApplyGoal,
        skills,
      });
      onApplied?.();
    } catch {
      setError('Could not save your targets. Your plan is still here. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Plan your first week"
      data-testid="career-launchpad-wizard"
      className={cn(
        'flex flex-col gap-3',
        bare ? 'p-3.5' : 'jobs-card border-border-default bg-surface-100 p-3.5',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {bare ? (
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Save your target titles, level, work mode and any pay floor you enter. Your practice and
            application goals are for this plan only.
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <RocketIcon className="size-4 text-ink3" aria-hidden />
            <h2 className="text-[length:var(--fs-sm)] font-semibold text-ink">
              Plan your first week
            </h2>
          </div>
        )}
        <div className="flex items-center gap-2">
          {prefilledFromResume ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[12px] font-medium text-accent">
              <SparklesIcon className="size-3" aria-hidden />
              Pre-filled from résumé
            </span>
          ) : (
            <button
              tabIndex={prefilling ? -1 : 0}
              type="button"
              onClick={() => void handlePrefillFromResume()}
              disabled={prefilling}
              className={APPLY_BTN_SOFT}
              title="Fill roles, track, level and skills from your parsed résumé"
            >
              {prefilling ? (
                <Loader2Icon className="size-3 animate-spin" aria-hidden />
              ) : (
                <FileTextIcon className="size-3" aria-hidden />
              )}
              <span>{prefilling ? 'Loading…' : 'Fill from résumé'}</span>
            </button>
          )}
        </div>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        onChange={(e) => {
          setResult(null);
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
              max={40}
              value={dailyApplyGoal}
              onChange={(e) =>
                setDailyApplyGoal(Math.min(40, Math.max(1, Number(e.target.value) || 1)))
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
          <button
            tabIndex={submitting || !!auth?.impersonating ? -1 : 0}
            type="submit"
            disabled={submitting || !!auth?.impersonating}
            className="jobs-btn-hue bg-primary-solid text-primary-solid-foreground hover:bg-primary-solid-hover"
          >
            {submitting ? (
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <SparklesIcon className="size-3.5" aria-hidden />
            )}
            {submitting ? 'Building your plan…' : 'Build my plan'}
          </button>
        </div>
      </form>

      {result ? (
        <div
          data-testid="career-launchpad-result"
          className="mt-1 grid gap-3 border-t border-border-muted pt-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-good">
              <CheckCircle2Icon className="size-4" aria-hidden />
              Targets saved · {result.titles.join(', ')}
            </span>
          </div>
          <ol className="grid list-decimal gap-2 pl-4 text-ink2">
            <li>
              Pin companies that hire for {result.titles[0]}. Check each careers page and save the
              posting link and requirements.
            </li>
            <li>
              Prepare up to {result.daily} {result.daily === 1 ? 'application' : 'applications'} a
              day. Tailor your résumé to the requirements and review it before applying.
            </li>
            <li>
              Practice {result.focus} on {result.days} {result.days === 1 ? 'day' : 'days'} this
              week.
              {result.skills.length
                ? ` Prepare a project example using ${result.skills.slice(0, 3).join(', ')}.`
                : ''}
            </li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Link to={JOBS_PATHS.search} className="jobs-btn-hue">
              <BriefcaseBusinessIcon className="size-3.5" aria-hidden />
              Browse companies
            </Link>
            <Link to={JOBS_PATHS.mockInterviews} className="jobs-btn-soft">
              Open Mock Interviews
            </Link>
          </div>
        </div>
      ) : null}
    </section>
  );
}
