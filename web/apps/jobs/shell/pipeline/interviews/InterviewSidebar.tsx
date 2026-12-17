import { useState, type ReactNode } from 'react';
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
import { calendlyHashBody } from '@/lib/navigation/calendlyRoute';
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
import { PAD_TEXT_LIMIT } from '@jobs/shell/deviceNotes/interviewPad';
import { useSyncedInterviewPad } from '@jobs/shell/deviceNotes/useSyncedNotes';
import { SideSheet } from '../SideSheet';
import { useSchedulingAvailable } from '../useSchedulingAvailable';
import { useBookingLinks } from './useBookingLinks';
import {
  adoptJobsInterview,
  learnProfileMatches,
  useNextJobsInterview,
  type JobsInterviewForLearn,
} from './learnInterviewBridge';

const MAX_LINKS = 3;
const PREP_FLAGS = ['learn', 'interview_setup'] as const;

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
  if (!gate(PREP_FLAGS)) return null;
  const profile = normalizeLearningProfile(stored.profile);
  const companyId = profile.targetCompanyId;
  const nextId =
    companyId &&
    nextCompanyTemplateItemId(companyId, (id) => {
      if (!catalog.getItem(id)) return true;
      const stat = stats[id];
      return Boolean(stat?.runPassed || stat?.mastered);
    });

  return {
    profile,
    label: interviewChipLabel(profile),
    setUp: () => openInterviewSetup({ source: 'chip' }),
    practiceLabel: nextId ? 'Practice the next problem' : 'Open Learn',
    practice: () => (nextId ? openProblem(nextId) : enterLearn()),
  };
}

/** Offers the next scheduled Jobs interview as Learn's interview, when they differ. */
function JobsInterviewSuggestion({ next }: { next: JobsInterviewForLearn }) {
  const when = new Date(next.startsAt).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  return (
    <div
      role="note"
      className="grid min-w-0 gap-2 rounded-theme border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] p-2.5 text-xs leading-5 text-ink2 [overflow-wrap:anywhere]"
    >
      <div>
        <p className="font-medium text-ink">{next.companyName || next.title}</p>
        <time dateTime={next.startsAt}>{when}</time>
      </div>
      <p>
        {next.learnCompanyId
          ? 'Use this company and date for your practice plan in Learn.'
          : 'Use this date in Learn. Your practice company stays the same.'}
      </p>
      <Button
        size="xs"
        variant="primary"
        className="justify-self-start"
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
        <h2 id={id} className="min-w-0 flex-1 text-[13px] font-semibold text-ink">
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
      title="Practice in Learn"
      actions={
        label || suggestion ? (
          <Button
            variant="quiet"
            size="xs"
            aria-label={label ? 'Change your interview' : 'Set manually'}
            onClick={setUp}
          >
            {label ? 'Change' : 'Set manually'}
          </Button>
        ) : null
      }
    >
      {label ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            className="min-w-0 text-[length:var(--fs-sm)] font-semibold tracking-tight text-ink"
          >
            {label}
          </p>
          <Button size="xs" onClick={practice}>
            {prep.practiceLabel}
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Button>
        </div>
      ) : suggestion ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs)] text-ink3">
          <span className="min-w-0">Set a date and company to plan your practice.</span>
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

/** Shareable booking links, copyable without leaving the tracker. */
function BookingLinksSection() {
  const { state, retry } = useBookingLinks();
  const [copying, setCopying] = useState('');
  const [failedUrl, setFailedUrl] = useState('');
  const { copiedKey, copy, reset } = useKeyedCopyFeedback<string>(CALENDLY_COPY_FEEDBACK_MS);
  const shareable = state.status === 'ready' ? state.links.slice(0, MAX_LINKS) : [];

  async function copyLink(id: string, url: string) {
    reset();
    setCopying(id);
    setFailedUrl('');
    const copied = await copy(id, url).catch(() => false);
    if (!copied) setFailedUrl(url);
    setCopying('');
  }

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
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 text-xs text-bad"
        >
          <span>Couldn’t load your booking links.</span>
          <Button variant="quiet" size="xs" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : shareable.length === 0 ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          No active booking links. Publish one in Scheduler so people can choose a time.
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
                variant="ghost"
                size="xs"
                loading={copying === et.id}
                disabled={Boolean(copying) && copying !== et.id}
                aria-label={
                  copiedKey === et.id ? `${et.title} link copied` : `Copy ${et.title} link`
                }
                onClick={() => void copyLink(et.id, publicBookingUrl(et.publicToken))}
              >
                {copiedKey === et.id ? (
                  <Check className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                )}
                {copiedKey === et.id ? 'Copied' : 'Copy'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failedUrl ? (
        <label className="grid min-w-0 gap-1 text-xs text-ink2">
          <span role="alert">Couldn’t copy the link. Copy it from this field.</span>
          <input
            className="min-w-0 rounded-theme border border-edge bg-panel p-2 text-ink focus-visible:ring-2 focus-visible:ring-accent"
            readOnly
            value={failedUrl}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2 border-t border-[var(--jobs-hairline)] pt-2">
        <Button asChild size="xs" variant="ghost">
          <Link to={`${JOBS_PATHS.scheduler}#${calendlyHashBody({ tab: 'availability' })}`}>
            Availability
          </Link>
        </Button>
        <Button asChild size="xs" variant="ghost">
          <Link to={`${JOBS_PATHS.scheduler}#${calendlyHashBody({ tab: 'bookings' })}`}>
            Bookings
          </Link>
        </Button>
      </div>
    </RailSection>
  );
}

const PAD_FIELD =
  'w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-normal leading-5 text-ink placeholder:text-ink3';

const PAD_STATUS = {
  device: 'Saved on this device',
  synced: 'Saved to your account',
  unsynced: 'Not saved to your account yet; kept on this device',
} as const;

/** The prep pad (pitch cues, questions to ask, debrief) in a side sheet, kept with the account. */
function InterviewPrepSheet({ onClose }: { onClose: () => void }) {
  const { pad, update: updatePad, status, problem } = useSyncedInterviewPad();

  return (
    <SideSheet
      title="Prep notes"
      subtitle={problem ? `Not saved to your account: ${problem}` : PAD_STATUS[status]}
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
              maxLength={PAD_TEXT_LIMIT}
              className={PAD_FIELD}
            />
          </label>
          <label className="grid gap-1 font-medium text-ink2">
            <span>Questions to ask the interviewer</span>
            <textarea
              rows={5}
              value={pad.questionsToAsk}
              onChange={(e) => updatePad({ questionsToAsk: e.target.value })}
              maxLength={PAD_TEXT_LIMIT}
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
              maxLength={PAD_TEXT_LIMIT}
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
  const setup = gate(PREP_FLAGS);
  const visible = scheduling || setup;
  const split = Boolean(leading && visible);
  const [prepOpen, setPrepOpen] = useState(false);
  if (!visible && !leading) return null;
  return (
    <aside
      className={cn(
        'jobs-card grid min-w-0 self-start overflow-hidden xl:sticky xl:top-3',
        split && 'md:grid-cols-2 xl:grid-cols-1',
      )}
      aria-label="Interview calendar and prep"
    >
      {leading ? (
        <div
          className={cn(
            'min-w-0 p-3',
            split && 'md:border-r md:border-[var(--jobs-hairline)] xl:border-r-0',
          )}
        >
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
