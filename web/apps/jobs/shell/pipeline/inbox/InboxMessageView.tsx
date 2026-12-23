import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BriefcaseIcon, ChevronDownIcon, ExternalLinkIcon, XIcon } from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { APPLICATION_STATUSES, statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { Linkified, OtpCopyChip, extractOtpCode, messageTime, splitQuoted } from './mailText';
import { MailAvatar, MailLabelChip } from './mailUi';
import { stageHue } from './InboxRow';

/** One message in a conversation, normalised across apply mail and employer messages. */
export interface ViewMessage {
  key: string;
  out: boolean;
  fromName: string;
  fromAddress?: string | undefined;
  to?: string | undefined;
  at: string;
  body: string;
  unread: boolean;
  label?: string | undefined;
  /** Delivery state of an outbound or employer-conversation reply, in words. */
  status?: string | undefined;
  /** Bounce or delivery-delay explanation when an outbound message failed. */
  deliveryError?: string | undefined;
  /** The candidate's own forwarded copy (to their email), not a reply to the employer. */
  forwarded?: boolean | undefined;
}

export function MailMessageCard({
  message,
  collapsed,
  onExpand,
}: {
  message: ViewMessage;
  collapsed: boolean;
  onExpand: () => void;
}) {
  const [showQuoted, setShowQuoted] = useState(false);
  const { main, quoted } = splitQuoted(message.body);
  const otp = !message.out ? extractOtpCode(message.body) : null;
  const who = message.out ? 'You' : message.fromName || message.fromAddress || 'Sender';
  if (collapsed) {
    return (
      <div
        className="mx-msg"
        data-out={message.out ? '' : undefined}
        data-collapsed=""
        role="button"
        tabIndex={0}
        aria-label={`Show message from ${who}`}
        onClick={onExpand}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onExpand();
          }
        }}
      >
        <MailAvatar name={message.out ? 'You' : who} size="sm" />
        <div className="min-w-0">
          <div className="mx-msg__head">
            <span className="mx-msg__from">{who}</span>
            <span className="mx-msg__time">{messageTime(message.at)}</span>
          </div>
          <p className="mx-msg__snippet">
            {message.forwarded
              ? `Forwarded to ${message.to || 'your email'}`
              : main.replace(/\s+/g, ' ').slice(0, 180)}
          </p>
        </div>
      </div>
    );
  }
  return (
    <article className="mx-msg" data-out={message.out ? '' : undefined}>
      <MailAvatar name={message.out ? 'You' : who} size="md" />
      <div className="min-w-0">
        <div className="mx-msg__head">
          {message.unread ? (
            <>
              <span aria-hidden className="jobs-dot jobs-dot--accent" />
              <span className="sr-only">Unread</span>
            </>
          ) : null}
          <span className="mx-msg__from" title={message.fromAddress}>
            {who}
          </span>
          {message.out && message.to ? (
            <span className="mx-msg__addr">
              {message.forwarded ? 'forwarded to' : 'to'} {message.to}
            </span>
          ) : !message.out && message.fromAddress && message.fromAddress !== who ? (
            <span className="mx-msg__addr">{message.fromAddress}</span>
          ) : null}
          <span className="mx-msg__time">
            {message.status ? `${message.status} · ` : ''}
            <time dateTime={message.at}>{messageTime(message.at)}</time>
          </span>
        </div>
        {otp || message.label ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {otp ? <OtpCopyChip code={otp} /> : null}
            <MailLabelChip label={message.label} />
          </div>
        ) : null}
        <div className="mx-msg__body">{main ? <Linkified text={main} /> : '(empty)'}</div>
        {message.deliveryError ? (
          <p role="note" className="mt-1.5 text-[length:var(--fs-2xs)] font-medium text-bad">
            {message.status ? `${message.status}: ` : ''}
            {message.deliveryError}
          </p>
        ) : null}
        {quoted ? (
          <>
            <button
              tabIndex={0}
              type="button"
              className="mx-quote-toggle mt-1 rounded px-1 text-[12px] font-bold tracking-widest text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
              aria-expanded={showQuoted}
              aria-label={showQuoted ? 'Hide quoted text' : 'Show quoted text'}
              onClick={() => setShowQuoted((value) => !value)}
            >
              •••
            </button>
            {showQuoted ? <div className="mx-quote">{quoted}</div> : null}
          </>
        ) : null}
      </div>
    </article>
  );
}

/**
 * The role a conversation is about, with its pipeline stage (changeable here)
 * and the way into the tracker; or, for an unlinked thread, a suggested role.
 */
export function RoleStrip({
  applicationId,
  title,
  company,
  status,
  jobId,
  onStage,
  onOpenJob,
  stageBusy,
  extra,
}: {
  applicationId: string;
  title: string;
  company: string;
  status: string;
  jobId?: string | undefined;
  onStage?: ((status: ApplicationStatus) => void) | undefined;
  onOpenJob?: ((jobId: string) => void) | undefined;
  stageBusy?: boolean;
  /** More links at the end of the strip (the portal login toggle). */
  extra?: ReactNode;
}) {
  const hue = stageHue(status);
  return (
    <div className="mx-role" data-hue={hue}>
      <BriefcaseIcon className="h-3.5 w-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
      <span
        className="mx-role__title text-ink"
        title={[title, company].filter(Boolean).join(' · ')}
      >
        <span className="font-semibold">{title || 'Untitled role'}</span>
        {company ? <span className="text-ink3"> · {company}</span> : null}
      </span>
      {onStage && status ? (
        // The select sits invisibly over the stage pill: phones force selects to
        // 16px, which made the pill the biggest thing in the strip.
        <span className="mx-stage relative cursor-pointer focus-within:ring-2 focus-within:ring-[var(--jh-glow,var(--accent))]">
          <span aria-hidden>{statusLabel(status as ApplicationStatus)}</span>
          <ChevronDownIcon aria-hidden className="h-3 w-3 opacity-70" />
          <select
            aria-label="Pipeline stage"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={status}
            disabled={stageBusy}
            onChange={(event) => onStage(event.target.value as ApplicationStatus)}
          >
            {APPLICATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ))}
          </select>
        </span>
      ) : status ? (
        <span className="mx-stage">{statusLabel(status as ApplicationStatus)}</span>
      ) : null}
      <Link
        to={`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(applicationId)}`}
        className="mx-text-btn"
      >
        <ExternalLinkIcon aria-hidden />
        Open role
      </Link>
      {jobId && onOpenJob ? (
        <button tabIndex={0} type="button" className="mx-text-btn" onClick={() => onOpenJob(jobId)}>
          <BriefcaseIcon aria-hidden />
          View job
        </button>
      ) : null}
      {extra}
    </div>
  );
}

export function LinkSuggestion({
  title,
  company,
  busy,
  onLink,
  onDismiss,
}: {
  title: string;
  company: string;
  busy: boolean;
  onLink: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="mx-role" data-hue="sky">
      <BriefcaseIcon className="h-3.5 w-3.5 shrink-0 text-[var(--jh)]" aria-hidden />
      <span className="mx-role__title text-ink2">
        Looks like <span className="font-semibold text-ink">{company}</span>
        {title ? ` · ${title}` : ''}
      </span>
      <button
        tabIndex={busy ? -1 : 0}
        type="button"
        className="mx-text-btn"
        disabled={busy}
        onClick={onLink}
      >
        Link to this role
      </button>
      <button
        tabIndex={0}
        type="button"
        className="mx-icon-btn"
        aria-label="Not this role"
        onClick={onDismiss}
      >
        <XIcon aria-hidden />
      </button>
    </div>
  );
}
