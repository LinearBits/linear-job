import { useEffect, useState } from 'react';
import { Meter, Skeleton } from '@linearbits/sdk/ui';
import { useSiteConfig } from '@/platform/config/siteConfigContext';
import { normalizeJobsSiteConfig } from '@/lib/siteConfig';
import {
  resolveJobSearchSort,
  resolveJobSearchView,
  useJobSearchPrefs,
} from '@/shell/jobsSettingsSeam';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import {
  getApplyInboxHealth,
  getApplyPreferences,
  type ApplyInboxHealth,
  type ApplyPreferences,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  countedSetupSteps,
  getSetupStatus,
  setupDoneCount,
  type SetupStatus,
} from '@jobs/shell/onboarding/onboardingApi';
import { useCompanionStepMode } from '@jobs/shell/onboarding/companionStepMode';
import { useJobsStudioStore } from '@jobs/shell/studio/studioStore';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { useJobsSettingsEnvironment } from './settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from './settingsPaths';
import { StatTile, StatTileSkeleton } from './SettingsPrimitives';
import {
  getTelegram,
  listConnectedApps,
  type ConnectedApp,
  type TelegramStatus,
} from './settingsApi';
import { useAIProviderStatus } from './useAIProviderStatus';

const P = JOBS_SETTINGS_SUBPATHS;
const S = jobsSettingsPath;

const SORT_SHORT: Readonly<Record<string, string>> = {
  fresh: 'Freshest',
  relevance: 'Relevant',
  posted: 'Newest',
  salary: 'Highest pay',
  match: 'Best match',
  ghost: 'Low ghost risk',
  company: 'Company A–Z',
};

const WORK_MODE_SHORT: Readonly<Record<string, string>> = {
  '': 'Any mode',
  remote: 'Remote',
  hybrid: 'Hybrid',
  on_site: 'On-site',
};

interface HubLiveSnapshot {
  readonly setup: SetupStatus | null;
  readonly setupLoading: boolean;
  readonly applyPrefs: ApplyPreferences | null;
  readonly inbox: ApplyInboxHealth | null;
  readonly inboxLoading: boolean;
  readonly policy: { autoClose: boolean; noResponseDays: number } | null;
  readonly apps: ConnectedApp[] | null;
  readonly telegram: TelegramStatus | null;
}

/**
 * Fetches lightweight live summaries for the Settings Hub cards and KPIs.
 * Every call fails softly so one slow or unavailable service never blocks the Hub.
 */
export function useHubLiveSnapshot(): HubLiveSnapshot {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const [setup, setSetup] = useState<SetupStatus | null>(null);
  const [setupLoading, setSetupLoading] = useState(signedIn);
  const [applyPrefs, setApplyPrefs] = useState<ApplyPreferences | null>(null);
  const [inbox, setInbox] = useState<ApplyInboxHealth | null>(null);
  const [inboxLoading, setInboxLoading] = useState(signedIn && flags.inbox);
  const [policy, setPolicy] = useState<{ autoClose: boolean; noResponseDays: number } | null>(null);
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [telegram, setTelegram] = useState<TelegramStatus | null>(null);

  useEffect(() => {
    if (!signedIn) {
      setSetup(null);
      setSetupLoading(false);
      setApplyPrefs(null);
      setInbox(null);
      setInboxLoading(false);
      setPolicy(null);
      setApps(null);
      setTelegram(null);
      return;
    }
    let alive = true;
    setSetupLoading(true);
    void getSetupStatus()
      .then((res) => {
        if (alive) setSetup(res);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setSetupLoading(false);
      });

    void getApplyPreferences()
      .then((res) => {
        if (alive) setApplyPrefs(res);
      })
      .catch(() => {});

    void platformFetchResult<{ autoClose: boolean; noResponseDays: number }>(
      '/api/jobs/pipeline/policy',
    )
      .then((res) => {
        if (alive && res.ok && res.data) setPolicy(res.data);
      })
      .catch(() => {});

    if (flags.inbox) {
      setInboxLoading(true);
      void getApplyInboxHealth()
        .then((res) => {
          if (alive) setInbox(res);
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setInboxLoading(false);
        });
    } else {
      setInboxLoading(false);
    }

    if (flags.connectors) {
      void listConnectedApps()
        .then((res) => {
          if (alive) setApps(res.apps);
        })
        .catch(() => {});
      void getTelegram()
        .then((res) => {
          if (alive) setTelegram(res);
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
    };
  }, [signedIn, flags.inbox, flags.connectors]);

  return {
    setup,
    setupLoading,
    applyPrefs,
    inbox,
    inboxLoading,
    policy,
    apps,
    telegram,
  };
}

/** Four-tile overview strip at the top of `/jobs/settings`. */
export function HubKpis({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const companionMode = useCompanionStepMode();
  const site = normalizeJobsSiteConfig(useSiteConfig().config.jobs);
  const boardPrefs = useJobSearchPrefs();
  const [weeklyGoal] = useWeeklyGoal();
  const { status: aiStatus, loading: aiLoading } = useAIProviderStatus(signedIn);
  const { state: companion } = useCompanionBridge();

  const view = resolveJobSearchView(boardPrefs, site.defaultView);
  const sort = resolveJobSearchSort(boardPrefs, site.defaultSort);
  const totalSteps = countedSetupSteps(companionMode).length;
  const doneSteps = snapshot.setup ? setupDoneCount(snapshot.setup, companionMode) : 0;
  const setupPct = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;

  const connectedKeys = aiStatus?.ai?.providers?.filter((p) => p.configured).length ?? 0;
  const activeProvider = aiStatus?.ai?.activeProvider;

  return (
    <div
      data-settings-kpis="true"
      aria-label="Settings summary"
      className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4"
    >
      {signedIn ? (
        snapshot.setupLoading ? (
          <StatTileSkeleton />
        ) : (
          <StatTile
            label="Guided setup"
            value={snapshot.setup ? `${setupPct}%` : '—'}
            hint={snapshot.setup ? `${doneSteps} of ${totalSteps} steps done` : 'Open guided setup'}
            tone={snapshot.setup && setupPct === 100 ? 'good' : 'neutral'}
            to={S(P.gettingStarted)}
          />
        )
      ) : (
        <StatTile
          label="Account mode"
          value="Guest"
          hint="Local settings active on this device"
          to={S(P.preferences)}
        />
      )}

      <StatTile
        label="Search & board"
        value={signedIn ? `${weeklyGoal} / week` : view === 'grid' ? 'Cards' : 'List'}
        hint={
          signedIn
            ? `${view === 'grid' ? 'Cards' : 'List'} · ${SORT_SHORT[sort] ?? sort}`
            : `Sorted by ${SORT_SHORT[sort] ?? sort}`
        }
        to={S(P.search)}
      />

      {signedIn && aiLoading ? (
        <StatTileSkeleton />
      ) : (
        <StatTile
          label="AI & connections"
          value={
            !signedIn
              ? 'Sign in'
              : connectedKeys > 0
                ? `${connectedKeys} ${connectedKeys === 1 ? 'provider' : 'providers'}`
                : 'Not connected'
          }
          hint={
            !signedIn
              ? 'Connect keys and assistants'
              : [
                  activeProvider ? `Active: ${activeProvider}` : 'Add your LLM key',
                  flags.companion
                    ? companion.connected
                      ? 'Companion linked'
                      : 'Companion off'
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
          }
          tone={signedIn && (connectedKeys > 0 || companion.connected) ? 'good' : 'neutral'}
          to={S(P.connections)}
        />
      )}

      {signedIn && snapshot.inboxLoading ? (
        <StatTileSkeleton />
      ) : (
        <StatTile
          label={flags.inbox ? 'Apply inbox' : 'Pipeline rules'}
          value={
            !signedIn
              ? 'Sign in'
              : flags.inbox
                ? snapshot.inbox?.address
                  ? snapshot.inbox.active === false
                    ? 'Needs attention'
                    : 'Ready'
                  : 'Not allocated'
                : snapshot.policy
                  ? snapshot.policy.autoClose
                    ? `${snapshot.policy.noResponseDays}d auto-close`
                    : 'Manual close'
                  : 'Open rules'
          }
          hint={
            !signedIn
              ? 'Recruiter inbox & pipeline rules'
              : snapshot.inbox?.address
                ? snapshot.inbox.address
                : snapshot.policy
                  ? snapshot.policy.autoClose
                    ? `Auto-close after ${snapshot.policy.noResponseDays} days`
                    : 'Auto-close off'
                  : 'Configure inbox & pipeline'
          }
          tone={
            !signedIn
              ? 'neutral'
              : snapshot.inbox?.active === false
                ? 'warn'
                : snapshot.inbox?.address
                  ? 'good'
                  : 'neutral'
          }
          to={S(P.pipeline)}
        />
      )}
    </div>
  );
}

export function SetupCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn } = useJobsSettingsEnvironment();
  const companionMode = useCompanionStepMode();
  if (!signedIn) return <span className="text-ink3">Sign in to track setup steps</span>;
  if (snapshot.setupLoading) return <Skeleton className="h-3.5 w-32" />;
  if (!snapshot.setup) return <span className="text-ink3">Open to see progress</span>;
  const total = countedSetupSteps(companionMode).length;
  const done = setupDoneCount(snapshot.setup, companionMode);
  return (
    <span className="flex items-center gap-2">
      <span className="shrink-0 tabular-nums">{`${done} of ${total} steps done`}</span>
      <Meter
        value={done}
        max={Math.max(total, 1)}
        tone="accent"
        height={4}
        label="Guided setup progress"
      />
    </span>
  );
}

export function SearchCardSummary() {
  const { signedIn } = useJobsSettingsEnvironment();
  const site = normalizeJobsSiteConfig(useSiteConfig().config.jobs);
  const board = useJobSearchPrefs();
  const [weeklyGoal] = useWeeklyGoal();
  const view = resolveJobSearchView(board, site.defaultView);
  const sort = resolveJobSearchSort(board, site.defaultSort);
  const parts = [
    signedIn ? `${weeklyGoal}/week` : null,
    view === 'grid' ? 'Cards' : 'List',
    SORT_SHORT[sort] ?? sort,
    board.defaultWorkMode ? WORK_MODE_SHORT[board.defaultWorkMode] : null,
  ].filter(Boolean);
  return <span className="block truncate">{parts.join(' · ')}</span>;
}

export function MatchingCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn } = useJobsSettingsEnvironment();
  if (!signedIn) return <span className="text-ink3">Sign in to configure targeting</span>;
  const p = snapshot.applyPrefs;
  if (!p) return <span className="text-ink3">Roles, locations, pay &amp; cap</span>;
  const titles = p.titles.length
    ? `${p.titles.length} ${p.titles.length === 1 ? 'title' : 'titles'}`
    : 'Any title';
  return (
    <span className="block truncate">
      {`${titles} · ${p.matchFloor}% floor · ${p.dailyCap}/day`}
    </span>
  );
}

export function PipelineCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  if (!signedIn) return <span className="text-ink3">Sign in to manage pipeline &amp; inbox</span>;
  const parts: string[] = [];
  if (snapshot.policy) {
    parts.push(
      snapshot.policy.autoClose ? `Auto-close ${snapshot.policy.noResponseDays}d` : 'Manual close',
    );
  }
  if (flags.inbox && snapshot.inbox?.address) {
    parts.push(snapshot.inbox.active === false ? 'Inbox needs attention' : 'Inbox ready');
  }
  return (
    <span className="block truncate">
      {parts.length ? parts.join(' · ') : 'Lifecycle rules, address & forwarding'}
    </span>
  );
}

export function AIApplyCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn } = useJobsSettingsEnvironment();
  if (!signedIn) return <span className="text-ink3">Sign in to manage AI Apply</span>;
  if (!snapshot.setup)
    return <span className="text-ink3">Automation, identity &amp; skip rules</span>;
  if (snapshot.setup.aiApplyEntitled === false) {
    return <span className="text-ink3">Pro feature · view plans</span>;
  }
  const modeLabel =
    snapshot.setup.aiApplyMode === 'auto'
      ? 'Auto'
      : snapshot.setup.aiApplyMode === 'hybrid'
        ? 'Hybrid'
        : 'Manual review';
  return (
    <span className="block truncate">
      {`${snapshot.setup.matching ? 'Matching on' : 'Paused'} · ${modeLabel}`}
    </span>
  );
}

export function NotificationsCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  if (!signedIn) return <span className="text-ink3">Sign in to configure alerts</span>;
  const tg =
    flags.connectors && snapshot.telegram?.configured
      ? snapshot.telegram.link.linked
        ? 'Telegram linked'
        : 'Telegram available'
      : null;
  return (
    <span className="block truncate">
      {['Email & in-app cadence', tg].filter(Boolean).join(' · ')}
    </span>
  );
}

export function ConnectionsCardSummary({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const { status: aiStatus } = useAIProviderStatus(signedIn);
  const { state: companion } = useCompanionBridge();
  if (!signedIn) return <span className="text-ink3">Sign in to connect keys &amp; apps</span>;
  const keys = aiStatus?.ai?.providers?.filter((p) => p.configured).length ?? 0;
  const parts = [
    keys > 0 ? `${keys} AI ${keys === 1 ? 'key' : 'keys'}` : 'No LLM connected',
    flags.companion ? (companion.connected ? 'Companion linked' : 'Companion off') : null,
    flags.connectors && snapshot.apps
      ? `${snapshot.apps.length} ${snapshot.apps.length === 1 ? 'assistant' : 'assistants'}`
      : null,
  ].filter(Boolean);
  return <span className="block truncate">{parts.join(' · ')}</span>;
}

export function DisplayCardSummary() {
  const { prefs } = useJobsUiPrefs();
  const { prefs: studio } = useJobsStudioStore();
  return (
    <span className="block truncate">
      {`${prefs.density === 'comfortable' ? 'Comfortable' : 'Compact'} · ${prefs.pipelineView === 'board' ? 'Board' : 'Table'} · Dock ${studio.rightOpen ? 'open' : 'hidden'}`}
    </span>
  );
}

export function DataCardSummary() {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  if (!signedIn) return <span className="block truncate">Local browser data controls</span>;
  return (
    <span className="block truncate">
      {flags.billing ? 'Exports, device data & billing' : 'Exports & device data'}
    </span>
  );
}
