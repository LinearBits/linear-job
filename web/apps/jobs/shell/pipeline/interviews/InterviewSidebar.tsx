import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  Check,
  ClipboardList,
  Clock,
  Copy,
  Link2,
  Star,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { useLiveCatalog } from '@/content/catalogStore';
import { useKeyedCopyFeedback } from '@/hooks/useCopyFeedback';
import { listEventTypes, type CalendlyEventType } from '@/platform/api/calendlyApi';
import {
  CALENDLY_COPY_FEEDBACK_MS,
  durationLabel,
  publicBookingUrl,
} from '@/surfaces/career/calendly/calendlyUi';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { normalizeLearningProfile } from '@/surfaces/learning/learn/dashboard/learningInsights';
import { interviewChipLabel } from '@/surfaces/learning/learn/interview-setup/interviewSetup';
import { openInterviewSetup } from '@/surfaces/learning/learn/interview-setup/interviewSetupStore';
import { nextCompanyTemplateItemId } from '@/surfaces/learning/learn/plans/data/companyPlanTemplates';
import { useDeviceLearnProfile } from '@/store/persistence/learnProfile';
import { useProgressStats } from '@/store/persistence/progress';
import { useWorkspaceNavigation } from '@/store/workspace';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  INTERVIEW_PAD_KEY,
  jobsAccountScopeWritable,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';
import { SideSheet } from '../SideSheet';
import { useSchedulingAvailable } from '../useSchedulingAvailable';
import {
  adoptJobsInterview,
  learnProfileMatches,
  useNextJobsInterview,
  type JobsInterviewForLearn,
} from './learnInterviewBridge';

const MAX_LINKS = 3;

/**
 * The interview the learner is preparing for — what the old header chip held.
 * `null` while `interview_setup` is off: the setup dialog is not mounted then.
 */
export function useInterviewPrep() {
  const gate = useFeatureGate();
  const stored = useDeviceLearnProfile();
  const stats = useProgressStats();
  const catalog = useLiveCatalog();
  const { openProblem, enterLearn } = useWorkspaceNavigation();
  const profile = normalizeLearningProfile(stored.profile);
  const companyId = profile.targetCompanyId;

  const practice = useCallback(() => {
    const nextId = nextCompanyTemplateItemId(companyId, (id) => {
      if (!catalog.getItem(id)) return false;
      const stat = stats[id];
      return Boolean(stat?.runPassed || stat?.mastered);
    });
    if (nextId) openProblem(nextId);
    else enterLearn();
  }, [catalog, companyId, enterLearn, openProblem, stats]);

  if (!gate(['interview_setup'])) return null;
  return {
    profile,
    label: interviewChipLabel(profile),
    setUp: () => openInterviewSetup({ source: 'chip' }),
    practice,
  };
}

/** Offers the next scheduled Jobs interview as Learn's interview, when they differ. */
function JobsInterviewSuggestion({ next }: { next: JobsInterviewForLearn }) {
  const when = new Date(next.startsAt).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return (
    <div
      role="note"
      className="flex flex-col gap-1.5 rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-2 text-[length:var(--fs-xs)]"
    >
      <span className="text-ink2">
        {next.companyName ? (
          <>
            Your <span className="font-semibold text-ink">{next.companyName}</span> interview is on{' '}
            {when}.
          </>
        ) : (
          <>
            <span className="font-semibold text-ink">{next.title}</span> is on {when}.
          </>
        )}
        {next.learnCompanyId
          ? ' Practice plans can follow its company and count down to it.'
          : ' Practice plans can count down to it.'}
      </span>
      <Button
        size="xs"
        variant="quiet"
        className="self-start"
        onClick={() => adoptJobsInterview(next)}
      >
        <CalendarClock className="h-3 w-3" aria-hidden />
        Prepare for this interview
      </Button>
    </div>
  );
}

/** A titled block inside the Interviews rail: small icon, title, actions on the right. */
function RailSection({
  id,
  icon: Icon,
  title,
  actions,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2 p-3">
      <div className="flex min-h-7 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <h2 id={id} className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
          {title}
        </h2>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Your interview: company and countdown, the next problem for it, and setup. */
function InterviewDateSection() {
  const prep = useInterviewPrep();
  const next = useNextJobsInterview();
  if (!prep) return null;
  const { label, setUp, practice } = prep;
  const suggestion = next && !learnProfileMatches(prep.profile, next) ? next : null;

  return (
    <RailSection
      id="interview-prep-date"
      icon={CalendarClock}
      title="Your interview"
      actions={
        label ? (
          <Button variant="quiet" size="xs" aria-label="Change your interview" onClick={setUp}>
            Change
          </Button>
        ) : null
      }
    >
      {label ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-[length:var(--fs-sm)] font-semibold tracking-tight text-ink">
            {label}
          </p>
          <Button size="xs" onClick={practice}>
            Practice the next problem
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-ink3">
          <span className="min-w-0">No interview date set</span>
          <Button size="xs" onClick={setUp}>
            <CalendarClock className="h-3 w-3" aria-hidden />
            Set your interview
          </Button>
        </div>
      )}
      {suggestion ? <JobsInterviewSuggestion next={suggestion} /> : null}
    </RailSection>
  );
}

type LinksState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; eventTypes: CalendlyEventType[] };

/** Shareable booking links, copyable without leaving the tracker. */
function BookingLinksSection() {
  const [state, setState] = useState<LinksState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { copiedKey, copy } = useKeyedCopyFeedback<string>(CALENDLY_COPY_FEEDBACK_MS);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    void listEventTypes().then((list) => {
      if (!alive) return;
      setState(list === null ? { status: 'error' } : { status: 'ready', eventTypes: list });
    });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const shareable =
    state.status === 'ready'
      ? state.eventTypes.filter((et) => et.linkEnabled).slice(0, MAX_LINKS)
      : [];

  return (
    <RailSection
      id="interview-prep-links"
      icon={Link2}
      title="Booking links"
      actions={
        <Link to={JOBS_PATHS.scheduler} className="jobs-card__link">
          Scheduler
          <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      }
    >
      {state.status === 'loading' ? (
        <div role="status" aria-label="Loading your booking links" className="grid gap-1.5">
          <Skeleton className="h-7 w-full" />
        </div>
      ) : state.status === 'error' ? (
        <div className="flex items-center justify-between gap-2 text-[length:var(--fs-xs)] text-bad">
          <span>Couldn’t load your booking links.</span>
          <Button variant="quiet" size="xs" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </Button>
        </div>
      ) : shareable.length === 0 ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          No booking links yet. Publish one in the Scheduler.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--jobs-hairline)]">
          {shareable.map((et) => (
            <li
              key={et.id}
              className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-ink">{et.title}</span>
                <span className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
                  <Clock className="h-3 w-3" aria-hidden />
                  {durationLabel(et.durationMinutes)}
                </span>
              </span>
              <Button
                variant="quiet"
                size="xs"
                aria-label={
                  copiedKey === et.id ? `${et.title} link copied` : `Copy ${et.title} link`
                }
                onClick={() => void copy(et.id, publicBookingUrl(et.publicToken))}
              >
                {copiedKey === et.id ? (
                  <Check className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </RailSection>
  );
}

/** Whether the Interviews rail has any prep section to show. */
function useInterviewSidebarVisible(): boolean {
  const gate = useFeatureGate();
  const scheduling = useSchedulingAvailable();
  return scheduling || gate(['interview_setup']);
}

interface InterviewPrepPadState {
  mode: 'cheatsheet' | 'debrief';
  pitchNotes: string;
  questionsToAsk: string;
  confidence: number;
  debriefTakeaways: string;
}

const DEFAULT_PAD: InterviewPrepPadState = {
  mode: 'cheatsheet',
  pitchNotes: '',
  questionsToAsk:
    '1. What does success look like in the first 90 days?\n2. What is the toughest technical bottleneck the team is tackling next?',
  confidence: 4,
  debriefTakeaways: '',
};

function readInterviewPad(): InterviewPrepPadState {
  try {
    const raw = window.localStorage.getItem(scopedJobsKey(INTERVIEW_PAD_KEY));
    if (!raw) return DEFAULT_PAD;
    const parsed = JSON.parse(raw) as Partial<InterviewPrepPadState>;
    return {
      mode: parsed.mode === 'debrief' ? 'debrief' : 'cheatsheet',
      pitchNotes: typeof parsed.pitchNotes === 'string' ? parsed.pitchNotes : '',
      questionsToAsk:
        typeof parsed.questionsToAsk === 'string'
          ? parsed.questionsToAsk
          : DEFAULT_PAD.questionsToAsk,
      confidence:
        typeof parsed.confidence === 'number' && parsed.confidence >= 1 && parsed.confidence <= 5
          ? parsed.confidence
          : 4,
      debriefTakeaways: typeof parsed.debriefTakeaways === 'string' ? parsed.debriefTakeaways : '',
    };
  } catch {
    return DEFAULT_PAD;
  }
}

const PAD_FIELD =
  'w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-normal leading-5 text-ink placeholder:text-ink3';

/** The prep pad (pitch cues, questions to ask, debrief) in a side sheet, saved on this device. */
function InterviewPrepSheet({ onClose }: { onClose: () => void }) {
  const [pad, setPad] = useState<InterviewPrepPadState>(readInterviewPad);

  const updatePad = (patch: Partial<InterviewPrepPadState>) => {
    const next = { ...pad, ...patch };
    setPad(next);
    if (!jobsAccountScopeWritable()) return;
    try {
      window.localStorage.setItem(scopedJobsKey(INTERVIEW_PAD_KEY), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  return (
    <SideSheet
      title="Prep notes"
      subtitle="Saved on this device"
      icon={ClipboardList}
      hue="violet"
      onClose={onClose}
      actions={
        <div
          className="inline-flex rounded-md border border-[var(--jobs-hairline)] bg-panel p-0.5 text-[length:var(--fs-2xs)]"
          role="group"
          aria-label="Cheatsheet or post-interview debrief"
        >
          {(
            [
              ['cheatsheet', 'Cheatsheet'],
              ['debrief', 'Debrief'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={pad.mode === id}
              onClick={() => updatePad({ mode: id })}
              className={cn(
                'rounded px-2 py-1 font-medium transition-colors',
                pad.mode === id ? 'bg-panel2 text-ink' : 'text-ink3 hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      {pad.mode === 'cheatsheet' ? (
        <div
          className="grid gap-3 text-[length:var(--fs-xs)]"
          data-testid="interview-cheatsheet-view"
        >
          <label className="grid gap-1 font-medium text-ink2">
            <span>STAR stories and 60-second pitch</span>
            <textarea
              rows={6}
              value={pad.pitchNotes}
              onChange={(e) => updatePad({ pitchNotes: e.target.value })}
              placeholder="Key wins, metrics, and trade-offs to highlight…"
              className={PAD_FIELD}
            />
          </label>
          <label className="grid gap-1 font-medium text-ink2">
            <span>Questions to ask the interviewer</span>
            <textarea
              rows={5}
              value={pad.questionsToAsk}
              onChange={(e) => updatePad({ questionsToAsk: e.target.value })}
              className={PAD_FIELD}
            />
          </label>
        </div>
      ) : (
        <div className="grid gap-3 text-[length:var(--fs-xs)]" data-testid="interview-debrief-view">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-ink2">How it went</span>
            <div
              className="flex items-center gap-0.5"
              role="group"
              aria-label="Round confidence rating"
            >
              {[1, 2, 3, 4, 5].map((rating) => (
                <button
                  key={rating}
                  type="button"
                  aria-label={`Rate confidence ${rating} of 5`}
                  aria-pressed={pad.confidence === rating}
                  onClick={() => updatePad({ confidence: rating })}
                  className="grid size-7 place-items-center rounded text-amber-500 hover:bg-panel2"
                >
                  <Star
                    className="h-3.5 w-3.5"
                    fill={rating <= pad.confidence ? 'currentColor' : 'none'}
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </div>
          <label className="grid gap-1 font-medium text-ink2">
            <span>Questions asked and takeaways</span>
            <textarea
              rows={8}
              value={pad.debriefTakeaways}
              onChange={(e) => updatePad({ debriefTakeaways: e.target.value })}
              placeholder="The prompts, edge cases, and anything to mention in a thank-you note…"
              className={PAD_FIELD}
            />
          </label>
        </div>
      )}
    </SideSheet>
  );
}

/**
 * The Interviews rail: one card holding `leading` (the calendar), your
 * interview date, booking links, and a button to the prep notes sheet.
 * Nothing at all when it would be empty.
 */
export function InterviewSidebar({ leading }: { leading?: ReactNode } = {}) {
  const gate = useFeatureGate();
  const scheduling = useSchedulingAvailable();
  const visible = useInterviewSidebarVisible();
  const [prepOpen, setPrepOpen] = useState(false);
  if (!visible && !leading) return null;
  const setup = gate(['interview_setup']);
  return (
    <aside
      className="jobs-card grid min-w-0 self-start overflow-hidden md:grid-cols-2 xl:sticky xl:top-3 xl:grid-cols-1"
      aria-label="Interview calendar and prep"
    >
      {leading ? (
        <div className="min-w-0 p-3 md:border-r md:border-[var(--jobs-hairline)] xl:border-r-0">
          {leading}
        </div>
      ) : null}
      {visible ? (
        <div
          className={cn(
            'grid min-w-0 content-start divide-y divide-[var(--jobs-hairline)]',
            leading && 'border-t border-[var(--jobs-hairline)] md:border-t-0 xl:border-t',
          )}
        >
          {setup ? <InterviewDateSection /> : null}
          {scheduling ? <BookingLinksSection /> : null}
          <div className="flex items-center gap-2 px-3 py-2">
            <ClipboardList className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] text-ink3">
              Pitch, questions to ask, debrief
            </span>
            <Button size="xs" variant="quiet" onClick={() => setPrepOpen(true)}>
              Prep notes
              <ArrowRight className="h-3 w-3" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
      {prepOpen ? <InterviewPrepSheet onClose={() => setPrepOpen(false)} /> : null}
    </aside>
  );
}
