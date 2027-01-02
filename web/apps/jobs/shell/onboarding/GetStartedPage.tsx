import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  FileTextIcon,
  Loader2Icon,
  PackagePlusIcon,
  PuzzleIcon,
  RocketIcon,
  SparklesIcon,
  TargetIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuth } from '@/platform/session/authContext';
import { cn } from '@/lib/utils/cn';
import { profilePathForMode } from '@/lib/navigation/productMode';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { getApplyPreferences, saveApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';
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
import { Step } from './Step';
import { ESSENTIAL_LABELS, VaultEssentialsStep } from './VaultEssentialsStep';

const MODES: ReadonlyArray<{ id: WorkMode; label: string }> = [
  { id: 'remote', label: 'Remote' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'on_site', label: 'On-site' },
];

const MAX_TITLES = 10;

function TargetsForm({ onSaved }: { onSaved: () => void }) {
  const { queryClient } = useAppRuntime();
  const ids = useId();
  const [titles, setTitles] = useState('');
  const [place, setPlace] = useState('');
  const [modes, setModes] = useState<WorkMode[]>([]);
  const edited = useRef({ titles: false, place: false, modes: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prefsQuery = useQuery(
    {
      queryKey: ['jobs', 'applyPreferences'],
      staleTime: 0,
      queryFn: () => getApplyPreferences(),
    },
    queryClient,
  );

  useEffect(() => {
    const prefs = prefsQuery.data;
    if (!prefs) return;
    if (!edited.current.titles) setTitles(prefs.titles.join(', '));
    const first = prefs.locationPrefs[0];
    if (first && !edited.current.place) setPlace(first.name);
    if (!edited.current.modes) {
      if (first) setModes(first.modes);
      else if (prefs.remotePref === 'any') setModes([]);
      else setModes([prefs.remotePref === 'onsite' ? 'on_site' : prefs.remotePref]);
    }
  }, [prefsQuery.data]);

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
    if (edited.current.titles && list.length > MAX_TITLES) {
      setError(`Add up to ${MAX_TITLES} job titles. You have ${list.length}.`);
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
        titles: edited.current.titles ? list : prefs.titles,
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
        <button tabIndex={busy ? -1 : 0} type="submit" className="jobs-btn-hue" disabled={busy}>
          {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          Save targets
        </button>
      </div>
    </form>
  );
}

const PRO_ADDS = [
  'AI Apply includes 200 monthly submissions and 20 active résumés.',
  '20 hosted résumé and cover-letter drafts a month. Your own AI key stays free.',
] as const;

function AIApplyStep({ entitled = true, onSaved }: { entitled?: boolean; onSaved: () => void }) {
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
          Continue with <strong className="text-ink">LinearBits Pro</strong> for more submissions.
          You can still upload résumés, build manual kits, and track applications free.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {upgradeAvailable ? (
            <button tabIndex={0} type="button" className="jobs-btn-hue" onClick={startUpgrade}>
              <SparklesIcon className="size-3.5" aria-hidden />
              Unlock AI Apply with Pro
            </button>
          ) : (
            <a href={`${profilePathForMode('jobs')}#billing`} className="jobs-btn-hue">
              See Pro plans
            </a>
          )}
          <button
            tabIndex={0}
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
                <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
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
      await saveAIApplySettings({ enabled: true, mode: 'manual' });
      onSaved();
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.status : 0;
      setError(
        status === 402 || status === 403
          ? {
              text: 'You need a plan with AI Apply to send applications.',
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
      <p className="text-ink2">
        Choose saved roles and approve their answers before submission. Free includes five trial
        submissions once per account.
      </p>
      {error ? (
        <p role="alert" className="text-[length:var(--fs-xs)] text-[var(--bad)]">
          {error.text}{' '}
          {error.plan ? (
            <a href={`${profilePathForMode('jobs')}#billing`} className="underline">
              See plans
            </a>
          ) : null}
        </p>
      ) : null}
      <div>
        <button
          tabIndex={busy || !canWrite ? -1 : 0}
          type="button"
          className="jobs-btn-hue"
          disabled={busy || !canWrite}
          title={canWrite ? undefined : 'Only the member can turn on AI Apply.'}
          onClick={() => void save()}
        >
          {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
          Enable AI Apply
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
  const [selectedStep, setSelectedStep] = useState<SetupStep | null>(null);

  const reqSeqRef = useRef(0);
  const refresh = useCallback(() => {
    const seq = ++reqSeqRef.current;
    getSetupStatus()
      .then((s) => { if (seq === reqSeqRef.current) { setStatus(s); setError(false); } })
      .catch(() => { if (seq === reqSeqRef.current) setError(true); });
  }, []);
  useEffect(() => () => { reqSeqRef.current += 1; }, []);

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
  const openStep = selectedStep ?? next;
  const skippedLeft = remaining.filter((step) => skipped.has(step) && !optional(step)).length;
  // Skipping only makes sense while another unfinished step can take its place;
  // an optional step can always be skipped.
  const skipFor = (step: SetupStep) =>
    openStep === step &&
    (optional(step) || remaining.some((other) => other !== step && !skipped.has(other)))
      ? () => {
          setSelectedStep(null);
          setSkipped((prev) => new Set(prev).add(step));
        }
      : undefined;
  const stepProps = (step: SetupStep) => ({
    index: steps.indexOf(step) + 1,
    done: isSetupStepDone(status, step),
    open: openStep === step,
    onToggle: () => setSelectedStep((curr) => (curr === step ? null : step)),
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
          <nav aria-label="Start your job search" className="flex flex-wrap gap-2">
            <Link className="jobs-btn-soft" to={JOBS_PATHS.resumes}>
              Create a résumé
            </Link>
            <Link className="jobs-btn-soft" to={JOBS_PATHS.search}>
              Find jobs
            </Link>
            <Link className="jobs-btn-soft" to={`${JOBS_PATHS.pipeline}?add=1`}>
              Save a job
            </Link>
            <Link className="jobs-btn-soft" to={JOBS_PATHS.pipeline}>
              Continue on your board
            </Link>
          </nav>
          <ol className="jobs-card flex flex-col divide-y divide-border-muted overflow-hidden border-border-default bg-surface-100 p-0">
            <Step
              {...stepProps('resume')}
              icon={<FileTextIcon className="size-3.5" />}
              title="Add your résumé"
              summary={
                status.resume
                  ? 'Your résumé is in.'
                  : 'Upload a résumé or write one to use when you apply.'
              }
            >
              <Link to={JOBS_PATHS.resumes} className="jobs-btn-hue self-start">
                Add your résumé
              </Link>
            </Step>
            <Step
              {...stepProps('preferences')}
              icon={<TargetIcon className="size-3.5" />}
              title="Say what you're looking for"
              summary={
                status.preferences
                  ? 'Your target titles are set.'
                  : 'Set your target job titles and locations.'
              }
            >
              <TargetsForm onSaved={refresh} />
            </Step>
            <Step
              {...stepProps('vault')}
              icon={<ClipboardCheckIcon className="size-3.5" />}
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
              icon={<SparklesIcon className="size-3.5" />}
              title="Set up AI Apply"
              summary={
                status.aiApplyEntitled === false
                  ? 'Upgrade to Pro for more AI Apply submissions.'
                  : status.matching
                    ? 'AI Apply is ready for roles you choose.'
                    : 'Review saved roles before adding them to the queue.'
              }
            >
              <AIApplyStep entitled={status.aiApplyEntitled !== false} onSaved={refresh} />
            </Step>
            {companionMode === 'hidden' ? null : (
              <Step
                {...stepProps('companion')}
                icon={<PuzzleIcon className="size-3.5" />}
                title="Connect Job Companion"
                summary={companionStepSummary(status.companion === true, companionMode)}
              >
                <CompanionStep onRecheck={refresh} />
              </Step>
            )}
            <Step
              {...stepProps('kit')}
              icon={<PackagePlusIcon className="size-3.5" />}
              title="Make your first application kit"
              summary={
                status.kit
                  ? 'You have an application kit.'
                  : 'Paste a job description; get a tailored résumé, cover letter and follow-up.'
              }
            >
              <button
                tabIndex={0}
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
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                onClick={() => setSkipped(new Set())}
              >
                Show skipped steps
              </button>
            </div>
          ) : next === undefined ? (
            <div
              role="status"
              className="jobs-card flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[length:var(--fs-xs)]"
            >
              <span className="min-w-0 flex-1 font-medium text-ink">
                You're all set. Pick a company and save your first role.
              </span>
              <Link to={JOBS_PATHS.search} className="jobs-btn-hue">
                Browse companies
              </Link>
            </div>
          ) : null}
          <details className="jobs-card group overflow-hidden border-border-default bg-surface-100">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-[length:var(--fs-sm)] font-semibold text-foreground [&::-webkit-details-marker]:hidden">
              <RocketIcon className="size-3.5 text-foreground-lighter" aria-hidden />
              <span className="min-w-0 flex-1">Plan your first week</span>
              <span className="text-[length:var(--fs-xs)] font-normal text-foreground-lighter max-sm:hidden">
                Optional · targets and practice goals
              </span>
              <ChevronDownIcon
                className="size-3.5 shrink-0 text-foreground-lighter transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="border-t border-border-muted">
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
