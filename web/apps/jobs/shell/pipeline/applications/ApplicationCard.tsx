import { AIApplyRunLink } from './AIApplyRunLink';
import type { AIApplyOpenApplication } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { memo, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  BellRingIcon,
  BotIcon,
  CalendarClockIcon,
  GlobeIcon,
  HourglassIcon,
  Loader2Icon,
  MapPinIcon,
  BriefcaseBusinessIcon,
  MessagesSquareIcon,
  SendIcon,
  SparklesIcon,
  TrophyIcon,
  type LucideIcon,
} from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { cn } from '@/lib/utils/cn';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { ApplicationMailSummary } from '@jobs/shell/pipeline/inbox/mailActionsApi';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { inHistory, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import {
  contractTypeLabel,
  employmentTypeLabel,
  leadSourceLabel,
  seniorityLabel,
} from '@jobs/shell/jobs/data/jobLabels';
import { ApplicationActionsMenu } from './ApplicationActionsMenu';
import { FitBadge } from './ApplicationFit';
import { ApplicationMailBadge, mailBadgeKind } from './ApplicationMailBadge';
import { applicationSources } from './applicationSource';
import {
  applicationCompany,
  applicationPay,
  applicationPlace,
  applicationTitle,
  manualApplyUrl,
  postingNotice,
  stageEvent,
} from './applicationText';
import { interviewWhen, needsFollowUp } from './trackerSignals';
import '../playCards.css';
import './applicationFit.css';

export const MOVE_HINT_ID = 'pipeline-move-hint';

interface NextMove {
  icon: LucideIcon;
  text: ReactNode;
  title?: string;
  /** `due`: a booked interview reads a step louder; `nudge`: a follow-up gets a warn icon. */
  tone?: 'due' | 'nudge';
}

/** The one move a card asks for next: its interview, a nudge, or what its stage waits on. */
function nextMove(app: Application, interview: InterviewEvent | undefined): NextMove | null {
  if (inHistory(app)) return null;
  if (interview) {
    return {
      icon: CalendarClockIcon,
      text: <>Interview {interviewWhen(interview.startsAt)}</>,
      tone: 'due',
    };
  }
  if (app.nextFollowUpAt) {
    const dueMs = Date.parse(app.nextFollowUpAt);
    const dueLabel = Number.isFinite(dueMs)
      ? new Date(dueMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : app.nextFollowUpAt.slice(0, 10);
    const isDueSoon = Number.isFinite(dueMs) && dueMs <= Date.now() + 24 * 60 * 60 * 1000;
    return {
      icon: BellRingIcon,
      text: app.nextAction ? `${dueLabel} · ${app.nextAction}` : `Follow up ${dueLabel}`,
      title: app.nextAction || `Scheduled follow-up on ${dueLabel}`,
      ...(isDueSoon ? { tone: 'nudge' as const } : {}),
    };
  }
  if (needsFollowUp(app)) {
    return {
      icon: BellRingIcon,
      text: 'Follow up',
      title: 'No change for a week — a good time to follow up.',
      tone: 'nudge',
    };
  }
  switch (app.status) {
    case 'saved':
      return app.kitReady
        ? { icon: SparklesIcon, text: 'Kit ready · apply' }
        : { icon: SendIcon, text: 'Apply next' };
    case 'applied':
      return { icon: HourglassIcon, text: 'Waiting on a reply' };
    case 'in_progress':
      return { icon: SendIcon, text: 'Finish application' };
    case 'interviewing':
      return { icon: MessagesSquareIcon, text: 'Line up the next round' };
    case 'offer':
      return { icon: TrophyIcon, text: 'Weigh the offer' };
    default:
      return null;
  }
}

/**
 * One application on the board. The whole card opens the detail; Shift+←/→
 * moves it; the "⋯" holds the posting link, stage steps, and snooze.
 */
export const ApplicationCard = memo(function ApplicationCard({
  app,
  stageIndex,
  stageCount,
  interview,
  mail,
  selected,
  dragging,
  canMove,
  canDrag = canMove,
  onOpen,
  onStep,
  onAIApply,
  aiApplyProLocked = false,
  onSnooze,
  onArchive,
  aiOpenRun,
  aiApplying,
  onDragStart,
  onDragEnd,
}: {
  app: Application;
  stageIndex?: number;
  stageCount?: number;
  interview?: InterviewEvent | undefined;
  /** This role's mail activity, linked from the card footer. */
  mail?: ApplicationMailSummary | undefined;
  selected: boolean;
  dragging: boolean;
  canMove: boolean;
  /** Drag between columns (wide screens); stage steps in the ⋯ menu follow `canMove`. */
  canDrag?: boolean;
  onOpen: (id: string) => void;
  onStep: (app: Application, direction: -1 | 1) => void;
  onAIApply?: ((app: Application) => void) | undefined;
  aiApplyProLocked?: boolean;
  onSnooze?: ((app: Application, days: number) => void) | undefined;
  onArchive?: ((app: Application, archived: boolean) => void) | undefined;
  aiOpenRun?: AIApplyOpenApplication | undefined;
  aiApplying?: boolean;
  onDragStart: (event: DragEvent<HTMLElement>, id: string) => void;
  onDragEnd: () => void;
}) {
  const title = applicationTitle(app);
  const company = applicationCompany(app);
  const event = stageEvent(app);
  const place = applicationPlace(app);
  const fullPlace = app.capturedLocation || app.job?.location || place;
  const closed =
    app.status === 'rejected' || app.status === 'withdrawn' || app.status === 'no_response';
  const canStepBack = canMove && typeof stageIndex === 'number' && stageIndex > 0;
  const canStepForward =
    canMove &&
    typeof stageIndex === 'number' &&
    typeof stageCount === 'number' &&
    stageIndex < stageCount - 1;
  const showAIControl =
    app.status === 'saved' &&
    !inHistory(app) &&
    Boolean(aiOpenRun || (onAIApply && (app.jobId || manualApplyUrl(app))));
  const postingClosed = closed ? null : postingNotice(app);
  const move = nextMove(app, interview);
  const MoveIcon = move?.icon;
  const mailKind = mailBadgeKind(mail);
  const sources = applicationSources(app).map(({ site }) => site);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!canMove || !event.shiftKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      onStep(app, event.key === 'ArrowRight' ? 1 : -1);
    }
  };

  return (
    <li
      draggable={canDrag}
      onDragStart={(event) => onDragStart(event, app.id)}
      onDragEnd={onDragEnd}
      data-selected={selected || undefined}
      data-dragging={dragging || undefined}
      className={cn('jobs-app-card group', canDrag && 'cursor-grab active:cursor-grabbing')}
    >
      <button
        tabIndex={0}
        type="button"
        data-application-id={app.id}
        onClick={() => onOpen(app.id)}
        onKeyDown={onKeyDown}
        aria-describedby={canMove ? MOVE_HINT_ID : undefined}
        className="jobs-app-card__body flex w-full min-w-0 flex-col gap-1.5 rounded-[inherit] p-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)]"
      >
        <span className="sr-only">
          {closed
            ? `${title} at ${company}.`
            : `${title} at ${company}, ${statusLabel(app.status)}.`}
        </span>
        <span
          aria-hidden
          className="jobs-app-card__head flex w-full min-w-0 items-center gap-1.5 pe-6"
        >
          <CompanyAvatar
            name={company}
            logoUrl={app.job?.companyLogoUrl}
            slug={app.job?.companySlug}
            className="h-6 w-6 rounded-md border border-edge"
            initialsClassName="text-[12px] font-semibold"
          />
          <span
            className="min-w-0 text-xs font-medium text-ink2 [overflow-wrap:anywhere]"
            title={company}
          >
            {company}
          </span>
        </span>
        <span
          aria-hidden
          title={title}
          className="w-full text-sm font-semibold [overflow-wrap:anywhere] leading-snug tracking-[-0.01em] text-ink"
        >
          {title}
        </span>
        {/* Where and when on one line: the place truncates, the stage date stays whole. */}
        <span className="flex w-full min-w-0 items-center gap-1.5 text-[12px] text-ink3">
          {place ? (
            <>
              <MapPinIcon className="h-3 w-3 shrink-0" aria-hidden />
              <span className="min-w-0 truncate" title={fullPlace}>
                {place}
              </span>
              <span aria-hidden>·</span>
            </>
          ) : null}
          <time
            dateTime={event.at}
            className={cn('shrink-0 tabular-nums', app.status === 'rejected' && 'text-bad')}
          >
            {event.verb} {relativeTime(event.at)}
          </time>
        </span>
        {(() => {
          const effType = app.contractType
            ? contractTypeLabel(app.contractType)
            : app.employmentType || app.job?.employmentType
              ? employmentTypeLabel(app.employmentType || app.job?.employmentType || '')
              : '';
          const effSeniority = app.job?.seniority ? seniorityLabel(app.job.seniority) : '';
          const effRate = applicationPay(app);
          const line = [effType, effRate, effSeniority].filter(Boolean).join(' · ');
          if (!line) return null;
          return (
            <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink3">
              <BriefcaseBusinessIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">{line}</span>
            </span>
          );
        })()}
        {sources.length > 0 ? (
          <span
            className="flex w-full min-w-0 items-center gap-1.5 text-[12px] text-ink3"
            title={`Found on ${sources.join(', ')}`}
          >
            <GlobeIcon className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">
              {sources[0]}
              {sources.length > 1 ? ` + ${sources.length - 1} more` : ''}
            </span>
          </span>
        ) : null}
        {app.historyReason === 'archived' || app.historyReason === 'old' ? (
          <span className="jobs-tag">
            {app.historyReason === 'archived' ? 'Archived' : 'Inactive · 60+ days'}
          </span>
        ) : null}
        {app.fit ||
        app.priority === 'high' ||
        app.leadSource ||
        app.resumeVariantId ||
        postingClosed ? (
          <span className="flex flex-wrap items-center gap-1 pt-0.5">
            <FitBadge fit={app.fit} />
            {app.priority === 'high' ? (
              <span className="jobs-tag" title="High priority lead (P1)">
                <span aria-hidden className="jobs-dot jobs-dot--warn" />
                P1
              </span>
            ) : null}
            {app.leadSource ? (
              <span className="jobs-tag">{leadSourceLabel(app.leadSource)}</span>
            ) : null}
            {app.resumeVariantId ? <span className="jobs-tag">Tailored résumé</span> : null}
            {postingClosed ? (
              <span className="jobs-tag" title={postingClosed.title}>
                <span aria-hidden className="jobs-dot jobs-dot--bad" />
                {postingClosed.label}
              </span>
            ) : null}
          </span>
        ) : null}
        {move && MoveIcon ? (
          <span
            className={cn('jobs-next jobs-app-card__next', move.tone === 'due' && 'text-ink2')}
            title={move.title}
          >
            <MoveIcon className={move.tone === 'nudge' ? 'text-warn' : undefined} aria-hidden />
            <span className="truncate">{move.text}</span>
          </span>
        ) : null}
      </button>
      {showAIControl || mailKind ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] px-2.5 py-1.5">
          {showAIControl ? (
            aiOpenRun ? (
              <AIApplyRunLink run={aiOpenRun} />
            ) : (
              <button
                tabIndex={aiApplying ? -1 : 0}
                type="button"
                disabled={aiApplying}
                aria-label={`AI Apply to ${title}`}
                onClick={() => onAIApply?.(app)}
                className="jobs-tag"
              >
                {aiApplying ? (
                  <Loader2Icon className="animate-spin" aria-hidden />
                ) : (
                  <BotIcon aria-hidden />
                )}
                {aiApplying ? 'Queuing…' : aiApplyProLocked ? 'AI Apply · Pro' : 'AI Apply'}
              </button>
            )
          ) : null}
          {mailKind ? (
            <ApplicationMailBadge
              summary={mail}
              roleLabel={`${title} at ${company}`}
              className="ms-auto"
            />
          ) : null}
        </div>
      ) : null}
      <ApplicationActionsMenu
        app={app}
        onStep={onStep}
        canStepBack={canStepBack}
        canStepForward={canStepForward}
        onSnooze={onSnooze}
        onArchive={onArchive}
        className="jobs-app-card__more"
      />
    </li>
  );
});
