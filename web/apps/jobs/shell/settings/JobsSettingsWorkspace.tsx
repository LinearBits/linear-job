import { useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BellRingIcon,
  BotIcon,
  CompassIcon,
  DatabaseIcon,
  ListTreeIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TargetIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';
import { chromeText, cn, focusRing, InnerSideBarTitle, INPUT_CLS } from '@linearbits/sdk/ui';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import {
  buildJobsFeatureConfiguration,
  type ConfigurationFeature,
  type JobsSettingsFlags,
} from './featureConfiguration';
import { JobsSettingsEnvironmentContext, JobsSettingsNavigationContext } from './settingsContext';
import {
  JOBS_SETTINGS_SUBPATHS,
  jobsSettingsPath,
  resolveLegacySettingsHash,
} from './settingsPaths';

const ROOT = jobsSettingsPath('');
const ALL = jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.all);

interface Destination {
  readonly href: string;
  readonly title: string;
  readonly icon?: LucideIcon;
  readonly feature?: ConfigurationFeature;
}

interface DestinationGroup {
  readonly title: string;
  readonly destinations: readonly Destination[];
}

function activeDestination(groups: readonly DestinationGroup[], pathname: string): string {
  const current = pathname.replace(/\/+$/, '');
  const all = groups.flatMap((group) => group.destinations);
  return (
    all.find(({ href }) => href === current)?.href ??
    all.find(({ feature }) =>
      feature?.settings.some((item) => item.href.split(/[?#]/, 1)[0] === current),
    )?.href ??
    ''
  );
}

function SidebarSettingsSearch({ onSearch }: { readonly onSearch: (query: string) => void }) {
  const [query, setQuery] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(query.trim());
  };
  return (
    <form onSubmit={submit} className="relative min-w-32 flex-1">
      <input
        id="jobs-settings-search"
        name="settingsSearch"
        type="search"
        aria-label="Search all settings"
        placeholder="Search settings"
        className={cn(INPUT_CLS, 'w-full min-w-0 border-border-control bg-field pe-8')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <button
        tabIndex={0}
        type="submit"
        aria-label="Find settings"
        className={cn(
          focusRing,
          'absolute inset-y-0 end-0 grid w-8 place-items-center text-ink3 hover:text-ink',
        )}
      >
        <SearchIcon aria-hidden="true" className="size-3.5" />
      </button>
    </form>
  );
}

/**
 * `/jobs/settings/*` workspace shell, mirroring `linear-erp`'s `SettingsWorkspace`:
 * grouped left navigation rail (`Workspace`, `Settings`, `By feature`, `Personal & data`),
 * responsive mobile `<select>`, inline search box, workspace-wide unsaved-draft guard,
 * and automatic redirects for legacy `/jobs/settings#<hash>` deep links.
 */
export function JobsSettingsWorkspace() {
  const signedIn = useSignedIn();
  const { loading, impersonating } = useAuth();
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const confirmedLink = useRef<HTMLAnchorElement | null>(null);

  const companion = useFeatureFlag('jobs_extension');
  const connectors = useFeatureFlag('jobs_connectors');
  const inbox = useFeatureFlag('jobs_inbox');
  const billing = useFeatureFlag('billing');
  const aiApply = useFeatureFlag('jobs_ai_apply');
  const resumes = useFeatureFlag('jobs_resumes');
  const writingKit = useFeatureFlag('jobs_writing_kit');
  const hiring = useFeatureFlag('jobs_hiring');
  const interviews = useFeatureFlag('jobs_interviews');
  const market = useFeatureFlag('jobs_market');

  const flags = useMemo<JobsSettingsFlags>(
    () => ({
      companion,
      connectors,
      inbox,
      billing,
      aiApply,
      resumes,
      writingKit,
      hiring,
      interviews,
      market,
    }),
    [
      companion,
      connectors,
      inbox,
      billing,
      aiApply,
      resumes,
      writingKit,
      hiring,
      interviews,
      market,
    ],
  );

  const configuration = useMemo(() => buildJobsFeatureConfiguration(flags), [flags]);

  const environment = useMemo(
    () => ({
      signedIn,
      loading,
      readOnly: Boolean(impersonating),
      flags,
      configuration,
    }),
    [signedIn, loading, impersonating, flags, configuration],
  );

  const navigation = useMemo(() => {
    const guards = new Set<(leave: () => void) => void>();
    return {
      register(guard: (leave: () => void) => void) {
        guards.add(guard);
        return () => {
          guards.delete(guard);
        };
      },
      navigate(leave: () => void) {
        [...guards].reduceRight<() => void>((next, guard) => () => guard(next), leave)();
      },
      hasDraft: () => guards.size > 0,
    };
  }, []);

  // Redirect legacy `/jobs/settings#<section>` URLs into their canonical sub-page.
  const normalizedPath = pathname.replace(/\/+$/, '');
  if (normalizedPath === ROOT && hash) {
    const legacyTarget = resolveLegacySettingsHash(hash, search);
    if (legacyTarget) {
      return <Navigate to={legacyTarget} replace />;
    }
  }

  if (loading) return <JobsPageFallback label="Loading settings…" />;

  const P = JOBS_SETTINGS_SUBPATHS;
  const groups: DestinationGroup[] = [
    {
      title: 'Workspace',
      destinations: [
        { href: ROOT, title: 'General settings', icon: SettingsIcon },
        { href: ALL, title: 'All settings', icon: ListTreeIcon },
        { href: jobsSettingsPath(P.gettingStarted), title: 'Getting started', icon: CompassIcon },
        {
          href: jobsSettingsPath(P.features),
          title: 'Feature configuration',
          icon: SlidersHorizontalIcon,
        },
      ],
    },
    {
      title: 'Settings',
      destinations: [
        { href: jobsSettingsPath(P.search), title: 'Search & board', icon: SearchIcon },
        { href: jobsSettingsPath(P.matching), title: 'Match preferences', icon: TargetIcon },
        { href: jobsSettingsPath(P.pipeline), title: 'Pipeline & inbox', icon: WorkflowIcon },
        ...(flags.aiApply
          ? [{ href: jobsSettingsPath(P.aiApply), title: 'AI Apply', icon: BotIcon }]
          : []),
        { href: jobsSettingsPath(P.notifications), title: 'Notifications', icon: BellRingIcon },
        { href: jobsSettingsPath(P.connections), title: 'AI & connections', icon: PlugIcon },
      ],
    },
    {
      title: 'By feature',
      destinations: configuration.features.map((feature) => ({
        href: feature.href,
        title: feature.title,
        icon: feature.icon,
        feature,
      })),
    },
    {
      title: 'Personal & data',
      destinations: [
        { href: jobsSettingsPath(P.preferences), title: 'Display preferences', icon: SparklesIcon },
        { href: jobsSettingsPath(P.data), title: 'Privacy & data', icon: DatabaseIcon },
      ],
    },
  ];

  const active = activeDestination(groups, pathname);
  const open = (href: string) => navigation.navigate(() => void navigate(href));
  const follow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
      return;
    }
    event.preventDefault();
    open(href);
  };

  const followContentLink = (event: MouseEvent<HTMLDivElement>) => {
    if (
      !navigation.hasDraft() ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.metaKey
    ) {
      return;
    }
    const link =
      event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (
      !link ||
      link === confirmedLink.current ||
      !event.currentTarget.contains(link) ||
      (link.target && link.target !== '_self') ||
      link.hasAttribute('download') ||
      link.origin !== window.location.origin ||
      link.getAttribute('href')?.startsWith('#') ||
      (link.pathname === window.location.pathname && link.search === window.location.search)
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    navigation.navigate(() => {
      if (!link.isConnected) return;
      confirmedLink.current = link;
      try {
        link.click();
      } finally {
        confirmedLink.current = null;
      }
    });
  };

  return (
    <JobsSettingsEnvironmentContext.Provider value={environment}>
      <JobsSettingsNavigationContext.Provider value={navigation}>
        <div
          data-jobs-settings-workspace="true"
          data-hue="cyan"
          className="@container/settings flex min-h-0 min-w-0 flex-1"
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col @min-[58rem]/settings:flex-row">
            <aside className="shrink-0 border-b border-border-default bg-surface-75 @min-[58rem]/settings:w-56 @min-[58rem]/settings:overflow-y-auto @min-[58rem]/settings:border-e @min-[58rem]/settings:border-b-0">
              <div className="flex flex-wrap items-center gap-2 border-b border-border-default px-3 py-2 @min-[58rem]/settings:flex-col @min-[58rem]/settings:items-stretch @min-[58rem]/settings:gap-2.5 @min-[58rem]/settings:py-3">
                <p
                  className={cn(
                    chromeText.xs,
                    'flex w-full min-w-0 items-center gap-1.5 font-medium text-ink2',
                  )}
                >
                  <SettingsIcon aria-hidden="true" className="size-3.5 shrink-0 text-ink3" />
                  <span className="truncate">Linear Jobs settings</span>
                  {!signedIn ? (
                    <span className="ms-auto rounded-full bg-panel2 px-1.5 py-0.5 text-[12px] font-medium text-ink3">
                      Guest
                    </span>
                  ) : null}
                </p>

                <label className="min-w-52 flex-1 @min-[58rem]/settings:hidden">
                  <span className="sr-only">Settings section</span>
                  <select
                    id="jobs-settings-section"
                    name="settingsSection"
                    className={cn(INPUT_CLS, 'w-full')}
                    value={active}
                    onChange={(event) => open(event.target.value)}
                  >
                    {!active ? (
                      <option value="" disabled>
                        Settings section
                      </option>
                    ) : null}
                    {groups
                      .filter((group) => group.destinations.length > 0)
                      .map((group) => (
                        <optgroup key={group.title} label={group.title}>
                          {group.destinations.map(({ href, title }) => (
                            <option key={href} value={href}>
                              {title}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                </label>

                {active !== ROOT && active !== ALL ? (
                  <SidebarSettingsSearch
                    key={pathname}
                    onSearch={(query) =>
                      open(query ? `${ALL}?${new URLSearchParams({ q: query })}` : ALL)
                    }
                  />
                ) : null}
              </div>

              <nav
                aria-label="Settings sections"
                className="hidden space-y-3.5 px-2 py-3 @min-[58rem]/settings:block"
              >
                {groups
                  .filter((group) => group.destinations.length > 0)
                  .map((group) => (
                    <div key={group.title}>
                      <InnerSideBarTitle className="px-2 pb-1">{group.title}</InnerSideBarTitle>
                      <ul className="m-0 list-none space-y-0.5 p-0">
                        {group.destinations.map(({ icon: Icon, href, title }) => {
                          const isActive = active === href;
                          return (
                            <li key={href}>
                              <Link
                                to={href}
                                onClick={(event) => follow(event, href)}
                                aria-current={isActive ? 'page' : undefined}
                                className={cn(
                                  chromeText.sm,
                                  focusRing,
                                  'relative flex min-h-7 items-center gap-2 rounded-[var(--radius)] px-2 py-1 text-ink2 transition-colors hover:bg-panel2 hover:text-ink pointer-coarse:min-h-11',
                                  isActive &&
                                    'bg-[var(--jh-soft)] font-medium text-[var(--jh-ink)]',
                                )}
                              >
                                {isActive ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute inset-y-1 start-0 w-0.5 rounded-full bg-[var(--jh-ink,var(--accent))]"
                                  />
                                ) : null}
                                {Icon ? (
                                  <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                                ) : null}
                                <span className="truncate" title={title}>
                                  {title}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
              </nav>
            </aside>

            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col bg-studio"
              onClickCapture={followContentLink}
            >
              <Outlet />
            </div>
          </div>
        </div>
      </JobsSettingsNavigationContext.Provider>
    </JobsSettingsEnvironmentContext.Provider>
  );
}
