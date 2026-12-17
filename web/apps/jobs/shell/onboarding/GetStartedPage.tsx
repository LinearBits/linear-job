import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronDown,
  ClipboardCheck,
  FileText,
  Loader2,
  PackagePlus,
  Puzzle,
  Rocket,
  Sparkles,
  Target,
} from 'lucide-react';
import { useAuth } from '@/platform/session/authContext';
import { cn } from '@/lib/utils/cn';
import { pagePath } from '@/lib/navigation/appRoute';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import {
  getApplyPreferences,
  saveApplyPreferences,
  setAutopilot,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { saveAIApplySettings } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { NewKitDialog } from '@jobs/shell/apply/kits/NewKitDialog';
import { APPLY_INPUT, APPLY_LABEL } from '@jobs/shell/apply/applyUi';
import type { WorkMode } from '@jobs/lib/types/jobTypes';
import {
  countedSetupSteps,
  getSetupStatus,
  isSetupStepDone,
  setupDoneCount,
  SETUP_STEPS,
  type SetupStatus,
  type SetupStep,
} from './onboardingApi';
import { CareerLaunchpadWizard } from './CareerLaunchpadWizard';
import { CompanionStep, companionStepSummary } from './CompanionStep';
import { useCompanionStepMode } from './companionStepMode';
import { JobsLanding } from './JobsLanding';
import { SetupRail } from './SetupRail';
import { ESSENTIAL_LABELS, VaultEssentialsStep } from './VaultEssentialsStep';

function Step({
  index,
  done,
  open,
  icon,
  title,
  summary,
  onSkip,
  children,
}: {
  index: number;
  done: boolean;
  open: boolean;
  icon: ReactNode;
  title: string;
  summary: string;
  /** Offered on the open step while a later one is still unfinished. */
  onSkip?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <li
      aria-current={open ? 'step' : undefined}
      className={cn('flex min-w-0 flex-col gap-3 px-3.5 py-3', open && 'bg-[var(--jh-soft)]')}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-full text-[length:var(--fs-xs)] font-semibold',
            done ? 'bg-[var(--jh)] text-[var(--jh-on)]' : 'bg-panel2 text-ink2',
          )}
        >
          {done ? <Check className="size-3.5" /> : index}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1.5 text-[length:var(--fs-sm)] font-semibold text-ink">
            <span aria-hidden className="text-ink3">
              {icon}
            </span>
            {title}
            {done ? <span className="sr-only">(done)</span> : null}
          </h2>
          <p className="text-[length:var(--fs-xs)] text-ink3">{summary}</p>
        </div>
      </div>
      {open ? (
        <div className="flex flex-col gap-3 sm:pl-10">
          {children}
          {onSkip ? (
            <button
              type="button"
              className="-ml-1 inline-flex min-h-10 items-center self-start rounded-md px-1 text-[length:var(--fs-xs)] font-medium text-ink3 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] sm:min-h-7"
              onClick={onSkip}
            >
              Skip for now
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const MODES: ReadonlyArray<{ id: WorkMode; label: string }> = [
  { id: 'remote', label: 'Remote' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'on_site', label: 'On-site' },
];

function TargetsForm({ onSaved }: { onSaved: () => void }) {
  const ids = useId();
  const [titles, setTitles] = useState('');
  const [place, setPlace] = useState('');
  const [modes, setModes] = useState<WorkMode[]>([]);
  const edited = useRef({ titles: false, place: false, modes: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getApplyPreferences()
      .then((prefs) => {
        if (!alive) return;
        if (!edited.current.titles) setTitles(prefs.titles.join(', '));
        const first = prefs.locationPrefs[0];
        if (first && !edited.current.place) setPlace(first.name);
        if (!edited.current.modes) {
          if (first) setModes(first.modes);
          else if (prefs.remotePref === 'any') setModes([]);
          else setModes([prefs.remotePref === 'onsite' ? 'on_site' : prefs.remotePref]);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const list = titles
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (list.length === 0) {
      setError('Add at least one job title.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const prefs = await getApplyPreferences();
      let { locationPrefs, remotePref } = prefs;
      const { place: placeEdited, modes: modesEdited } = edited.current;
      if (placeEdited || modesEdited) {
        const [first, ...remaining] = locationPrefs;
        const name = placeEdited ? place.trim() : (first?.name ?? place.trim());
        if (name) {
          const original = name.toLowerCase() === first?.name.toLowerCase() ? first : undefined;
          locationPrefs = [
            { ...original, name, modes: modesEdited || !first ? modes : first.modes },
            ...remaining,
          ];
          if (modesEdited) remotePref = 'any';
        } else {
          locationPrefs = remaining;
          if (modesEdited || remaining.length === 0) {
            if (modes.length > 1) {
              setError('Choose one work mode or add a location to select multiple modes.');
              return;
            }
            remotePref = modes[0] === 'on_site' ? 'onsite' : (modes[0] ?? 'any');
          }
        }
      }
      await saveApplyPreferences({
        ...prefs,
        titles: list.slice(0, 10),
        locations: locationPrefs.map((entry) => entry.name),
        locationPrefs,
        remotePref,
      });
      onSaved();
    } catch {
      setError('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-3 md:grid-cols-2">
      <label className="flex flex-col gap-1" htmlFor={`${ids}-titles`}>
        <span className={APPLY_LABEL}>Job titles, separated by commas</span>
        <input
          id={`${ids}-titles`}
          className={APPLY_INPUT}
          value={titles}
          onChange={(e) => {
            edited.current.titles = true;
            setTitles(e.target.value);
            if (error) setError(null);
          }}
          placeholder="e.g. Backend Engineer, Platform Engineer"
          {...(error ? { 'aria-invalid': true, 'aria-describedby': `${ids}-error` } : {})}
        />
      </label>
      <label className="flex flex-col gap-1" htmlFor={`${ids}-place`}>
        <span className={APPLY_LABEL}>Where (optional)</span>
        <input
          id={`${ids}-place`}
          className={APPLY_INPUT}
          value={place}
          onChange={(e) => {
            edited.current.place = true;
            setPlace(e.target.value);
          }}
          placeholder="e.g. Austin, TX"
        />
      </label>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 md:col-span-2">
        <legend className={cn(APPLY_LABEL, 'mb-1')}>Work modes</legend>
        {MODES.map((mode) => (
          <label
            key={mode.id}
            className="flex min-h-10 cursor-pointer items-center gap-1.5 text-[length:var(--fs-xs)] text-ink sm:min-h-7"
          >
            <input
              type="checkbox"
              checked={modes.includes(mode.id)}
              onChange={(e) => {
                edited.current.modes = true;
                const checked = e.currentTarget.checked;
                setModes((list) =>
                  checked ? [...list, mode.id] : list.filter((m) => m !== mode.id),
                );
              }}
            />
            {mode.label}
          </label>
        ))}
      </fieldset>
      {error ? (
        <p
          id={`${ids}-error`}
          role="alert"
          className="text-[length:var(--fs-xs)] text-[var(--bad)] md:col-span-2"
        >
          {error}
        </p>
      ) : null}
      <div className="md:col-span-2">
        <button type="submit" className="jobs-btn-hue" disabled={busy}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Save targets
        </button>
      </div>
    </form>
  );
}

const AI_MODES = [
  {
    id: 'manual',
    label: 'I pick each job',
    hint: 'Matches wait for you; nothing is sent until you approve it.',
  },
  {
    id: 'hybrid',
    label: 'Strong matches go on their own',
    hint: 'Top matches are sent for you; the rest wait for review.',
  },
  {
    id: 'auto',
    label: 'Apply for me',
    hint: 'Every match above your floor is sent, within your daily cap.',
  },
] as const;

const PRO_ADDS = [
  'AI Apply sends up to 200 applications a month on Greenhouse, Lever, Ashby and Workday, with a check before each one.',
  '20 hosted résumé and cover-letter drafts a month. Your own AI key stays free.',
  '50 saved searches with faster alerts (10 on Free).',
] as const;

function AIApplyStep({
  current,
  entitled = true,
  onSaved,
}: {
  current: string;
  entitled?: boolean;
  onSaved: () => void;
}) {
  const name = useId();
  const [mode, setMode] = useState<(typeof AI_MODES)[number]['id']>(
    current === 'auto' || current === 'hybrid' ? current : 'manual',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; plan: boolean } | null>(null);
  // An impersonating admin never turns on sending for the member.
  const { impersonating } = useAuth();
  const canWrite = !impersonating;
  const { startUpgrade, available: upgradeAvailable } = useUpgradeCheckout(
    'auto_apply',
    'get-started',
  );

  const [previewCareerPro, setPreviewCareerPro] = useState(false);

  if (!entitled) {
    return (
      <div className="flex flex-col gap-2.5 text-[length:var(--fs-xs)]">
        <p className="text-ink2">
          Matching and AI Apply are part of <strong className="text-ink">LinearBits Pro</strong>.
          You can still upload résumés, build manual kits, and track applications free.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {upgradeAvailable ? (
            <button type="button" className="jobs-btn-hue" onClick={startUpgrade}>
              <Sparkles className="size-3.5" aria-hidden />
              Unlock AI Apply with Pro
            </button>
          ) : (
            <a href={`${pagePath('profile')}#billing`} className="jobs-btn-hue">
              See Pro plans
            </a>
          )}
          <button
            type="button"
            data-testid="career-pro-preview-toggle"
            aria-expanded={previewCareerPro}
            onClick={() => setPreviewCareerPro((prev) => !prev)}
            className="jobs-btn-soft"
          >
            {previewCareerPro ? 'Hide details' : 'What Pro adds'}
          </button>
        </div>
        {previewCareerPro ? (
          <ul data-testid="career-pro-preview-card" className="grid gap-1.5 text-ink2">
            {PRO_ADDS.map((line) => (
              <li key={line} className="flex items-start gap-2">
                <Check className="mt-0.5 size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }

  const save = async () => {
    if (!canWrite) return;
    setBusy(true);
    setError(null);
    try {
      await saveAIApplySettings({ enabled: true, mode });
      // Automatic and hybrid modes switch matching on themselves.
      if (mode === 'manual') await setAutopilot('resume');
      onSaved();
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : 0;
      setError(
        status === 402 || status === 403
          ? {
              text: 'Matching and sending applications for you need a plan with AI Apply.',
              plan: true,
            }
          : { text: 'Could not save. Try again.', plan: false },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">How AI Apply works for you</legend>
        {AI_MODES.map((option) => (
          <label
            key={option.id}
            className={cn(
              'flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-[length:var(--fs-xs)]',
              mode === option.id ? 'border-[var(--jh-line)] bg-[var(--jh-soft)]' : 'border-edge',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={mode === option.id}
              onChange={() => setMode(option.id)}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium text-ink">{option.label}</span>
              <span className="block text-ink3">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)]">
          {error.text}{' '}
          {error.plan ? (
            <a href={`${pagePath('profile')}#billing`} className="underline">
              See plans
            </a>
          ) : null}
        </p>
      ) : null}
      <div>
        <button
          type="button"
          className="jobs-btn-hue"
          disabled={busy || !canWrite}
          title={canWrite ? undefined : 'Only the member can turn on AI Apply.'}
          onClick={() => void save()}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          Turn on matching
        </button>
      </div>
    </div>
  );
}

/**
 * `/jobs/get-started`: résumé, targets, the form basics, AI Apply, the Job
 * Companion and a first kit, in order.
 */
export function GetStartedPage({ embedded = false }: { embedded?: boolean } = {}) {
  const signedIn = useSignedIn();
  const { loading } = useAuth();
  const companionMode = useCompanionStepMode();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [error, setError] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  const [skipped, setSkipped] = useState<ReadonlySet<SetupStep>>(() => new Set());

  const refresh = useCallback(() => {
    getSetupStatus()
      .then((s) => {
        setStatus(s);
        setError(false);
      })
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    if (signedIn) refresh();
  }, [signedIn, refresh]);

  if (loading) return <JobsPageFallback label="Loading…" />;
  if (!signedIn) {
    return <JobsLanding />;
  }
  if (error && !status) {
    // The page frame and title stay; only the steps could not load.
    if (embedded) {
      return <JobsInlineError message="Could not load your setup steps." onRetry={refresh} />;
    }
    return (
      <JobsScrollFrame innerClassName="max-w-6xl">
        <JobsCommandRow title="Get started" hue="teal" headingLevel={1} />
        <JobsInlineError message="Could not load your setup steps." onRetry={refresh} />
      </JobsScrollFrame>
    );
  }
  if (!status) return <JobsPageFallback label="Loading your setup…" />;

  const steps = SETUP_STEPS.filter((step) => step !== 'companion' || companionMode !== 'hidden');
  const total = countedSetupSteps(companionMode).length;
  const optional = (step: SetupStep) => step === 'companion' && companionMode === 'optional';
  const done = setupDoneCount(status, companionMode);
  const remaining = steps.filter((step) => !isSetupStepDone(status, step));
  const next = remaining.find((step) => !skipped.has(step));
  const skippedLeft = remaining.filter((step) => skipped.has(step) && !optional(step)).length;
  // Skipping only makes sense while another unfinished step can take its place;
  // an optional step can always be skipped.
  const skipFor = (step: SetupStep) =>
    next === step &&
    (optional(step) || remaining.some((other) => other !== step && !skipped.has(other)))
      ? () => setSkipped((prev) => new Set(prev).add(step))
      : undefined;
  const stepProps = (step: SetupStep) => ({
    index: steps.indexOf(step) + 1,
    done: isSetupStepDone(status, step),
    open: next === step,
    onSkip: skipFor(step),
  });
  const missingEssentials = (status.vaultMissing ?? []).map((key) => ESSENTIAL_LABELS[key]);

  const content = (
    <>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {error ? (
            // A refresh after a saved step failed: keep the checklist, say so.
            <JobsInlineError message="Could not refresh your setup steps." onRetry={refresh} />
          ) : null}
          <ol className="jobs-card flex flex-col divide-y divide-[var(--jobs-hairline)] overflow-hidden p-0">
            <Step
              {...stepProps('resume')}
              icon={<FileText className="size-3.5" />}
              title="Add your résumé"
              summary={
                status.resume
                  ? 'Your résumé is in.'
                  : 'Upload or write one; matching and applications start from it.'
              }
            >
              <Link to={JOBS_PATHS.resumes} className="jobs-btn-hue self-start">
                Add your résumé
              </Link>
            </Step>
            <Step
              {...stepProps('preferences')}
              icon={<Target className="size-3.5" />}
              title="Say what you're looking for"
              summary={
                status.preferences
                  ? 'Your target titles are set.'
                  : 'Titles and places decide which jobs match.'
              }
            >
              <TargetsForm onSaved={refresh} />
            </Step>
            <Step
              {...stepProps('vault')}
              icon={<ClipboardCheck className="size-3.5" />}
              title="Answer the form basics"
              summary={
                status.vault
                  ? 'Work authorization, sponsorship, phone and location are in your profile.'
                  : missingEssentials.length > 0
                    ? `AI Apply asks for these on nearly every form. Still needed: ${missingEssentials.join(', ')}.`
                    : 'AI Apply asks for these on nearly every form.'
              }
            >
              <VaultEssentialsStep onSaved={refresh} />
            </Step>
            <Step
              {...stepProps('matching')}
              icon={<Sparkles className="size-3.5" />}
              title="Start getting matches"
              summary={
                status.matching
                  ? 'Matching is on. New matches arrive in AI Apply.'
                  : 'Turn on matching and decide how much AI Apply does on its own. Change it any time.'
              }
            >
              <AIApplyStep
                current={status.aiApplyMode}
                entitled={status.aiApplyEntitled !== false}
                onSaved={refresh}
              />
            </Step>
            {companionMode === 'hidden' ? null : (
              <Step
                {...stepProps('companion')}
                icon={<Puzzle className="size-3.5" />}
                title="Connect Job Companion"
                summary={companionStepSummary(status.companion === true, companionMode)}
              >
                <CompanionStep onRecheck={refresh} />
              </Step>
            )}
            <Step
              {...stepProps('kit')}
              icon={<PackagePlus className="size-3.5" />}
              title="Make your first application kit"
              summary={
                status.kit
                  ? 'You have an application kit.'
                  : 'Paste a job description; get a tailored résumé, cover letter and follow-up.'
              }
            >
              <button
                type="button"
                className="jobs-btn-hue self-start"
                onClick={() => setKitOpen(true)}
              >
                Make a kit
              </button>
            </Step>
          </ol>
          {next === undefined && skippedLeft > 0 ? (
            <div
              role="status"
              className="jobs-card flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[length:var(--fs-xs)]"
            >
              <span className="min-w-0 flex-1 text-ink2">
                {skippedLeft === 1 ? 'You skipped 1 step.' : `You skipped ${skippedLeft} steps.`}{' '}
                Finish
                {skippedLeft === 1 ? ' it' : ' them'} whenever you're ready.
              </span>
              <button type="button" className="jobs-btn-soft" onClick={() => setSkipped(new Set())}>
                Show skipped steps
              </button>
            </div>
          ) : next === undefined ? (
            <div
              role="status"
              className="jobs-card flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[length:var(--fs-xs)]"
            >
              <span className="min-w-0 flex-1 font-medium text-ink">
                You're all set. Matches arrive in AI Apply.
              </span>
              <Link to={JOBS_PATHS.applyAI} className="jobs-btn-hue">
                Review matches
              </Link>
            </div>
          ) : null}
          <details className="jobs-card group overflow-hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-[length:var(--fs-sm)] font-semibold text-ink [&::-webkit-details-marker]:hidden">
              <Rocket className="size-3.5 text-ink3" aria-hidden />
              <span className="min-w-0 flex-1">Plan your first week</span>
              <span className="text-[length:var(--fs-xs)] font-normal text-ink3 max-sm:hidden">
                Optional · market pay, skill gaps, practice
              </span>
              <ChevronDown
                className="size-3.5 shrink-0 text-ink3 transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="border-t border-[var(--jobs-hairline)]">
              <CareerLaunchpadWizard onApplied={refresh} bare />
            </div>
          </details>
        </div>
        <SetupRail
          status={status}
          steps={steps}
          optional={optional}
          next={next}
          skipped={skipped}
          done={done}
          total={total}
        />
      </div>
      {kitOpen ? (
        <NewKitDialog
          onClose={() => setKitOpen(false)}
          onCreated={() => {
            refresh();
          }}
        />
      ) : null}
    </>
  );

  if (embedded) return content;

  return (
    <JobsScrollFrame innerClassName="max-w-6xl">
      <JobsCommandRow
        title="Get started"
        hue="teal"
        headingLevel={1}
        subtitle={`${done} of ${total} done`}
      />
      {content}
    </JobsScrollFrame>
  );
}
