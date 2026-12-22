import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CalendarClock,
  ExternalLink,
  Mail,
  MessageSquarePlus,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { cn } from '@/lib/utils/cn';
import { useAuth } from '@/platform/session/authContext';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  JobsCommandRow,
  JobsStatPills,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { hueForName } from '@jobs/design/jobsHue';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import type {
  NetworkContactOverview,
  NetworkFilter,
  NetworkOverviewPage,
} from '@jobs/shell/jobs/data/featuresApi';
import {
  deleteContact,
  listAllApplicationsStrict,
  updateContact,
  type Application,
  type ApplicationStatus,
  type ContactLeadStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import { formatShortDate } from '@jobs/lib/format';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import {
  APPLICATION_STATUSES,
  isActiveStatus,
  statusLabel,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { CompanyAvatar } from '@jobs/shell/hub/shared/hubUi';
import { applicationCompany } from '../applications/applicationText';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { ContactSheet } from './NetworkContactSheet';
import { FIELD, LEAD_STATUS_OPTIONS, RELATIONSHIP_LABELS } from './networkCrmOptions';
import { OutreachDialog } from './NetworkOutreachDialog';
import { NetworkPager } from './NetworkPager';
import { useNetworkContacts } from './useNetworkContacts';

const EMPLOYER_SUFFIX =
  /[\s,]+(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|ag)\.?$/;

/** The server's employer key, near enough to pair contacts with applications on screen. */
export function companyKey(name: string): string {
  let s = name.trim().toLowerCase();
  for (let next = s.replace(EMPLOYER_SUFFIX, '').trim(); next !== s;) {
    s = next;
    next = s.replace(EMPLOYER_SUFFIX, '').trim();
  }
  return s.replace(/[^a-z0-9]+/g, ' ').trim();
}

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

/**
 * Companies with an open application, with how many contacts you have there.
 * Companies with nobody to ask come first: they are where a referral is missing.
 * `contactCompanies` counts every contact, loaded or not, by company name.
 */
export function appliedCompanies(
  applications: readonly Application[],
  contactCompanies: NetworkOverviewPage['companies'],
): AppliedCompany[] {
  const contactCount = new Map<string, number>();
  for (const company of contactCompanies) {
    const key = companyKey(company.name);
    if (key) contactCount.set(key, (contactCount.get(key) ?? 0) + company.contacts);
  }
  const byKey = new Map<string, AppliedCompany>();
  for (const app of applications) {
    if (!isActiveStatus(app.status) || app.status === 'tentative') continue;
    const name = applicationCompany(app);
    const key = companyKey(name);
    if (!key || name === 'Unknown company') continue;
    const found = byKey.get(key);
    if (found) {
      found.roles += 1;
      if (APPLICATION_STATUSES.indexOf(app.status) > APPLICATION_STATUSES.indexOf(found.status))
        found.status = app.status;
      continue;
    }
    byKey.set(key, {
      key,
      name,
      logoUrl: app.job?.companyLogoUrl,
      slug: app.job?.companySlug,
      roles: 1,
      status: app.status,
      contacts: contactCount.get(key) ?? 0,
    });
  }
  const stageRank = (c: AppliedCompany) => APPLICATION_STATUSES.indexOf(c.status);
  return [...byKey.values()].sort(
    (a, b) =>
      Number(a.contacts > 0) - Number(b.contacts > 0) ||
      stageRank(b) - stageRank(a) ||
      a.name.localeCompare(b.name),
  );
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

function ContactRow({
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
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5 text-[length:var(--fs-xs)]">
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
              <CalendarClock className="h-3 w-3 text-warn" aria-hidden />
              Follow up {formatShortDate(c.nextFollowUpAt)}
            </span>
          ) : null}
          {onStatusChange ? (
            <select
              aria-label={`Lead status for ${c.fullName}`}
              value={(c.leadStatus as ContactLeadStatus) || 'new'}
              onChange={(e) => onStatusChange(c.id, e.target.value as ContactLeadStatus)}
              className="h-5 rounded border border-edge bg-panel px-1.5 text-[11px] font-medium text-ink2"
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
      <div className="flex shrink-0 items-center gap-0.5">
        {c.email ? (
          <a
            href={`mailto:${c.email}`}
            className={ICON_LINK}
            title={c.email}
            aria-label={`Email ${c.fullName}`}
          >
            <Mail className="h-3.5 w-3.5" aria-hidden />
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
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        ) : null}
        <button
          type="button"
          className={ICON_LINK}
          title="Edit contact"
          aria-label={`Edit ${c.fullName}`}
          onClick={() => onEdit(c)}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
        </button>
        <button
          type="button"
          className={cn(ICON_LINK, 'hover:text-bad')}
          title="Delete contact"
          aria-label={`Delete ${c.fullName}`}
          onClick={() => onDelete(c)}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Reach out to ${c.fullName}`}
          onClick={() => onReachOut(c)}
        >
          <Send className="h-3 w-3" aria-hidden />
          <span className="max-sm:sr-only">Reach out</span>
        </Button>
      </div>
    </li>
  );
}

/** Companies you applied to, and whether you know anyone there. */
function CompaniesRail({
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
        <Building2 className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <h2
          id="network-companies-title"
          className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink"
        >
          Companies you applied to
        </h2>
        {companies && companies.length > 0 ? (
          <span
            className="text-[length:var(--fs-2xs)] tabular-nums text-ink3"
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
        <ul className="max-h-[32rem] divide-y divide-[var(--jobs-hairline)] overflow-y-auto">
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
                  type="button"
                  onClick={() => onShow(company.name)}
                  className="shrink-0 rounded-md px-1.5 py-1 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:bg-panel2 hover:text-ink"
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
                  <Plus className="size-3" aria-hidden />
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

/** `pageSize`: contacts per page (smaller in tests). */
export function NetworkCrmPage({ pageSize }: { pageSize?: number | undefined } = {}) {
  const signedIn = useSignedIn();
  const { loading: authLoading } = useAuth();
  const { push } = useToast();

  const [applications, setApplications] = useState<Application[] | null>(null);
  const [filterMode, setFilterMode] = useState<NetworkFilter>('all');
  const [search, setSearch] = useState('');
  /** The company "Add contact" starts with; null while the sheet is closed. */
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<NetworkContactOverview | null>(null);
  const [outreachTarget, setOutreachTarget] = useState<NetworkContactOverview | null>(null);

  const [applicationsFailed, setApplicationsFailed] = useState(false);
  const [applicationsAttempt, setApplicationsAttempt] = useState(0);
  const network = useNetworkContacts(
    signedIn,
    filterMode,
    search,
    () => push('Your network did not load. Try again in a moment.', 'bad'),
    pageSize,
  );
  const { contacts, summary, reload } = network;

  // Every application, not the first page, so no company you applied to is missed.
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    setApplicationsFailed(false);
    void listAllApplicationsStrict().then((result) => {
      if (!alive) return;
      if (result.ok) setApplications(result.applications);
      else setApplicationsFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [signedIn, applicationsAttempt]);

  const companies = useMemo(
    () => (applications && summary ? appliedCompanies(applications, summary.companies) : null),
    [applications, summary],
  );

  if (authLoading) return <JobsPageFallback label="Loading network…" />;
  if (!signedIn) {
    return (
      <ProductAuthGate
        variant="pipeline"
        icon={<Users className="h-6 w-6" strokeWidth={1.5} />}
        eyebrow="Referral & Network CRM"
        title="Turn every warm connection into an interview"
        lede="Sign in to track referrers, alumni, and recruiters across companies you are targeting — with automatic matching against open applications."
        features={[
          { icon: <Building2 className="h-4 w-4" />, label: 'Auto-matched to open applications' },
          { icon: <Send className="h-4 w-4" />, label: '1-click referral outreach templates' },
          {
            icon: <MessageSquarePlus className="h-4 w-4" />,
            label: 'Touch & follow-up cadence logs',
          },
        ]}
      />
    );
  }

  // The counts are the filters: one row, no second set of chips repeating them.
  const stats: JobsStat[] = (
    [
      { id: 'all', label: 'All', value: summary?.contactCount ?? 0, hue: 'sky' },
      { id: 'warm', label: 'Warm matches', value: summary?.warmReferralCount ?? 0, hue: 'emerald' },
      {
        id: 'needs_outreach',
        label: 'Needs outreach',
        value: summary?.needsOutreachCount ?? 0,
        hue: 'amber',
      },
    ] as const
  ).map((item) => ({
    ...item,
    value: String(item.value),
    title: item.id === 'all' ? 'Show every contact' : `Show only ${item.label.toLowerCase()}`,
    active: filterMode === item.id,
    onClick: () => setFilterMode(filterMode === item.id ? 'all' : item.id),
  }));

  const narrowed = Boolean(search.trim()) || filterMode !== 'all';
  const clearFilters = () => {
    setSearch('');
    setFilterMode('all');
  };

  const removeContact = async (contact: NetworkContactOverview) => {
    const confirmed = await requestConfirm({
      title: `Delete ${contact.fullName}?`,
      body: `Delete ${contact.fullName} from your contacts? They are removed from every application and their follow-ups go with them. This can’t be undone.`,
      confirmLabel: 'Delete contact',
    });
    if (!confirmed) return;
    const res = await deleteContact(contact.id);
    if (!res.ok && res.status !== 404) {
      push(res.error || 'Could not delete contact.', 'bad');
      return;
    }
    push(`Deleted ${contact.fullName}.`, 'good');
    reload();
  };

  return (
    <div className="grid gap-3">
      <JobsCommandRow
        title="Network"
        hue="emerald"
        subtitle="Contacts at the companies you are applying to"
        stats={<JobsStatPills label="Filter contacts" items={stats} />}
        actions={
          <Button size="sm" variant="primary" onClick={() => setAdding('')}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Add contact
          </Button>
        }
      />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="network-contacts-title" className="jobs-card min-w-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2">
            <h2
              id="network-contacts-title"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-semibold text-ink"
            >
              Contacts
              {summary ? (
                <span className="font-normal tabular-nums text-ink3">
                  {narrowed ? `${summary.total} of ${summary.contactCount}` : summary.contactCount}
                </span>
              ) : null}
            </h2>
            <label className="relative block w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
                aria-hidden
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search contacts…"
                aria-label="Search contacts"
                className={cn(FIELD, 'pl-8')}
              />
            </label>
          </div>
          {contacts === null && network.failed ? (
            <JobsInlineError
              message="Your network did not load."
              onRetry={reload}
              className="m-3"
            />
          ) : contacts === null ? (
            <div className="grid gap-2 p-3" role="status" aria-label="Loading contacts">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : contacts.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-4 text-[length:var(--fs-xs)] text-ink3">
              <span>
                {narrowed
                  ? 'No contacts match this view.'
                  : 'No contacts yet. Add a recruiter, referrer or former colleague.'}
              </span>
              {narrowed ? (
                <Button size="xs" variant="quiet" onClick={clearFilters}>
                  Show all
                </Button>
              ) : (
                <Button size="xs" variant="quiet" onClick={() => setAdding('')}>
                  <UserPlus className="size-3" aria-hidden />
                  Add your first contact
                </Button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-[var(--jobs-hairline)]">
              {contacts.map((c) => (
                <ContactRow
                  key={c.id}
                  contact={c}
                  onReachOut={setOutreachTarget}
                  onEdit={setEditing}
                  onDelete={(target) => void removeContact(target)}
                  onStatusChange={async (id, nextStatus) => {
                    const res = await updateContact(id, { leadStatus: nextStatus });
                    if (!res.ok) {
                      push(res.error || 'Could not update lead status.', 'bad');
                      return;
                    }
                    network.updateContact(id, { leadStatus: nextStatus });
                  }}
                />
              ))}
            </ul>
          )}
          <NetworkPager network={network} />
        </section>

        <CompaniesRail
          companies={companies}
          onRetry={applicationsFailed ? () => setApplicationsAttempt((n) => n + 1) : undefined}
          onAdd={(company) => setAdding(company)}
          onShow={(company) => {
            setFilterMode('all');
            setSearch(company);
          }}
        />
      </div>

      {adding !== null ? (
        <ContactSheet
          initialCompany={adding}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            reload();
          }}
        />
      ) : null}

      {editing ? (
        <ContactSheet
          contact={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}

      {outreachTarget ? (
        <OutreachDialog
          contact={outreachTarget}
          onClose={() => setOutreachTarget(null)}
          onLogged={() => {
            setOutreachTarget(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
