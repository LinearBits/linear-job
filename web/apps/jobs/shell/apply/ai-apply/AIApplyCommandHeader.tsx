import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  EyeIcon,
  KeyRoundIcon,
  MailIcon,
  PanelRightIcon,
  PlayIcon,
  RocketIcon,
  SendIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  BookmarkPlusIcon,
} from 'lucide-react';
import {
  JobsCommandRow,
  JobsLiveDot,
  JobsSegmented,
  type JobsStat,
} from '@jobs/design/components/JobsCommandRow';
import { FoldedStatPills, MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { cn } from '@/lib/utils/cn';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import type { AIApplyOverview, AIApplyRun } from './aiApplyApi';
import { AIApplyEngineMenu } from './AIApplyEngineBar';
import type { AIApplyTab } from './useAIApplyData';

interface AIApplyCommandHeaderProps {
  overview: AIApplyOverview;
  cockpitRun: AIApplyRun | null;
  activeRuns: AIApplyRun[];
  liveError: boolean;
  queueCapacity: number | 'Unlimited' | 'Unavailable';
  lastSyncAt: number | null;
  bridgeState: CompanionBridgeState;
  busy: string | null;
  tab: AIApplyTab;
  runStatusFilter: 'all' | 'queued' | 'needs_user' | 'running';
  firstBlockerRun: AIApplyRun | null;
  emailReviewCount: number;
  emailReviewHasMore: boolean;
  controlsOpen?: boolean;
  onToggleControls?: () => void;
  /** `then` runs once the tab is open; unsaved edits on the current one ask first. */
  onChooseTab: (tab: AIApplyTab, then?: () => void) => void;
  onFocusNeedsUser: () => void;
  onSetRunStatusFilter: (status: 'all' | 'queued' | 'needs_user' | 'running') => void;
  onOpenPreflight: () => void;
  onOpenSimulator: (target: {
    open: boolean;
    jobId?: string | undefined;
    applicationId?: string | undefined;
  }) => void;
  onRefresh: () => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onOpenAutomation: () => void;
  onChooseSaved: () => void;
}

/** AI Apply's header row: live state, the role search it works for, counts, the tab switch and tools. */
export function AIApplyCommandHeader({
  overview,
  cockpitRun,
  activeRuns,
  liveError,
  queueCapacity,
  lastSyncAt,
  bridgeState,
  busy,
  tab,
  runStatusFilter,
  firstBlockerRun,
  emailReviewCount,
  emailReviewHasMore,
  controlsOpen = false,
  onToggleControls,
  onChooseTab,
  onFocusNeedsUser,
  onSetRunStatusFilter,
  onOpenPreflight,
  onOpenSimulator,
  onRefresh,
  onToggleBrowserRunner,
  onOpenAutomation,
  onChooseSaved,
}: AIApplyCommandHeaderProps) {
  const phone = useMediaQuery('(max-width: 639px)');
  const needsUserCount = overview.counts.needs_user ?? 0;
  const queuedCount = overview.counts.queued ?? 0;
  const runningCount = overview.counts.running ?? 0;
  const submittedCount = overview.counts.submitted ?? 0;
  const readinessBlockers = overview.readiness?.blockersCount ?? 0;

  const queueFilterOn = (status: 'queued' | 'running' | 'needs_user') =>
    tab === 'apply' && runStatusFilter === status;

  const toggleQueueFilter = (status: 'queued' | 'running' | 'needs_user') => {
    const on = queueFilterOn(status);
    onChooseTab('apply', () => {
      if (!on && status === 'needs_user' && needsUserCount > 0) onFocusNeedsUser();
      onSetRunStatusFilter(on ? 'all' : status);
    });
  };

  const statItems: JobsStat[] = [
    {
      id: 'needs-attention',
      label: 'Needs you',
      value: needsUserCount,
      title: firstBlockerRun
        ? `Next blocker: ${firstBlockerRun.jobTitle}${firstBlockerRun.jobCompany ? ` at ${firstBlockerRun.jobCompany}` : ''}`
        : 'Nothing is blocked',
      icon: AlertTriangleIcon,
      hue: needsUserCount > 0 ? 'amber' : 'teal',
      alert: needsUserCount > 0,
      onClick: () => toggleQueueFilter('needs_user'),
      active: queueFilterOn('needs_user'),
    },
    {
      id: 'queued',
      label: 'Queued',
      value: queuedCount,
      title: 'Waiting for the runner',
      icon: ClockIcon,
      hue: 'sky',
      onClick: () => toggleQueueFilter('queued'),
      active: queueFilterOn('queued'),
    },
    {
      id: 'running',
      label: 'Applying',
      value: runningCount,
      title: 'Running in your browser',
      icon: PlayIcon,
      hue: 'indigo',
      onClick: () => toggleQueueFilter('running'),
      active: queueFilterOn('running'),
    },
    {
      id: 'submitted',
      label: 'Sent',
      value: submittedCount,
      title: 'Submitted via AI Apply · open Activity',
      icon: CheckCircle2Icon,
      hue: 'emerald',
      onClick: () => onChooseTab('activity'),
    },
  ];
  if (emailReviewCount > 0) {
    statItems.unshift({
      id: 'email-reviews',
      label: emailReviewCount === 1 && !emailReviewHasMore ? 'email to check' : 'emails to check',
      value: `${emailReviewCount}${emailReviewHasMore ? '+' : ''}`,
      title: 'Application emails need your review · open Activity',
      icon: MailIcon,
      hue: 'orange',
      alert: true,
      onClick: () => onChooseTab('activity'),
    });
  }

  // On a phone the list right below repeats these counts, and filters by them.
  const listShowsCounts = phone && tab === 'apply';
  const visibleStats = statItems.filter((item) =>
    listShowsCounts ? item.id === 'email-reviews' : item.value !== 0 || item.active,
  );

  return (
    <JobsCommandRow
      title="AI Apply"
      hue="indigo"
      className="jobs-cmd--phone-actions-top"
      status={
        <span className="inline-flex items-center gap-2" role="status">
          {liveError ? <JobsLiveDot label="Updates interrupted" tone="warn" /> : null}
          <RoleSwitcher quiet />
        </span>
      }
      stats={
        visibleStats.length > 0 ? (
          <FoldedStatPills label="AI Apply status" items={visibleStats} max={2} />
        ) : null
      }
      views={
        <JobsSegmented
          label="AI Apply workspace"
          idPrefix="ai-apply"
          value={tab}
          onChange={(next) => onChooseTab(next)}
          options={[
            { id: 'apply', label: 'Apply', icon: SendIcon },
            { id: 'activity', label: 'Activity', icon: ActivityIcon },
            { id: 'setup', label: 'Setup', icon: SlidersHorizontalIcon },
          ]}
        />
      }
      actions={
        <>
          <MoreMenu label="AI Apply tools" iconOnly width={288}>
            {(close) => (
              <>
                <MenuItem
                  icon={RocketIcon}
                  label="Smart Apply & Express"
                  hint="Auto-route channel and submit in one step"
                  close={close}
                  opensDialog
                  onClick={() => openJobsTool('smart-apply')}
                />
                <MenuItem
                  icon={SparklesIcon}
                  label="Predict screening questions"
                  hint="Pre-compile ATS questions and spot answer gaps"
                  close={close}
                  opensDialog
                  onClick={() => openJobsTool('question-predictor')}
                />
                <MenuItem
                  icon={ActivityIcon}
                  label="Optimize queue & 24 ATS adapters"
                  hint="Rank queued runs by fit, warmth, and ATS health"
                  close={close}
                  opensDialog
                  onClick={() => openJobsTool('queue-optimizer')}
                />
                <MenuItem
                  icon={ShieldCheckIcon}
                  label="Pre-flight check"
                  hint="Is everything ready before AI Apply applies?"
                  close={close}
                  opensDialog
                  onClick={onOpenPreflight}
                />
                <MenuItem
                  icon={EyeIcon}
                  label="Preview an application"
                  hint="How AI Apply would fill a job's form"
                  close={close}
                  opensDialog
                  onClick={() => {
                    const target = cockpitRun ?? activeRuns[0] ?? overview.runs[0];
                    onOpenSimulator({
                      open: true,
                      jobId: target?.jobId,
                      applicationId: target?.applicationId,
                    });
                  }}
                />
                <MenuItem
                  icon={KeyRoundIcon}
                  label="AI keys"
                  hint="Connect your own AI provider"
                  close={close}
                  to={`${JOBS_PATHS.settings}#ai-keys`}
                />
              </>
            )}
          </MoreMenu>
          <AIApplyEngineMenu
            overview={overview}
            queueCapacity={queueCapacity}
            lastSyncAt={lastSyncAt}
            bridgeState={bridgeState}
            busy={busy !== null}
            onRefresh={onRefresh}
            onToggleBrowserRunner={onToggleBrowserRunner}
            onOpenSettings={onOpenAutomation}
          />
          {tab === 'apply' && onToggleControls ? (
            <button
              tabIndex={0}
              type="button"
              aria-pressed={controlsOpen}
              aria-label={controlsOpen ? 'Hide controls rail' : 'Show controls rail'}
              title="Automation and readiness"
              onClick={onToggleControls}
              className={cn(
                'relative inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                controlsOpen
                  ? 'border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] text-ink'
                  : 'border-[var(--jobs-hairline)] bg-panel text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
              )}
            >
              <PanelRightIcon className="size-3.5" aria-hidden />
              <span className="jobs-cmd-phone-icon__label">Controls</span>
              {readinessBlockers > 0 ? (
                <span
                  aria-label={`${readinessBlockers} readiness ${readinessBlockers === 1 ? 'blocker' : 'blockers'}`}
                  className="rounded bg-bad/10 px-1.5 tabular-nums text-bad"
                >
                  {readinessBlockers}
                </span>
              ) : null}
            </button>
          ) : null}
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-hue"
            disabled={busy !== null}
            onClick={onChooseSaved}
            title="Review saved roles before queuing them"
          >
            <BookmarkPlusIcon className="size-3.5" aria-hidden />
            <span>Choose saved roles</span>
          </button>
        </>
      }
    />
  );
}
