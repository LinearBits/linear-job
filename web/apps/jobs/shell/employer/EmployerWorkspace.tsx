import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BriefcaseIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  ChevronDownIcon,
  InboxIcon,
  LayoutDashboardIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import {
  listEmployerOrganizations,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { EmployerCandidates } from './EmployerCandidates';
import { EmployerActivityCenter } from './EmployerActivityCenter';
import { EmployerCommandMenu } from './EmployerCommandMenu';
import { EmployerDashboard } from './EmployerDashboard';
import { EmployerInbox } from './EmployerInbox';
import { EmployerJobs, NEW_ROLE } from './EmployerJobs';
import { EmployerSettings } from './EmployerSettings';
import { OrganizationOnboarding } from './OrganizationOnboarding';
import { PendingInvitations } from './PendingInvitations';
import { ErrorState, LoadingState, StatusPill, compactError } from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import { useEmployerActivity } from './useEmployerActivity';
import { confirmDiscard } from '@jobs/hooks/confirmDiscard';
import { leaveUnsaved, useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { TOUR_ANCHORS, tourAnchor } from '@/shell/jobsHostSeam';

const NAVIGATION: Array<{
  route: EmployerWorkspaceRoute;
  label: string;
  icon: typeof LayoutDashboardIcon;
}> = [
  { route: 'dashboard', label: 'Overview', icon: LayoutDashboardIcon },
  { route: 'jobs', label: 'Roles', icon: BriefcaseBusinessIcon },
  { route: 'candidates', label: 'Candidates', icon: UsersIcon },
  { route: 'inbox', label: 'Inbox', icon: InboxIcon },
  { route: 'settings', label: 'Settings', icon: SettingsIcon },
];

export type { EmployerWorkspaceRoute };

export interface EmployerWorkspaceProps {
  route?: EmployerWorkspaceRoute;
  organizationId?: string | null;
  initialInboxThreadId?: string | null;
  /** A candidate to open on the Candidates page (`?applicant=<submissionId>`). */
  initialApplicantId?: string | null;
  onRouteChange?: (route: EmployerWorkspaceRoute) => void;
  onOrganizationChange?: (organizationId: string) => void;
  onInboxThreadOpened?: (threadId: string) => void;
  onApplicantOpened?: (applicantId: string) => void;
  onWorkspaceChange?: (workspace: 'candidate' | 'employer') => void;
  className?: string;
}

export function EmployerWorkspace({
  route,
  organizationId,
  initialInboxThreadId,
  initialApplicantId,
  onRouteChange,
  onOrganizationChange,
  onInboxThreadOpened,
  onApplicantOpened,
  onWorkspaceChange,
  className,
}: EmployerWorkspaceProps) {
  const [internalRoute, setInternalRoute] = useState<EmployerWorkspaceRoute>('dashboard');
  const [organizations, setOrganizations] = useState<EmployerOrganization[]>([]);
  const [selectedId, setSelectedId] = useState(organizationId ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [commandOpen, setCommandOpen] = useState(false);
  const [jobsDirty, setJobsDirty] = useState(false);
  // One-shot hand-offs between views: open a role's editor, filter candidates
  // to a role, or open a candidate's conversation.
  const [roleToOpen, setRoleToOpen] = useState('');
  const [candidatesJobId, setCandidatesJobId] = useState('');
  const [inboxThreadId, setInboxThreadId] = useState('');
  const [settingsDirty, setSettingsDirty] = useState(false);
  // The palette, header links and Back ask before unmounting these edits.
  useReportUnsavedEdits(jobsDirty || settingsDirty);
  const mainRef = useRef<HTMLDivElement>(null);
  const initialDocumentTitleRef = useRef(typeof document === 'undefined' ? '' : document.title);
  const workspaceReadyRef = useRef(false);

  const activeRoute = route ?? internalRoute;

  // Read at load time: switching organizations is handled below, without
  // reloading the whole workspace behind a skeleton.
  const organizationIdRef = useRef(organizationId);
  organizationIdRef.current = organizationId;
  // The organization id the list was last read for, and whether that read is out.
  const [recheck, setRecheck] = useState({ id: '', pending: false });
  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const next = await listEmployerOrganizations();
      // A fresh list already answers for the requested organization.
      setRecheck({ id: organizationIdRef.current ?? '', pending: false });
      setOrganizations(next);
      setSelectedId((current) => {
        const requested = organizationIdRef.current ?? current;
        if (requested && next.some((organization) => organization.id === requested)) {
          return requested;
        }
        return next[0]?.id ?? '';
      });
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);

  useEffect(() => {
    if (!organizationId || !organizations.length) return;
    if (organizations.some((item) => item.id === organizationId)) {
      setSelectedId(organizationId);
      return;
    }
    // Missing from the list: it may be an organization joined since the list
    // was read (a link opened before the membership event's refresh). Read the
    // list once more, then select it or fall back to the first organization.
    if (recheck.id !== organizationId) {
      setRecheck({ id: organizationId, pending: true });
      const settle = () =>
        setRecheck((current) =>
          current.id === organizationId ? { ...current, pending: false } : current,
        );
      void listEmployerOrganizations()
        .then(setOrganizations, () => undefined)
        .finally(settle);
      return;
    }
    if (recheck.pending) return;
    const fallbackId = organizations[0]?.id ?? '';
    if (!fallbackId) return;
    setSelectedId(fallbackId);
    onOrganizationChange?.(fallbackId);
  }, [onOrganizationChange, organizationId, organizations, recheck]);

  const refreshOrganizations = useCallback(async () => {
    try {
      const next = await listEmployerOrganizations();
      setOrganizations(next);
      setSelectedId((current) =>
        current && next.some((item) => item.id === current) ? current : (next[0]?.id ?? ''),
      );
    } catch {
      // Active page errors remain scoped to the page; background membership refresh is best effort.
    }
  }, []);

  const joinOrganization = useCallback(
    (joined: EmployerOrganization) => {
      setOrganizations((current) => [...current.filter((item) => item.id !== joined.id), joined]);
      setSelectedId(joined.id);
      onOrganizationChange?.(joined.id);
    },
    [onOrganizationChange],
  );

  const organization = useMemo(
    () => organizations.find((item) => item.id === selectedId) ?? null,
    [organizations, selectedId],
  );
  const activeOrganizationId = organization?.id;
  const activeOrganizationName = organization?.name;
  const activityOrganizationId =
    organization?.verificationStatus === 'verified' ? activeOrganizationId : undefined;
  const activity = useEmployerActivity(activityOrganizationId, refreshOrganizations);
  const liveVersion = activity.liveVersion;

  useEffect(() => {
    const openSwitcher = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        // The command menu only mounts in the ready workspace — don't hijack ⌘K
        // (blocking the browser default) on the loading/gate/onboarding screens.
        if (!workspaceReadyRef.current) return;
        event.preventDefault();
        setCommandOpen(true);
      }
    };
    // Capture runs before Learn's global search listener, which skips handled events.
    window.addEventListener('keydown', openSwitcher, true);
    return () => window.removeEventListener('keydown', openSwitcher, true);
  }, []);

  useEffect(() => {
    // Before a company exists (onboarding) the tab still says where you are,
    // instead of keeping the previous page's title.
    document.title = activeOrganizationName
      ? `${NAVIGATION.find((item) => item.route === activeRoute)?.label ?? 'Hiring'} · Hiring · ${activeOrganizationName}`
      : 'Hiring · Jobs · LinearBits';
  }, [activeOrganizationName, activeRoute]);

  // Keyed by id, not name: renaming the organization must not move focus or scroll.
  useEffect(() => {
    if (!activeOrganizationId) return;
    mainRef.current?.focus({ preventScroll: true });
    // The scroll container is the content pane (overflow-y-auto), not the window — reset
    // its scroll on route change so a new view doesn't start mid-page.
    mainRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeOrganizationId, activeRoute]);

  useEffect(() => {
    const initialTitle = initialDocumentTitleRef.current;
    return () => {
      document.title = initialTitle;
    };
  }, []);

  function clearStoredDraft(routeToClear: 'jobs' | 'settings') {
    if (!activeOrganizationId) return;
    try {
      sessionStorage.removeItem(
        routeToClear === 'jobs'
          ? STORAGE_KEYS.EMPLOYER_JOB_DRAFT(activeOrganizationId)
          : STORAGE_KEYS.EMPLOYER_SETTINGS_DRAFT(activeOrganizationId),
      );
    } catch {
      // Session draft persistence is best effort.
    }
  }

  /** Runs `go` now, or once the reader agrees to drop what this page has not saved. */
  function leaveFor(next: EmployerWorkspaceRoute | null, go: () => void) {
    const unsaved = {
      jobs: jobsDirty && 'Leave Roles and discard changes that have not finished saving?',
      settings: settingsDirty && 'Leave Settings and discard your unsaved changes?',
    };
    const page = activeRoute === 'jobs' || activeRoute === 'settings' ? activeRoute : null;
    const body = page && next !== page && unsaved[page];
    if (!body) {
      if (next === activeRoute) go();
      else leaveUnsaved(go);
      return;
    }
    void confirmDiscard(body).then((agreed) => {
      if (!agreed) return;
      clearStoredDraft(page);
      if (page === 'jobs') setJobsDirty(false);
      else setSettingsDirty(false);
      go();
    });
  }

  function commitNavigate(next: EmployerWorkspaceRoute) {
    if (route === undefined) setInternalRoute(next);
    onRouteChange?.(next);
  }

  function navigate(next: EmployerWorkspaceRoute) {
    leaveFor(next, () => {
      setRoleToOpen('');
      setCandidatesJobId('');
      setInboxThreadId('');
      commitNavigate(next);
    });
  }

  function openRole(jobId: string) {
    leaveFor('jobs', () => {
      setRoleToOpen(jobId);
      commitNavigate('jobs');
    });
  }

  function reviewCandidatesFor(jobId: string) {
    leaveFor('candidates', () => {
      setCandidatesJobId(jobId);
      commitNavigate('candidates');
    });
  }

  function openConversation(threadId: string) {
    leaveFor('inbox', () => {
      setInboxThreadId(threadId);
      commitNavigate('inbox');
    });
  }

  function selectOrganization(nextId: string) {
    leaveFor('dashboard', () => {
      setSelectedId(nextId);
      onOrganizationChange?.(nextId);
      commitNavigate('dashboard');
    });
  }

  function switchToCandidateWorkspace() {
    leaveFor(null, () => onWorkspaceChange?.('candidate'));
  }

  function mergeOrganization(updated: EmployerOrganization) {
    setOrganizations((current) =>
      current.map((organizationItem) =>
        organizationItem.id === updated.id ? { ...organizationItem, ...updated } : organizationItem,
      ),
    );
  }

  // The command menu is only mounted in the ready workspace (main return); this
  // gates the global ⌘K shortcut so it isn't hijacked on other screens.
  workspaceReadyRef.current =
    !loading && !error && organizations.length > 0 && Boolean(organization);

  const escape = onWorkspaceChange ? (
    <Button onClick={switchToCandidateWorkspace}>Back to job search</Button>
  ) : undefined;

  if (loading || error || !organizations.length || !organization) {
    return (
      <div className={cn('flex h-full min-h-0 flex-1 flex-col bg-studio', className)}>
        <HiringBar />
        <div className="jobs-scroll-frame min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {loading ? (
            <div className="mx-auto max-w-[96rem] px-3 pt-3 sm:px-4 lg:px-5">
              <LoadingState label="Loading Hiring" />
            </div>
          ) : error ? (
            <div className="mx-auto max-w-[96rem] px-3 pt-3 sm:px-4 lg:px-5">
              <ErrorState
                title="Hiring is unavailable"
                message={error}
                onRetry={() => void loadOrganizations()}
                action={escape}
              />
            </div>
          ) : !organizations.length ? (
            <>
              <PendingInvitations
                className="mx-auto mt-3 max-w-3xl"
                onAccepted={joinOrganization}
              />
              <OrganizationOnboarding
                onWorkspaceChange={onWorkspaceChange}
                onCreated={(created) => {
                  joinOrganization(created);
                  navigate('settings');
                }}
              />
            </>
          ) : (
            <div className="mx-auto max-w-[96rem] px-3 pt-3 sm:px-4 lg:px-5">
              <ErrorState
                title="Organization not found"
                message="The organization you picked is no longer available to you. Reload your memberships."
                onRetry={() => void loadOrganizations()}
                action={escape}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  const organizationSelect = (className: string) => (
    <label className={cn('relative min-w-0', className)}>
      <span className="sr-only">Organization</span>
      <Building2Icon
        className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <select
        className="h-8 w-full min-w-0 appearance-none truncate rounded-theme border border-border-control bg-field pl-7 pr-7 text-xs font-medium text-foreground outline-none transition-colors hover:border-border-control-hover focus:border-accent focus:ring-2 focus:ring-accent/20"
        value={organization.id}
        onChange={(event) => selectOrganization(event.target.value)}
      >
        {organizations.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
        aria-hidden
      />
    </label>
  );

  const role = organization.currentUserRole?.replace('_', ' ') ?? 'Member';

  return (
    <div className={cn('flex h-full min-h-0 flex-1 flex-col bg-studio text-foreground', className)}>
      {/* The company picker moves to its own row by this bar's width, not the window's: a rail and
          the dock can leave the five views too little room. Below lg the row is always on. */}
      <div className="relative z-20 shrink-0 lg:@container/hiring">
        <HiringBar
          nav={<HiringTabs active={activeRoute} onNavigate={navigate} />}
          tools={
            <>
              <div className="hidden items-center gap-2 @min-[66rem]/hiring:flex">
                {organizationSelect('w-44 @min-[76rem]/hiring:w-52')}
                <StatusPill status={organization.verificationStatus} />
              </div>
              <span
                aria-hidden
                className="mx-0.5 hidden h-5 w-px bg-border-default @min-[66rem]/hiring:block"
              />
              <button
                tabIndex={0}
                type="button"
                aria-label="Open Hiring quick switcher"
                onClick={() => setCommandOpen(true)}
                className="flex h-8 items-center gap-2 rounded-theme border border-border-control bg-control px-2 text-xs text-foreground-lighter outline-none transition-colors hover:border-border-control-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent @min-[76rem]/hiring:w-40"
              >
                <SearchIcon className="size-3.5 shrink-0" aria-hidden />
                <span className="hidden flex-1 text-left @min-[76rem]/hiring:inline">Jump to…</span>
                <kbd className="jobs-kbd hidden sm:inline-flex">⌘K</kbd>
              </button>
              <EmployerActivityCenter
                events={activity.events}
                unreadKeys={activity.unreadKeys}
                onRead={activity.markRead}
                onRouteChange={navigate}
              />
            </>
          }
        />
        <div className="flex items-center gap-2 border-b border-border-default bg-surface-100 px-3 py-1.5 sm:px-4 @min-[66rem]/hiring:hidden">
          {organizationSelect('flex-1 sm:max-w-72')}
          <span className="hidden truncate text-[length:var(--fs-xs)] capitalize text-ink3 sm:inline">
            {role}
          </span>
          <StatusPill status={organization.verificationStatus} />
        </div>
      </div>

      <div
        ref={mainRef}
        tabIndex={-1}
        className="jobs-scroll-frame min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
      >
        <div className="mx-auto grid w-full max-w-[96rem] grid-cols-[minmax(0,1fr)] content-start gap-3 px-3 pb-3 pt-2 sm:px-4 lg:px-5">
          {activeRoute === 'dashboard' ? (
            <PendingInvitations onAccepted={joinOrganization} />
          ) : null}
          {activeRoute === 'dashboard' ? (
            <EmployerDashboard
              key={organization.id}
              organization={organization}
              onRouteChange={navigate}
              onOpenRole={openRole}
              onReviewCandidates={reviewCandidatesFor}
              refreshVersion={liveVersion}
            />
          ) : null}
          {activeRoute === 'jobs' ? (
            <EmployerJobs
              key={organization.id}
              organization={organization}
              refreshVersion={liveVersion}
              onDirtyChange={setJobsDirty}
              onRouteChange={navigate}
              openJobId={roleToOpen}
              onReviewCandidates={reviewCandidatesFor}
            />
          ) : null}
          {activeRoute === 'candidates' ? (
            <EmployerCandidates
              key={`${organization.id}:${candidatesJobId}`}
              organization={organization}
              onRouteChange={navigate}
              refreshVersion={liveVersion}
              initialJobId={candidatesJobId}
              initialApplicantId={initialApplicantId}
              onApplicantOpened={onApplicantOpened}
              onOpenConversation={openConversation}
            />
          ) : null}
          {activeRoute === 'inbox' ? (
            <EmployerInbox
              key={organization.id}
              organization={organization}
              onRouteChange={navigate}
              refreshVersion={liveVersion}
              initialInboxThreadId={inboxThreadId || initialInboxThreadId}
              onInboxThreadOpened={onInboxThreadOpened}
            />
          ) : null}
          {activeRoute === 'settings' ? (
            <EmployerSettings
              key={organization.id}
              organization={organization}
              onOrganizationUpdated={mergeOrganization}
              refreshVersion={liveVersion}
              onDirtyChange={setSettingsDirty}
            />
          ) : null}
        </div>
      </div>
      <EmployerCommandMenu
        open={commandOpen}
        organizationName={organization.name}
        onOpenChange={setCommandOpen}
        onRouteChange={navigate}
        onPostRole={() => openRole(NEW_ROLE)}
        onWorkspaceChange={onWorkspaceChange ? switchToCandidateWorkspace : undefined}
      />
    </div>
  );
}

/** The workspace views. A row too narrow for them scrolls and fades the edge it cuts. */
function HiringTabs({
  active,
  onNavigate,
}: {
  active: EmployerWorkspaceRoute;
  onNavigate: (route: EmployerWorkspaceRoute) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  useScrollRow(navRef, { selector: '[aria-current="page"]', key: active });
  return (
    <nav
      ref={navRef}
      aria-label="Hiring"
      className="h-full overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
    >
      <ul className="flex h-full min-w-max items-stretch gap-0.5">
        {NAVIGATION.map(({ route: itemRoute, label, icon: Icon }) => {
          const current = active === itemRoute;
          return (
            <li key={itemRoute} className="flex">
              <button
                tabIndex={0}
                type="button"
                aria-current={current ? 'page' : undefined}
                onClick={() => onNavigate(itemRoute)}
                className={cn(
                  'jobs-section-tab -mb-px inline-flex items-center gap-1.5 border-b-2 px-2.5 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60',
                  current
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink3 hover:text-ink',
                )}
              >
                <Icon className="jobs-section-tab__icon size-3.5 max-sm:hidden" aria-hidden />
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The Hiring section bar: the section's icon and title, the workspace views,
 * and its tools on the right. Mirrors `JobsSectionBar`, whose tabs are route
 * links; these views are buttons so unsaved Roles and Settings edits can stop
 * the switch, and the workspace also renders outside a router.
 */
function HiringBar({ nav, tools }: { nav?: ReactNode; tools?: ReactNode }) {
  return (
    <div
      className="jobs-section-bar z-20 flex h-11 shrink-0 items-stretch gap-3 border-b border-border-default bg-surface-100 px-3 sm:px-4"
      {...tourAnchor(TOUR_ANCHORS.jobsSection)}
    >
      <div className={cn('flex min-w-0 shrink-0 items-center gap-2', nav && 'max-lg:sr-only')}>
        <BriefcaseIcon className="size-3.5 shrink-0 text-[var(--jh,var(--accent))]" aria-hidden />
        <h1 className="truncate text-[13px] font-semibold tracking-tight text-foreground">
          Hiring
        </h1>
      </div>
      {nav ? (
        <>
          <span
            aria-hidden
            className="hidden h-5 w-px shrink-0 self-center bg-border-default lg:block"
          />
          <div className="min-w-0 flex-1">{nav}</div>
        </>
      ) : (
        <div className="flex-1" />
      )}
      {tools ? <div className="flex shrink-0 items-center gap-1.5">{tools}</div> : null}
    </div>
  );
}
