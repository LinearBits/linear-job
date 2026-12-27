import { useCallback, useState } from 'react';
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
  const health = useJobsHealth(reload);
  const refreshHealth = health.refresh;
  const refresh = useCallback(() => setReload((n) => n + 1), []);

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
      className="admin-workbench-shell flex h-full min-h-0 flex-col bg-bg"
      data-admin-workbench="jobs"
    >
      <ModuleHeader
        icon={BriefcaseBusinessIcon}
        title="Jobs"
        subtitle="Career OS, AI Apply, mail and employers"
        accent="#60a5fa"
        tabs={
          <AdminTabs
            id="jobs-view"
            label="Jobs views"
            tabs={tabs}
            value={tab}
            onValueChange={setTab}
          />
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
          // Refresh remounts the tab: these panels load once on mount.
          <div key={reload} className="space-y-6">
            <JobsAiProvidersPanel />
            <JobsAiApplyPacingPanel />
          </div>
        ) : (
          <JobsSettingsPanel health={health} onOpenTab={openTab} />
        )}
      </div>
    </div>
  );
}
