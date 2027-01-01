import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BadgeCheckIcon,
  BriefcaseBusinessIcon,
  LayoutDashboardIcon,
  MailWarningIcon,
  PlugIcon,
  RefreshCwIcon,
  Settings2Icon,
  SparklesIcon,
} from 'lucide-react';
import { AdminTabs, type AdminTabOption, btnCls, ModuleHeader, useGuardedAction } from './host';
import type { JobsTab } from './jobsHealth';
import { JobsEmployersPanel } from './JobsEmployersPanel';
import { JobsExtensionPanel } from './JobsExtensionPanel';
import { JobsOutboxPanel } from './JobsOutboxPanel';
import { JobsOverviewPanel } from './JobsOverviewPanel';
import { JobsSettingsPanel } from './JobsSettingsPanel';
import { JobsAiApplyPacingPanel } from './JobsAiApplyPacingPanel';
import { JobsAiProvidersPanel } from './JobsAiProvidersPanel';
import { useJobsHealth } from './useJobsHealth';

const TAB_IDS: readonly JobsTab[] = [
  'overview',
  'outbox',
  'employers',
  'extension',
  'settings',
  'ai',
];

function parseJobsTab(value: string | null): JobsTab {
  return (TAB_IDS as readonly string[]).includes(value ?? '') ? (value as JobsTab) : 'overview';
}

/** Params that belong to one panel and must not leak into the next. */
const PANEL_PARAMS = ['q', 'reason', 'kind', 'state', 'status', 'profile', 'page', 'view'];

const TAB_INFO: Record<JobsTab, Omit<AdminTabOption<JobsTab>, 'id' | 'badge'>> = {
  overview: {
    label: 'Overview',
    icon: LayoutDashboardIcon,
    info: {
      summary:
        'Members, employers, AI Apply, credits and mail queues, with what needs an operator listed first.',
      points: ['Refresh re-reads every counter on demand.'],
    },
  },
  outbox: {
    label: 'Mail',
    icon: MailWarningIcon,
    info: {
      summary:
        'Jobs email that did not reach its recipient: dead notifications, stuck forwards, email applications to resolve.',
      points: [
        'Retry a notification or forward.',
        'Resolve an email application as sent or not sent.',
      ],
    },
  },
  employers: {
    label: 'Employers',
    icon: BadgeCheckIcon,
    info: {
      summary: 'Employers waiting for a manual check of their company domain.',
      points: ['Approve or reject each request.'],
    },
  },
  extension: {
    label: 'Extension',
    icon: PlugIcon,
    info: {
      summary: 'Job Companion browser-extension keys across every member.',
      points: ['Filter by member, revoke a key.'],
    },
  },
  settings: {
    label: 'Settings',
    icon: Settings2Icon,
    info: {
      summary: 'Defaults for Career OS surfaces, featured roles, and extension store links.',
      points: ['Saved to the site configuration with a version check.'],
    },
  },
  ai: {
    label: 'AI Providers',
    icon: SparklesIcon,
    info: {
      summary: 'The AI providers members may connect with their own keys, and AI Apply pacing.',
      points: [
        'Switch a provider off to stop members connecting or using it.',
        'Platform AI keys stay staff-only; members without a key have no AI tools.',
        'AI Apply pacing sets how fast the companion applies.',
      ],
    },
  },
};

export function JobsPlatformConsole() {
  const [searchParams, setSearchParams] = useSearchParams();
  const guardAction = useGuardedAction();
  const tab = parseJobsTab(searchParams.get('tab'));
  const [reload, setReload] = useState(0);
  const tabsHostRef = useRef<HTMLDivElement>(null);
  const [tabEdges, setTabEdges] = useState<{ start: boolean; end: boolean; rtl: boolean }>({
    start: false,
    end: false,
    rtl: false,
  });
  const health = useJobsHealth(reload);
  const refreshHealth = health.refresh;
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    const host = tabsHostRef.current;
    const tablist = host?.querySelector<HTMLElement>('[role="tablist"]');
    if (!tablist) return;

    let rtl = getComputedStyle(tablist).direction === 'rtl';
    let rafId = 0;
    const updateEdges = () => {
      const maxScroll = Math.max(0, tablist.scrollWidth - tablist.clientWidth);
      if (maxScroll <= 1) {
        setTabEdges((prev) =>
          prev.start || prev.end || prev.rtl !== rtl ? { start: false, end: false, rtl } : prev,
        );
        return;
      }
      // scrollLeft is negative in some RTL implementations, positive in LTR.
      const offset = Math.abs(tablist.scrollLeft);
      const start = offset > 2;
      const end = offset < maxScroll - 2;
      setTabEdges((prev) =>
        prev.start === start && prev.end === end && prev.rtl === rtl ? prev : { start, end, rtl },
      );
    };
    const scheduleUpdate = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateEdges();
      });
    };
    const onResize = () => {
      rtl = getComputedStyle(tablist).direction === 'rtl';
      scheduleUpdate();
    };

    updateEdges();
    tablist.addEventListener('scroll', scheduleUpdate, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    ro?.observe(tablist);
    if (!ro) window.addEventListener('resize', onResize);
    return () => {
      tablist.removeEventListener('scroll', scheduleUpdate);
      ro?.disconnect();
      if (!ro) window.removeEventListener('resize', onResize);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    const tablist = tabsHostRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    const active = tablist?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!active || typeof active.scrollIntoView !== 'function') return;
    active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  const fadeDir = tabEdges.rtl ? 'to left' : 'to right';
  const tabFadeMask =
    tabEdges.start && tabEdges.end
      ? `linear-gradient(${fadeDir}, transparent 0, #000 24px, #000 calc(100% - 28px), transparent 100%)`
      : tabEdges.end
        ? `linear-gradient(${fadeDir}, #000 0, #000 calc(100% - 28px), transparent 100%)`
        : tabEdges.start
          ? `linear-gradient(${fadeDir}, transparent 0, #000 24px, #000 100%)`
          : undefined;

  const openTab = useCallback(
    (next: JobsTab, extra: Record<string, string> = {}) => {
      guardAction(() => {
        setSearchParams(
          (current) => {
            const params = new URLSearchParams(current);
            for (const key of PANEL_PARAMS) params.delete(key);
            if (next === 'overview') params.delete('tab');
            else params.set('tab', next);
            for (const [key, value] of Object.entries(extra)) params.set(key, value);
            return params;
          },
          { replace: true },
        );
      });
    },
    [guardAction, setSearchParams],
  );
  const setTab = useCallback((next: JobsTab) => openTab(next), [openTab]);

  const kpis = health.kpis;
  const outboxBadge = kpis
    ? kpis.outbox.notificationDead + kpis.outbox.forwardStuck + kpis.outbox.emailApplyNeedsReview
    : 0;
  const badges: Partial<Record<JobsTab, number>> = {
    outbox: outboxBadge,
    employers: kpis?.employers.manualPending ?? 0,
  };
  const tabs: AdminTabOption<JobsTab>[] = TAB_IDS.map((id) => {
    const count = badges[id] ?? 0;
    return { id, ...TAB_INFO[id], ...(count > 0 ? { badge: count.toLocaleString() } : {}) };
  });

  return (
    <div
      className="admin-workbench-shell flex h-full min-h-0 flex-col bg-bg [&_button[aria-label^='About']]:max-sm:min-h-11 [&_button[aria-label^='About']]:max-sm:min-w-11"
      data-admin-workbench="jobs"
    >
      <ModuleHeader
        icon={BriefcaseBusinessIcon}
        title="Jobs"
        subtitle="Career OS, AI Apply, mail and employers"
        accent="var(--accent)"
        tabs={
          <div
            ref={tabsHostRef}
            className="min-w-0 max-w-full [&_button]:max-sm:min-h-11 [&_button[aria-label^='About']]:max-sm:min-w-11 [&_[role=tablist]]:scroll-px-6"
            style={
              tabFadeMask
                ? ({
                    ['--jobs-tabs-mask' as string]: tabFadeMask,
                  } as React.CSSProperties)
                : undefined
            }
          >
            <AdminTabs
              id="jobs-view"
              label="Jobs views"
              tabs={tabs}
              value={tab}
              onValueChange={setTab}
              {...(tabFadeMask
                ? {
                    className:
                      '[&_[role=tablist]]:[mask-image:var(--jobs-tabs-mask)] [&_[role=tablist]]:[-webkit-mask-image:var(--jobs-tabs-mask)]',
                  }
                : {})}
            />
          </div>
        }
        actions={
          <div role="group" aria-label="Jobs console actions" className="flex flex-wrap gap-2">
            <button tabIndex={0} type="button" className={btnCls} onClick={refresh}>
              <RefreshCwIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        }
      />
      <div
        role="tabpanel"
        id={`jobs-view-panel-${tab}`}
        aria-labelledby={`jobs-view-tab-${tab}`}
        className="flex min-h-0 flex-1 flex-col"
      >
        {tab === 'overview' ? (
          <JobsOverviewPanel health={health} reload={reload} />
        ) : tab === 'outbox' ? (
          <JobsOutboxPanel
            reload={reload}
            outbox={kpis?.outbox ?? null}
            onChanged={refreshHealth}
          />
        ) : tab === 'employers' ? (
          <JobsEmployersPanel reload={reload} onChanged={refreshHealth} />
        ) : tab === 'extension' ? (
          <JobsExtensionPanel reload={reload} onChanged={refreshHealth} />
        ) : tab === 'ai' ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <div className="mx-auto max-w-[96rem] space-y-6">
              <JobsAiProvidersPanel />
              <JobsAiApplyPacingPanel />
            </div>
          </div>
        ) : (
          <JobsSettingsPanel health={health} onOpenTab={openTab} />
        )}
      </div>
    </div>
  );
}
