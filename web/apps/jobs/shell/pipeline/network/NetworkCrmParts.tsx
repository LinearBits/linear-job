import { Link } from 'react-router-dom';
import {
  Building2Icon,
  CalendarClockIcon,
  ExternalLinkIcon,
  MailIcon,
  PencilIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { hueForName } from '@jobs/design/jobsHue';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { NetworkContactOverview } from '@jobs/shell/jobs/data/featuresApi';
import type { ApplicationStatus, ContactLeadStatus } from '@jobs/shell/jobs/data/jobsApi';
import { formatShortDate } from '@jobs/lib/format';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { LEAD_STATUS_OPTIONS, RELATIONSHIP_LABELS } from './networkCrmOptions';

export interface AppliedCompany {
  key: string;
  name: string;
  logoUrl: string | undefined;
  slug: string | undefined;
  roles: number;
  /** The most advanced open stage among its roles. */
  status: ApplicationStatus;
  contacts: number;
}

function ContactAvatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || '·';
  return (
    <span
      aria-hidden
      data-hue={hueForName(name)}
      className="grid size-8 shrink-0 place-items-center rounded-full border border-[var(--jh-line)] bg-[var(--jh-soft-2)] text-[11px] font-semibold text-[var(--jh-ink)]"
    >
      {initials}
    </span>
  );
}

const ICON_LINK =
  'grid size-7 place-items-center rounded-md text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow,var(--accent))]';

export function ContactRow({
  contact: c,
  onReachOut,
  onEdit,
  onDelete,
  onStatusChange,
}: {
  contact: NetworkContactOverview;
  onReachOut: (contact: NetworkContactOverview) => void;
  onEdit: (contact: NetworkContactOverview) => void;
  onDelete: (contact: NetworkContactOverview) => void;
  onStatusChange?: (contactId: string, status: ContactLeadStatus) => void;
}) {
  const raw = c.linkedinUrl?.trim();
  const linkedinUrl = raw
    ? safeExternalUrl(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`)
    : null;
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5 text-[length:var(--fs-xs)] max-sm:flex-wrap">
      <ContactAvatar name={c.fullName} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="truncate text-[13px] font-semibold text-ink">{c.fullName}</span>
          <span className="text-ink3">{RELATIONSHIP_LABELS[c.relationship] ?? c.relationship}</span>
          {c.needsOutreach ? (
            <span className="jobs-tag">
              <span aria-hidden className="jobs-dot jobs-dot--warn" />
              Reach out
            </span>
          ) : null}
        </div>
        <p className="truncate text-ink2">
          {c.role ? `${c.role} · ` : ''}
          <span className="font-medium text-ink">{c.companyName}</span>
        </p>
        {c.matchingApplications.length > 0 ? (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
            {c.matchingApplications.map((m) => (
              <Link
                key={m.applicationId}
                to={`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(m.applicationId)}`}
                className="jobs-tag max-w-full hover:text-ink"
                title={`Open ${m.title} in the tracker`}
              >
                <span aria-hidden className="jobs-dot jobs-dot--good" />
                <span className="truncate">
                  {m.title} · {statusLabel(m.status as ApplicationStatus)}
                </span>
              </Link>
            ))}
          </div>
        ) : null}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums text-ink3">
          <span>
            {c.touchCount > 0 && c.lastTouchAt
              ? `${c.touchCount} touch${c.touchCount === 1 ? '' : 'es'} · last ${formatShortDate(c.lastTouchAt)}`
              : 'No outreach logged yet'}
          </span>
          {c.nextFollowUpAt ? (
            <span className="inline-flex items-center gap-1 text-ink2">
              <CalendarClockIcon className="h-3 w-3 text-warn" aria-hidden />
              Follow up {formatShortDate(c.nextFollowUpAt)}
            </span>
          ) : null}
          {onStatusChange ? (
            <select
              aria-label={`Lead status for ${c.fullName}`}
              value={(c.leadStatus as ContactLeadStatus) || 'new'}
              onChange={(e) => onStatusChange(c.id, e.target.value as ContactLeadStatus)}
              className="h-7 rounded border border-edge bg-panel px-1.5 text-[12px] font-medium text-ink2"
            >
              {LEAD_STATUS_OPTIONS.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 max-sm:basis-full max-sm:justify-end">
        {c.email ? (
          <a
            href={`mailto:${c.email}`}
            className={ICON_LINK}
            title={c.email}
            aria-label={`Email ${c.fullName}`}
          >
            <MailIcon className="h-3.5 w-3.5" aria-hidden />
          </a>
        ) : null}
        {linkedinUrl ? (
          <a
            href={linkedinUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={ICON_LINK}
            title="Open LinkedIn"
            aria-label={`Open ${c.fullName} LinkedIn`}
          >
            <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
          </a>
        ) : null}
        <button
          tabIndex={0}
          type="button"
          className={ICON_LINK}
          title="Edit contact"
          aria-label={`Edit ${c.fullName}`}
          onClick={() => onEdit(c)}
        >
          <PencilIcon className="h-3.5 w-3.5" aria-hidden />
        </button>
        <button
          tabIndex={0}
          type="button"
          className={cn(ICON_LINK, 'hover:text-bad')}
          title="Delete contact"
          aria-label={`Delete ${c.fullName}`}
          onClick={() => onDelete(c)}
        >
          <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
        </button>
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Reach out to ${c.fullName}`}
          onClick={() => onReachOut(c)}
        >
          <SendIcon className="h-3 w-3" aria-hidden />
          <span className="max-sm:sr-only">Reach out</span>
        </Button>
      </div>
    </li>
  );
}

/** Companies you applied to, and whether you know anyone there. */
export function CompaniesRail({
  companies,
  onRetry,
  onAdd,
  onShow,
}: {
  companies: AppliedCompany[] | null;
  /** Set when the applications failed to load. */
  onRetry?: (() => void) | undefined;
  onAdd: (company: string) => void;
  onShow: (company: string) => void;
}) {
  const missing = (companies ?? []).filter((c) => c.contacts === 0).length;
  return (
    <section
      aria-labelledby="network-companies-title"
      className="jobs-card flex min-w-0 flex-col self-start lg:sticky lg:top-3"
    >
      <div className="flex items-center gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2">
        <Building2Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <h2
          id="network-companies-title"
          className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink"
        >
          Companies you applied to
        </h2>
        {companies && companies.length > 0 ? (
          <span
            className="text-[12px] tabular-nums text-ink3"
            title="Companies with no contact yet"
          >
            {missing} without a contact
          </span>
        ) : null}
      </div>
      {companies === null && onRetry ? (
        <JobsInlineError
          message="Your applications did not load."
          onRetry={onRetry}
          className="m-3"
        />
      ) : companies === null ? (
        <div role="status" aria-label="Loading companies" className="grid gap-1.5 p-3">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
      ) : companies.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-[length:var(--fs-xs)] text-ink3">
          <span>Companies you apply to show up here.</span>
          <Link to={JOBS_PATHS.search} className="jobs-card__link">
            Find jobs
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--jobs-hairline)] lg:max-h-[32rem] lg:overflow-y-auto">
          {companies.map((company) => (
            <li key={company.key} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
              <CompanyAvatar
                name={company.name}
                logoUrl={company.logoUrl}
                slug={company.slug}
                className="size-7 rounded-md"
                initialsClassName="text-[11px]"
              />
              <div className="min-w-0 flex-1 text-[length:var(--fs-xs)]">
                <p className="truncate font-medium text-ink" title={company.name}>
                  {company.name}
                </p>
                <p className="truncate text-ink3">
                  {company.roles} {company.roles === 1 ? 'role' : 'roles'} ·{' '}
                  {statusLabel(company.status)}
                </p>
              </div>
              {company.contacts > 0 ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onShow(company.name)}
                  className="shrink-0 rounded-md px-1.5 py-1 text-[12px] font-medium text-ink2 hover:bg-panel2 hover:text-ink"
                  aria-label={`Show ${company.contacts} ${company.contacts === 1 ? 'contact' : 'contacts'} at ${company.name}`}
                >
                  {company.contacts} {company.contacts === 1 ? 'contact' : 'contacts'}
                </button>
              ) : (
                <Button
                  size="xs"
                  variant="quiet"
                  aria-label={`Add a contact at ${company.name}`}
                  onClick={() => onAdd(company.name)}
                >
                  <PlusIcon className="size-3" aria-hidden />
                  Add
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
