import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CalendarClock,
  ExternalLink,
  Loader2,
  Mail,
  MessageSquarePlus,
  Plus,
  Search,
  Send,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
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
import {
  actOnFollowUp,
  getNetworkOverview,
  quickContactOutreach,
  type NetworkContactOverview,
} from '@jobs/shell/jobs/data/featuresApi';
import {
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
import { PipelineDialog } from '../PipelineDialog';
import { AddContactSheet } from './NetworkAddContactSheet';
import { FIELD, LEAD_STATUS_OPTIONS, RELATIONSHIP_LABELS } from './networkCrmOptions';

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
 */
export function appliedCompanies(
  applications: readonly Application[],
  contacts: readonly NetworkContactOverview[],
): AppliedCompany[] {
  const contactCount = new Map<string, number>();
  for (const contact of contacts) {
    const key = companyKey(contact.companyName);
    if (key) contactCount.set(key, (contactCount.get(key) ?? 0) + 1);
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
  onStatusChange,
}: {
  contact: NetworkContactOverview;
  onReachOut: (contact: NetworkContactOverview) => void;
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

function OutreachDialog({
  contact,
  onClose,
  onLogged,
}: {
  contact: NetworkContactOverview;
  onClose: () => void;
  onLogged: () => void;
}) {
  const { push } = useToast();
  const [channel, setChannel] = useState<'linkedin' | 'email' | 'call'>(
    contact.email ? 'email' : 'linkedin',
  );
  const [appId, setAppId] = useState(contact.matchingApplications[0]?.applicationId ?? '');
  const [summary, setSummary] = useState(contact.suggestedMessage);
  const [followDays, setFollowDays] = useState(7);
  const [polishing, setPolishing] = useState(false);
  const [busy, setBusy] = useState(false);

  const polish = async () => {
    if (!summary.trim() || polishing) return;
    setPolishing(true);
    const matched = contact.matchingApplications.find((m) => m.applicationId === appId);
    const res = await actOnFollowUp({
      action: 'polish_ai',
      body: summary,
      company: contact.companyName,
      jobTitle: matched?.title || contact.role || 'opportunity',
    });
    setPolishing(false);
    if (!res.ok || !res.data) {
      push(res.ok ? 'Could not polish message.' : res.error || 'Could not polish message.', 'bad');
      return;
    }
    const data = res.data;
    if (data.body) setSummary(data.body);
    push(
      data.polished
        ? 'Message polished with AI.'
        : 'Using ready-to-send draft (connect an AI key in Settings for AI polish).',
      data.polished ? 'good' : 'info',
    );
  };

  const submit = async () => {
    if (!summary.trim() || busy) return;
    setBusy(true);
    const res = await quickContactOutreach(contact.id, {
      ...(appId ? { applicationId: appId } : {}),
      channel,
      summary: summary.trim(),
      followUpDays: followDays,
    });
    setBusy(false);
    if (!res.ok) {
      push(res.error || 'Could not log outreach.', 'bad');
      return;
    }
    push(`Outreach logged for ${contact.fullName}.`, 'good');
    onLogged();
  };

  return (
    <PipelineDialog
      title={`Reach out to ${contact.fullName}`}
      description={`${contact.companyName} · ${RELATIONSHIP_LABELS[contact.relationship] ?? contact.relationship}`}
      icon={Send}
      onClose={onClose}
    >
      <form
        className="grid text-[length:var(--fs-xs)]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="jobs-dialog__body grid gap-2.5">
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="font-medium text-ink2">Channel</span>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as 'linkedin' | 'email' | 'call')}
                className={FIELD}
              >
                <option value="linkedin">LinkedIn message</option>
                <option value="email">Email</option>
                <option value="call">Call or coffee chat</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="font-medium text-ink2">Follow up in (days)</span>
              <input
                type="number"
                min={1}
                max={90}
                value={followDays}
                onChange={(e) =>
                  setFollowDays(Math.min(90, Math.max(1, Number(e.target.value) || 7)))
                }
                className={FIELD}
              />
            </label>
          </div>
          {contact.matchingApplications.length > 0 ? (
            <label className="grid gap-1">
              <span className="font-medium text-ink2">Application (optional)</span>
              <select value={appId} onChange={(e) => setAppId(e.target.value)} className={FIELD}>
                <option value="">None</option>
                {contact.matchingApplications.map((m) => (
                  <option key={m.applicationId} value={m.applicationId}>
                    {m.title} · {statusLabel(m.status as ApplicationStatus)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink2">Message or note</span>
              <Button
                type="button"
                size="xs"
                variant="quiet"
                disabled={polishing || !summary.trim()}
                onClick={() => void polish()}
              >
                {polishing ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                ) : (
                  <Sparkles className="h-3 w-3" aria-hidden />
                )}
                Polish with AI
              </Button>
            </div>
            <textarea
              required
              rows={5}
              aria-label="Message or note"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="rounded-theme border border-edge bg-panel p-2 text-[length:var(--fs-xs)] leading-5 text-ink"
            />
          </div>
        </div>
        <div className="jobs-dialog__foot">
          <Button type="button" size="sm" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!summary.trim()}
          >
            Log outreach
          </Button>
        </div>
      </form>
    </PipelineDialog>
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
                initialsClassName="text-[10px]"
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

export function NetworkCrmPage() {
  const signedIn = useSignedIn();
  const { loading: authLoading } = useAuth();
  const { push } = useToast();

  const [contacts, setContacts] = useState<NetworkContactOverview[] | null>(null);
  const [applications, setApplications] = useState<Application[] | null>(null);
  const [warmCount, setWarmCount] = useState(0);
  const [needsCount, setNeedsCount] = useState(0);
  const [filterMode, setFilterMode] = useState<'all' | 'warm' | 'needs_outreach'>('all');
  const [search, setSearch] = useState('');
  /** The company "Add contact" starts with; null while the sheet is closed. */
  const [adding, setAdding] = useState<string | null>(null);
  const [outreachTarget, setOutreachTarget] = useState<NetworkContactOverview | null>(null);

  const [contactsFailed, setContactsFailed] = useState(false);
  const [applicationsFailed, setApplicationsFailed] = useState(false);
  const [applicationsAttempt, setApplicationsAttempt] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(() => {
    void getNetworkOverview()
      .then((res) => {
        if (!mounted.current) return;
        setContacts(res.contacts ?? []);
        setContactsFailed(false);
        setWarmCount(res.warmReferralCount ?? 0);
        setNeedsCount(res.needsOutreachCount ?? 0);
      })
      .catch(() => {
        if (!mounted.current) return;
        // A failed first read says so; a failed refresh keeps the list shown.
        setContactsFailed(true);
        push('Your network did not load. Try again in a moment.', 'bad');
      });
  }, [push]);

  useEffect(() => {
    if (signedIn) reload();
  }, [signedIn, reload]);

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

  const filtered = useMemo(() => {
    if (!contacts) return [];
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (filterMode === 'warm' && c.matchingApplications.length === 0) return false;
      if (filterMode === 'needs_outreach' && !c.needsOutreach) return false;
      if (!q) return true;
      return `${c.fullName} ${c.companyName} ${c.role} ${c.email}`.toLowerCase().includes(q);
    });
  }, [contacts, filterMode, search]);

  const companies = useMemo(
    () => (applications && contacts ? appliedCompanies(applications, contacts) : null),
    [applications, contacts],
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
      { id: 'all', label: 'All', value: contacts?.length ?? 0, hue: 'sky' },
      { id: 'warm', label: 'Warm matches', value: warmCount, hue: 'emerald' },
      { id: 'needs_outreach', label: 'Needs outreach', value: needsCount, hue: 'amber' },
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
              {contacts ? (
                <span className="font-normal tabular-nums text-ink3">
                  {narrowed ? `${filtered.length} of ${contacts.length}` : contacts.length}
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
          {contacts === null && contactsFailed ? (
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
          ) : filtered.length === 0 ? (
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
              {filtered.map((c) => (
                <ContactRow
                  key={c.id}
                  contact={c}
                  onReachOut={setOutreachTarget}
                  onStatusChange={async (id, nextStatus) => {
                    const res = await updateContact(id, { leadStatus: nextStatus });
                    if (!res.ok) {
                      push(res.error || 'Could not update lead status.', 'bad');
                      return;
                    }
                    setContacts((prev) =>
                      prev
                        ? prev.map((row) =>
                            row.id === id ? { ...row, leadStatus: nextStatus } : row,
                          )
                        : prev,
                    );
                  }}
                />
              ))}
            </ul>
          )}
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
        <AddContactSheet
          initialCompany={adding}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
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
