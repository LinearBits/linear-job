import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  Building2Icon,
  MessageSquarePlusIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SparklesIcon,
  UserPlusIcon,
  UsersIcon,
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
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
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
} from '@jobs/shell/jobs/data/jobsApi';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { APPLICATION_STATUSES, isActiveStatus } from '@jobs/shell/hub/applications/pipelineMeta';
import { applicationCompany } from '../applications/applicationText';
import { ContactSheet } from './NetworkContactSheet';
import { FIELD } from './networkCrmOptions';
import { OutreachDialog } from './NetworkOutreachDialog';
import { NetworkPager } from './NetworkPager';
import { CompaniesRail, ContactRow, type AppliedCompany } from './NetworkCrmParts';
import { useNetworkContacts } from './useNetworkContacts';

export type { AppliedCompany } from './NetworkCrmParts';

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

/** `pageSize`: contacts per page (smaller in tests). */
export function NetworkCrmPage({ pageSize }: { pageSize?: number | undefined } = {}) {
  const runtime = useAppRuntime();
  const signedIn = useSignedIn();
  const { loading: authLoading } = useAuth();
  const { push } = useToast();

  const [filterMode, setFilterMode] = useState<NetworkFilter>('all');
  const [search, setSearch] = useState('');
  /** The company "Add contact" starts with; null while the sheet is closed. */
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<NetworkContactOverview | null>(null);
  const [outreachTarget, setOutreachTarget] = useState<NetworkContactOverview | null>(null);

  const network = useNetworkContacts(
    signedIn,
    filterMode,
    search,
    () => push('Your network did not load. Try again in a moment.', 'bad'),
    pageSize,
  );
  const { contacts, summary, reload } = network;

  // Every application, not the first page, so no company you applied to is missed.
  const applicationsQuery = useQuery(
    {
      queryKey: ['jobs', 'all-applications-strict'],
      queryFn: async () => {
        const result = await listAllApplicationsStrict();
        if (!result.ok) throw new Error('applications-load-failed');
        return result.applications;
      },
      enabled: signedIn,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const applications: Application[] | null = applicationsQuery.data ?? null;
  const applicationsFailed = signedIn && applicationsQuery.isError && !applicationsQuery.isFetching;

  const companies = useMemo(
    () => (applications && summary ? appliedCompanies(applications, summary.companies) : null),
    [applications, summary],
  );

  if (authLoading) return <JobsPageFallback label="Loading network…" />;
  if (!signedIn) {
    return (
      <ProductAuthGate
        variant="pipeline"
        icon={<UsersIcon className="h-6 w-6" strokeWidth={1.5} />}
        eyebrow="Referral & Network CRM"
        title="Turn every warm connection into an interview"
        lede="Sign in to track referrers, alumni, and recruiters across companies you are targeting — with automatic matching against open applications."
        features={[
          {
            icon: <Building2Icon className="h-4 w-4" />,
            label: 'Auto-matched to open applications',
          },
          { icon: <SendIcon className="h-4 w-4" />, label: '1-click referral outreach templates' },
          {
            icon: <MessageSquarePlusIcon className="h-4 w-4" />,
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
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="quiet" onClick={() => openJobsTool('network-warm-paths')}>
              <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
              Warm paths
            </Button>
            <Button size="sm" variant="primary" onClick={() => setAdding('')}>
              <PlusIcon className="h-3.5 w-3.5" aria-hidden />
              Add contact
            </Button>
          </div>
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
              <SearchIcon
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
                  <UserPlusIcon className="size-3" aria-hidden />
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
          onRetry={applicationsFailed ? () => void applicationsQuery.refetch() : undefined}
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
          key={editing.id}
          contact={editing}
          pagination={(() => {
            if (!contacts || contacts.length < 2) return undefined;
            const idx = contacts.findIndex((c) => c.id === editing.id);
            if (idx < 0) return undefined;
            return {
              currentIndex: idx,
              total: contacts.length,
              onPrev: () => {
                const prev = contacts[idx - 1];
                if (prev) setEditing(prev);
              },
              onNext: () => {
                const next = contacts[idx + 1];
                if (next) setEditing(next);
              },
            };
          })()}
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
