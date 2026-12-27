import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Meter, Skeleton } from '@linearbits/sdk/ui';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { useAdoptAccountGoal, useWeeklyGoal } from '@jobs/shell/dashboard/useWeeklyGoal';
import {
  getApplyInboxHealth,
  getApplyPreferences,
  type ApplyInboxHealth,
  type ApplyPreferences,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  companionConnectionIssue,
  companionReady,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import {
  useCompanionBridge,
  type CompanionBridgeState,
} from '@jobs/shell/hub/shared/useCompanionBridge';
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
  const { queryClient } = useAppRuntime();
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const setupQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'setup'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: () => getSetupStatus(),
    },
    queryClient,
  );
  const applyPrefsQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'applyPrefs'],
      enabled: signedIn,
      staleTime: 0,
      gcTime: 0,
      queryFn: () => getApplyPreferences(),
    },
    queryClient,
  );
  const policyQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'policy'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: async () => {
        const res = await platformFetchResult<{ autoClose: boolean; noResponseDays: number }>(
          '/api/jobs/pipeline/policy',
        );
        return res.ok && res.data ? res.data : null;
      },
    },
    queryClient,
  );
  const inboxQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'inbox'],
      enabled: signedIn && flags.inbox,
      staleTime: 0,
      queryFn: () => getApplyInboxHealth(),
    },
    queryClient,
  );
  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'apps'],
      enabled: signedIn && flags.connectors,
      staleTime: 0,
      queryFn: async () => (await listConnectedApps()).apps,
    },
    queryClient,
  );
  const telegramQuery = useQuery(
    {
      queryKey: ['jobs', 'settingsHub', 'telegram'],
      enabled: signedIn && flags.connectors,
      staleTime: 0,
      queryFn: () => getTelegram(),
    },
    queryClient,
  );
  const applyPrefs = signedIn ? (applyPrefsQuery.data ?? null) : null;
  useAdoptAccountGoal(applyPrefs?.weeklyGoal);

  return {
    setup: signedIn ? (setupQuery.data ?? null) : null,
    setupLoading: signedIn && setupQuery.isFetching,
    applyPrefs,
    inbox: signedIn && flags.inbox ? (inboxQuery.data ?? null) : null,
    inboxLoading: signedIn && flags.inbox && inboxQuery.isFetching,
    policy: signedIn ? (policyQuery.data ?? null) : null,
    apps: signedIn && flags.connectors ? (appsQuery.data ?? null) : null,
    telegram: signedIn && flags.connectors ? (telegramQuery.data ?? null) : null,
  };
}

function companionSummary(state: CompanionBridgeState): string {
  if (companionReady(state)) return 'Companion linked';
  const issue = companionConnectionIssue(state);
  if (!issue) return 'Companion off';
  return issue.kind === 'pending' ? 'Companion needs your OK' : 'Companion needs reconnecting';
}

/** Four-tile overview strip at the top of `/jobs/settings`. */
export function HubKpis({ snapshot }: { readonly snapshot: HubLiveSnapshot }) {
  const { signedIn, flags } = useJobsSettingsEnvironment();
  const companionMode = useCompanionStepMode();
  const [weeklyGoal] = useWeeklyGoal();
  const { status: aiStatus, loading: aiLoading } = useAIProviderStatus(signedIn);
  const { state: companion } = useCompanionBridge();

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
        value={`${weeklyGoal} / week`}
        hint="Application target"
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
                  flags.companion ? companionSummary(companion) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
          }
          tone={signedIn && (connectedKeys > 0 || companionReady(companion)) ? 'good' : 'neutral'}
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
  const [weeklyGoal] = useWeeklyGoal();
  return <span className="block truncate">{`${weeklyGoal} applications / week`}</span>;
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
  return (
    <span className="block truncate">
      {`${snapshot.setup.aiApply ? 'On' : 'Paused'} · You pick the jobs`}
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
    flags.companion ? companionSummary(companion) : null,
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
