import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BadgeCheck,
  BriefcaseBusiness,
  Building2,
  EyeOff,
  ImagePlus,
  LayoutDashboard,
  Loader2,
  MailWarning,
  Plug,
  RefreshCw,
  Settings2,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  AdminTabs,
  type AdminTabOption,
  btnCls,
  primaryBtnCls,
  ModuleHeader,
  useGuardedAction,
  useToast,
} from './host';
import { startJobsPoll, startLogoEnrichment } from './jobsAdminApi';
import type { JobsTab } from './jobsHealth';
import { JobsEmployersPanel } from './JobsEmployersPanel';
import { JobsExtensionPanel } from './JobsExtensionPanel';
import { JobsModerationPanel } from './JobsModerationPanel';
import { JobsOutboxPanel } from './JobsOutboxPanel';
import { JobsOverviewPanel } from './JobsOverviewPanel';
import { JobsSettingsPanel } from './JobsSettingsPanel';
import { JobsSourcesPanel } from './JobsSourcesPanel';
import { JobsAiApplyPacingPanel } from './JobsAiApplyPacingPanel';
import { JobsAiProvidersPanel } from './JobsAiProvidersPanel';
import { useJobsHealth } from './useJobsHealth';

const TAB_IDS: readonly JobsTab[] = [
  'overview',
  'sources',
  'moderation',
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
const PANEL_PARAMS = [
  'q',
  'reason',
  'kind',
  'status',
  'profile',
  'page',
  'view',
  'origin',
  'polling',
];

const TAB_INFO: Record<JobsTab, Omit<AdminTabOption<JobsTab>, 'id' | 'badge'>> = {
  overview: {
    label: 'Overview',
    icon: LayoutDashboard,
    info: {
      summary:
        'Catalog health, members, employers, credits and mail queues, with what needs an operator listed first.',
      points: ['Poll every board now or run a logo pass from the header.'],
    },
  },
  sources: {
    label: 'Sources',
    icon: Building2,
    info: {
      summary: 'The company boards Jobs polls and the ingest sources behind them.',
      points: [
        'Add, re-point, pause, poll or delete a board.',
        'Switch a feed off or change its limits.',
      ],
    },
  },
  moderation: {
    label: 'Moderation',
    icon: EyeOff,
    info: {
      summary:
        'Postings kept off the board because they are not tech roles, plus every hand decision.',
      points: ['Restore a posting under one of the 13 role categories, or hide it for good.'],
    },
  },
  outbox: {
    label: 'Mail',
    icon: MailWarning,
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
    icon: BadgeCheck,
    info: {
      summary: 'Employers waiting for a manual check of their company domain.',
      points: ['Approve or reject each request.'],
    },
  },
  extension: {
    label: 'Extension',
    icon: Plug,
    info: {
      summary: 'Job Companion browser-extension keys across every member.',
      points: ['Filter by member, revoke a key.'],
    },
  },
  settings: {
    label: 'Settings',
    icon: Settings2,
    info: {
      summary:
        'Defaults every member’s board starts from, the roles Jobs Home features, and where the extension installs from.',
      points: [
        'Saved to the site configuration with a version check.',
        'Boards and feeds stay on Sources; this page links there.',
      ],
    },
  },
  ai: {
    label: 'AI Providers',
    icon: Sparkles,
    info: {
      summary: 'The AI providers members may connect with their own keys, and their use.',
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
  const { toast } = useToast();
  const guardAction = useGuardedAction();
  const tab = parseJobsTab(searchParams.get('tab'));
  const [reload, setReload] = useState(0);
  const [running, setRunning] = useState<'poll' | 'logos' | null>(null);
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

  const start = useCallback(
    async (job: 'poll' | 'logos') => {
      setRunning(job);
      const res = job === 'poll' ? await startJobsPoll() : await startLogoEnrichment();
      setRunning(null);
      if (res.ok) {
        toast(
          job === 'poll'
            ? 'Polling every board and feed in the background. New roles land over the next few minutes.'
            : 'Looking for missing company logos in the background. Real logos are never replaced.',
          'good',
        );
        refreshHealth();
        return;
      }
      toast(
        res.status === 409
          ? job === 'poll'
            ? 'A poll is already running.'
            : 'A logo pass is already running.'
          : res.error,
        res.status === 409 ? 'info' : 'bad',
      );
    },
    [refreshHealth, toast],
  );

  const kpis = health.kpis;
  const outboxBadge = kpis
    ? kpis.outbox.notificationDead + kpis.outbox.forwardStuck + kpis.outbox.emailApplyNeedsReview
    : 0;
  const badges: Partial<Record<JobsTab, number>> = {
    moderation: kpis?.catalog.hiddenNotIT ?? 0,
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
        icon={BriefcaseBusiness}
        title="Jobs"
        subtitle="Job board, mail and members"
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
            <button type="button" className={btnCls} onClick={refresh}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
            {tab === 'overview' || tab === 'sources' ? (
              <>
                <button
                  type="button"
                  className={btnCls}
                  disabled={running !== null}
                  onClick={() => void start('logos')}
                  title="Look for missing company logos"
                >
                  {running === 'logos' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Enrich logos
                </button>
                <button
                  type="button"
                  className={primaryBtnCls}
                  disabled={running !== null}
                  onClick={() => void start('poll')}
                  title="Poll the next batch of stalest boards and every due feed now"
                >
                  {running === 'poll' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Poll now
                </button>
              </>
            ) : null}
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
          <JobsOverviewPanel
            health={health}
            reload={reload}
            onPoll={() => void start('poll')}
            polling={running === 'poll'}
          />
        ) : tab === 'sources' ? (
          <JobsSourcesPanel reload={reload} onChanged={refreshHealth} />
        ) : tab === 'moderation' ? (
          <JobsModerationPanel
            reload={reload}
            pendingCount={kpis?.catalog.hiddenNotIT ?? null}
            onChanged={refreshHealth}
          />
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
