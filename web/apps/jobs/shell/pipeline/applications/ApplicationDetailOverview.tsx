import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AwardIcon,
  BanknoteIcon,
  BookmarkIcon,
  BotIcon,
  CalendarClockIcon,
  CalendarPlusIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  Link2Icon,
  MapPinIcon,
  MessagesSquareIcon,
  MousePointerClickIcon,
  PanelRightOpenIcon,
  PaperclipIcon,
  PenLineIcon,
  SendIcon,
  Trash2Icon,
} from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { Button } from '@linearbits/shared/ui/formControls';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { JOBS_PATHS, searchJobPath } from '@jobs/jobsPaths';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { isPlainPrimaryClick } from '@jobs/shell/hub/shared/companionCapabilities';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import {
  APPLICATION_STATUSES,
  inHistory,
  stageOf,
  statusLabel,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { ApplicationOfferCard } from './ApplicationOfferCard';
import { ArchiveMenuItem } from './ApplicationActionsMenu';
import { GlanceGrid, StageTrack, type GlanceItem } from './ApplicationOverview';
import { downloadTrackerCsv } from './trackerCsv';
import { TentativeApplicationReview } from './TentativeApplicationReview';
import type { NoteFactKey, ParsedNotes } from './applicationNotes';
import { APPLY_METHOD_LABEL, exactDate, NOTE_ONLY_FACTS } from './applicationDetailParts';
import { PostingNoticeTag } from './PostingNoticeTag';
import { ApplicationJobBrief } from './ApplicationFit';
import { applicationSources } from './applicationSource';
import type { ApplicationPosting } from './useApplicationPosting';
import { applicationPay, linkHost, manualApplyUrl } from './applicationText';
import { interviewWhen } from './trackerSignals';

function buildApplicationGlanceItems({
  app,
  place,
  parsed,
  interview,
  onAddToCalendar,
}: {
  app: Application;
  place: string;
  parsed: ParsedNotes;
  interview?: InterviewEvent | undefined;
  onAddToCalendar: () => void;
}): GlanceItem[] {
  const noteFact = (key: NoteFactKey) => parsed.facts.find((fact) => fact.key === key);
  const glance: GlanceItem[] = [];
  const at = app.appliedAt || app.createdAt;
  glance.push({
    key: 'when',
    icon: app.appliedAt ? SendIcon : BookmarkIcon,
    label: app.appliedAt ? 'Applied' : 'Saved',
    value: exactDate(at) ?? 'Not recorded',
    hint: at ? relativeTime(at) : undefined,
  });
  const channel = noteFact('channel');
  const method = APPLY_METHOD_LABEL[app.applyMethod ?? ''];
  if (channel || (method && app.status !== 'saved')) {
    glance.push({
      key: 'channel',
      icon: MousePointerClickIcon,
      label: 'Applied via',
      value: channel?.value ?? method,
      fromNotes: Boolean(channel),
    });
  }
  const resume = noteFact('resume');
  if (resume || app.resumeVariantId || app.resumeId) {
    glance.push({
      key: 'resume',
      icon: resume ? PaperclipIcon : FileTextIcon,
      label: 'Résumé',
      value: resume?.value ?? (app.resumeVariantId ? 'Tailored résumé' : 'Résumé on file'),
      hint: resume && app.resumeVariantId ? 'Tailored for this role' : undefined,
      fromNotes: Boolean(resume),
    });
  }
  const cover = noteFact('coverLetter');
  if (cover || app.coverLetterId) {
    glance.push({
      key: 'cover',
      icon: FileTextIcon,
      label: 'Cover letter',
      value: cover?.value ?? 'Cover letter on file',
      fromNotes: Boolean(cover),
    });
  }
  const noteLocation = noteFact('location');
  if (place || noteLocation) {
    glance.push({
      key: 'location',
      icon: MapPinIcon,
      label: 'Location',
      value: place || noteLocation!.value,
      fromNotes: !place,
    });
  }
  const notePay = noteFact('salary');
  const postedPay = applicationPay(app);
  if (notePay || postedPay) {
    glance.push({
      key: 'pay',
      icon: BanknoteIcon,
      label: 'Pay',
      value: notePay?.value ?? postedPay,
      hint: !notePay ? 'As posted' : postedPay ? `Posted ${postedPay}` : undefined,
      fromNotes: Boolean(notePay),
    });
  }
  const website = safeExternalUrl(app.companyWebsite);
  if (website) {
    glance.push({
      key: 'website',
      icon: GlobeIcon,
      label: 'Company website',
      value: (
        <a
          className="text-[var(--jh-ink)] hover:underline"
          href={website}
          target="_blank"
          rel="noreferrer noopener"
        >
          {linkHost(website)}
        </a>
      ),
    });
  }
  const sources = applicationSources(app);
  if (sources.length > 0) {
    glance.push({
      key: 'sources',
      icon: Link2Icon,
      label: 'Found on',
      value: (
        <span className="flex flex-wrap gap-x-2">
          {sources.map(({ site, url }) => (
            <a
              key={url}
              className="text-[var(--jh-ink)] hover:underline"
              href={url}
              target="_blank"
              rel="noreferrer noopener"
            >
              {site}
            </a>
          ))}
        </span>
      ),
    });
  }
  if (app.postedAt) {
    glance.push({
      key: 'posted',
      icon: CalendarClockIcon,
      label: 'Posted',
      value: relativeTime(app.postedAt),
      title: exactDate(app.postedAt) ?? undefined,
    });
  }
  if (interview) {
    glance.push({
      key: 'interview',
      icon: CalendarClockIcon,
      label: 'Interview',
      value: (
        <>
          <span className="block">{interviewWhen(interview.startsAt)}</span>
          <Button
            size="xs"
            variant="quiet"
            className="mt-1 -ms-1.5"
            onClick={onAddToCalendar}
            aria-label={`Add to calendar: ${interview.title}`}
          >
            <CalendarPlusIcon className="h-3.5 w-3.5" aria-hidden />
            Add to calendar
          </Button>
        </>
      ),
    });
  }
  for (const { key, icon } of NOTE_ONLY_FACTS) {
    const fact = noteFact(key);
    if (!fact) continue;
    glance.push({
      key,
      icon,
      label: fact.label,
      value:
        key === 'email' ? (
          <a className="text-[var(--jh-ink)] hover:underline" href={`mailto:${fact.value}`}>
            {fact.value}
          </a>
        ) : key === 'phone' ? (
          <a
            className="text-[var(--jh-ink)] hover:underline"
            href={`tel:${fact.value.replace(/[^\d+]/g, '')}`}
          >
            {fact.value}
          </a>
        ) : (
          fact.value
        ),
      fromNotes: true,
    });
  }
  if (app.status !== 'saved') {
    glance.push({
      key: 'updated',
      icon: HistoryIcon,
      label: 'Last updated',
      value: exactDate(app.updatedAt) ?? 'Not recorded',
      hint: app.updatedAt ? relativeTime(app.updatedAt) : undefined,
    });
  }
  return glance;
}

export function ApplicationDetailOverview({
  app,
  posting,
  place,
  sourceUrl,
  parsed,
  interview,
  signedIn,
  canWrite,
  canSchedule,
  companionReady,
  hasAutoApply,
  aiQueued,
  queuingAI,
  renderWithdrawalMenuItem,
  onMove,
  onArchive,
  onSendWithAIApply,
  onOpenComposer,
  onOpenScheduler,
  onOpenWithCompanion,
  onCopyTitle,
  onCopyLink,
  onConfirmRemove,
  onAddToCalendar,
}: {
  app: Application;
  posting: ApplicationPosting;
  place: string;
  sourceUrl: string | null;
  parsed: ParsedNotes;
  interview?: InterviewEvent | undefined;
  signedIn: boolean;
  canWrite: boolean;
  canSchedule: boolean;
  companionReady: boolean;
  hasAutoApply: boolean;
  aiQueued: boolean;
  queuingAI: boolean;
  renderWithdrawalMenuItem: (close: () => void) => ReactNode;
  onMove: (status: ApplicationStatus) => void;
  onArchive?: ((app: Application, archived: boolean) => void) | undefined;
  onSendWithAIApply: () => void;
  onOpenComposer: () => void;
  onOpenScheduler: () => void;
  onOpenWithCompanion: (url?: string) => void;
  onCopyTitle: () => void;
  onCopyLink: () => void;
  onConfirmRemove: () => void;
  onAddToCalendar: () => void;
}) {
  const stageId = useId();
  // Kept by id: the detail stays mounted while the reader steps between roles.
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const applying = applyingId === app.id;
  const applyUrl = manualApplyUrl(app);
  const toApply =
    canWrite && !inHistory(app) && (app.status === 'saved' || app.status === 'in_progress');
  const stage = stageOf(app.status);
  const glance = buildApplicationGlanceItems({ app, place, parsed, interview, onAddToCalendar });
  const channelText =
    parsed.facts.find((fact) => fact.key === 'channel')?.value ??
    APPLY_METHOD_LABEL[app.applyMethod ?? ''];
  const summaryAt =
    app.status === 'saved' || app.status === 'tentative'
      ? app.createdAt
      : app.status === 'applied'
        ? app.appliedAt || app.updatedAt
        : app.updatedAt;
  const summary = (
    <>
      <strong>{statusLabel(app.status)}</strong>
      {app.historyReason === 'archived'
        ? ' · Archived'
        : app.historyReason === 'old'
          ? ' · Inactive for 60+ days'
          : null}
      {summaryAt ? (
        <>
          {' · '}
          {app.status === 'saved' || app.status === 'applied' || app.status === 'tentative'
            ? relativeTime(summaryAt)
            : `updated ${relativeTime(summaryAt)}`}
        </>
      ) : null}
      {app.status === 'applied' && channelText ? <> via {channelText}</> : null}
      <PostingNoticeTag app={app} className="jobs-tag ms-2 align-middle" hue="amber" />
    </>
  );

  return (
    <section data-application-section="Overview" tabIndex={-1} className="ad-section">
      <div className="ad-overview" data-hue={stage.hue}>
        <div className="ad-overview__top">
          <p className="ad-overview__summary">{summary}</p>
          <label htmlFor={stageId} className="sr-only">
            Stage
          </label>
          {/* The select sits invisibly over its pill: phones force controls to 16px. */}
          <span className="ad-stage-select">
            <span aria-hidden>{statusLabel(app.status)}</span>
            <ChevronDownIcon aria-hidden />
            <select
              id={stageId}
              value={app.status}
              disabled={!canWrite || app.status === 'tentative'}
              onChange={(event) => onMove(event.target.value as ApplicationStatus)}
              title="Move this application to another stage"
            >
              {APPLICATION_STATUSES.filter(
                (status) => status !== 'tentative' || app.status === 'tentative',
              ).map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </span>
        </div>
        <StageTrack status={app.status} appliedAt={app.appliedAt} />
        <GlanceGrid items={glance} />
        <div className="flex flex-wrap items-center gap-2">
          {signedIn && canWrite && app.status === 'saved' && (aiQueued || app.jobId || applyUrl) ? (
            aiQueued ? (
              <Button asChild size="sm" variant="primary">
                <Link to={JOBS_PATHS.applyAI}>
                  <BotIcon className="h-3.5 w-3.5" aria-hidden />
                  Open AI Apply
                </Link>
              </Button>
            ) : (
              <Button size="sm" variant="primary" loading={queuingAI} onClick={onSendWithAIApply}>
                <BotIcon className="h-3.5 w-3.5" aria-hidden />
                {hasAutoApply ? 'AI Apply' : 'AI Apply · Pro'}
              </Button>
            )
          ) : null}
          {toApply && applyUrl ? (
            <Button asChild size="sm" variant={app.status === 'saved' ? 'default' : 'primary'}>
              <a
                href={applyUrl}
                target="_blank"
                rel="noreferrer noopener"
                title={`Opens ${linkHost(applyUrl)}`}
                onClick={(event) => {
                  setApplyingId(app.id);
                  if (companionReady && isPlainPrimaryClick(event)) {
                    event.preventDefault();
                    onOpenWithCompanion(applyUrl);
                  }
                }}
              >
                <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
                Apply manually
              </a>
            </Button>
          ) : null}
          {app.job && app.job.source !== 'extension' ? (
            <Button asChild size="sm" variant={toApply ? 'quiet' : 'default'}>
              <Link to={searchJobPath(app.job.id)}>
                <FileTextIcon className="h-3.5 w-3.5" aria-hidden />
                View posting
              </Link>
            </Button>
          ) : sourceUrl && !(toApply && applyUrl === sourceUrl) ? (
            <Button asChild size="sm" variant={toApply ? 'quiet' : 'default'}>
              <a
                href={sourceUrl}
                target="_blank"
                rel="noreferrer noopener"
                onClick={(event) => {
                  if (companionReady && isPlainPrimaryClick(event)) {
                    event.preventDefault();
                    onOpenWithCompanion();
                  }
                }}
              >
                Open listing
                <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
              </a>
            </Button>
          ) : null}
          <Button size="sm" variant="quiet" onClick={onOpenComposer}>
            <PenLineIcon className="h-3.5 w-3.5" aria-hidden />
            Draft a message
          </Button>
          <MoreMenu label="More actions" iconOnly width={260} hue={stage.hue}>
            {(close) => (
              <>
                <MenuItem
                  icon={MessagesSquareIcon}
                  label="Practice a mock interview"
                  to={`${JOBS_PATHS.mockInterviews}?applicationId=${encodeURIComponent(app.id)}`}
                  close={close}
                />
                {canSchedule ? (
                  <MenuItem
                    icon={CalendarPlusIcon}
                    label="Interview booking link…"
                    hint="Let the employer pick a time"
                    opensDialog
                    close={close}
                    onClick={onOpenScheduler}
                  />
                ) : null}
                {companionReady && sourceUrl ? (
                  <MenuItem
                    icon={PanelRightOpenIcon}
                    label="Open with Companion"
                    hint="The listing with the Companion side panel"
                    close={close}
                    onClick={() => onOpenWithCompanion()}
                  />
                ) : null}
                <MenuItem icon={CopyIcon} label="Copy title" close={close} onClick={onCopyTitle} />
                <MenuItem
                  icon={Link2Icon}
                  label="Copy application link"
                  close={close}
                  onClick={onCopyLink}
                />
                <MenuItem
                  icon={DownloadIcon}
                  label="Export this application"
                  hint="CSV, one row"
                  close={close}
                  onClick={() => downloadTrackerCsv([app])}
                />
                {renderWithdrawalMenuItem(close)}
                {canWrite && onArchive ? (
                  <ArchiveMenuItem app={app} close={close} onArchive={onArchive} />
                ) : null}
                {canWrite ? (
                  <MenuItem
                    icon={Trash2Icon}
                    label="Remove from tracker…"
                    close={close}
                    onClick={onConfirmRemove}
                  />
                ) : null}
              </>
            )}
          </MoreMenu>
        </div>
        {applying && toApply ? (
          <div role="status" className="ad-applied-check">
            <span>Finished applying on the employer’s site?</span>
            <Button
              size="xs"
              variant="primary"
              onClick={() => {
                setApplyingId(null);
                onMove('applied');
              }}
            >
              Mark applied
            </Button>
            <Button size="xs" variant="quiet" onClick={() => setApplyingId(null)}>
              Not yet
            </Button>
          </div>
        ) : null}
      </div>
      <ApplicationJobBrief key={app.id} posting={posting} />
    </section>
  );
}

export function ApplicationDetailStatusBanners({
  app,
  company,
  title,
  signedIn,
  canWrite,
  onReviewed,
  onReviewDirtyChange,
  onOpenAcceptOffer,
}: {
  app: Application;
  company: string;
  title: string;
  signedIn: boolean;
  canWrite: boolean;
  onReviewed?: (() => void) | undefined;
  onReviewDirtyChange: (dirty: boolean) => void;
  onOpenAcceptOffer: () => void;
}) {
  return (
    <>
      {app.status === 'tentative' && signedIn && canWrite ? (
        <TentativeApplicationReview
          key={app.id}
          app={app}
          onReviewed={onReviewed}
          onDirtyChange={onReviewDirtyChange}
        />
      ) : null}
      {app.forwardedEmail ? (
        <div className="grid gap-1 rounded-xl border border-edge bg-panel2 p-3 text-xs text-ink2">
          <span className="font-medium text-ink">
            Original forwarded email · unverified headers
          </span>
          <span className="break-words">From: {app.forwardedEmail.sender}</span>
          <span className="break-words">Subject: {app.forwardedEmail.subject}</span>
          {app.forwardedEmail.date ? (
            <span className="break-words">Date: {app.forwardedEmail.date}</span>
          ) : null}
        </div>
      ) : null}
      {app.status === 'accepted' ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-good/30 bg-good/10 px-3 py-2 text-[length:var(--fs-xs)] text-ink"
        >
          <AwardIcon className="h-4 w-4 shrink-0 text-good" aria-hidden />
          <span>
            <strong className="font-semibold">Offer accepted.</strong> Recorded as hired.
          </span>
        </div>
      ) : null}
      {app.status === 'offer' && signedIn && canWrite ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/30 bg-good/5 px-3 py-2">
          <span className="min-w-0 text-[length:var(--fs-xs)] text-ink2">
            <strong className="font-semibold text-ink">Ready to accept?</strong> Marks it hired and
            pauses AI Apply.
          </span>
          <Button variant="primary" size="xs" onClick={onOpenAcceptOffer}>
            <AwardIcon className="h-3.5 w-3.5" aria-hidden />
            Accept offer
          </Button>
        </div>
      ) : null}
      {signedIn && (app.status === 'offer' || app.status === 'accepted') ? (
        <ApplicationOfferCard
          key={app.id}
          applicationId={app.id}
          companyName={company}
          roleTitle={title}
          canWrite={canWrite}
        />
      ) : null}
      {app.status === 'no_response' ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Closed without a reply. If the recruiter responds later, move the role back to Applied to
          reopen it.
        </p>
      ) : null}
    </>
  );
}
