import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  KeyRound,
  Loader2,
  Mail,
  Play,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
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
import type { AIApplyOverview, AIApplyRun, AIApplySettingsPatch } from './aiApplyApi';
import { AIApplyEngineMenu } from './AIApplyEngineBar';
import type { AIApplyTab } from './useAIApplyData';

interface AIApplyCommandHeaderProps {
  overview: AIApplyOverview;
  cockpitRun: AIApplyRun | null;
  activeRuns: AIApplyRun[];
  active: boolean;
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
  onChooseTab: (tab: AIApplyTab) => boolean;
  onFocusNeedsUser: () => void;
  onSetRunStatusFilter: (status: 'all' | 'queued' | 'needs_user' | 'running') => void;
  onOpenPreflight: () => void;
  onOpenSimulator: (target: {
    open: boolean;
    jobId?: string | undefined;
    applicationId?: string | undefined;
  }) => void;
  onRefresh: () => void;
  onUpdateSettings: (patch: AIApplySettingsPatch) => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onOpenAutomation: () => void;
  onAutopick: () => void;
}

/** Top command bar with live status dot, folded filter pills, tab switcher, and engine controls. */
export function AIApplyCommandHeader({
  overview,
  cockpitRun,
  activeRuns,
  active,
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
  onChooseTab,
  onFocusNeedsUser,
  onSetRunStatusFilter,
  onOpenPreflight,
  onOpenSimulator,
  onRefresh,
  onUpdateSettings,
  onToggleBrowserRunner,
  onOpenAutomation,
  onAutopick,
}: AIApplyCommandHeaderProps) {
  const needsUserCount = overview.counts.needs_user ?? 0;
  const queuedCount = overview.counts.queued ?? 0;
  const runningCount = overview.counts.running ?? 0;
  const submittedCount = overview.counts.submitted ?? 0;

  // A filter pill reads pressed only while Apply shows that filter, and a click
  // toggles exactly what it shows: from another tab it turns the filter on.
  const queueFilterOn = (status: 'queued' | 'running' | 'needs_user') =>
    tab === 'apply' && runStatusFilter === status;

  const toggleQueueFilter = (status: 'queued' | 'running' | 'needs_user') => {
    const on = queueFilterOn(status);
    if (tab !== 'apply' && !onChooseTab('apply')) return;
    if (!on && status === 'needs_user' && needsUserCount > 0) onFocusNeedsUser();
    else onChooseTab('apply');
    onSetRunStatusFilter(on ? 'all' : status);
  };

  const statItems: JobsStat[] = [
    {
      id: 'queued',
      label: 'Queued',
      value: queuedCount,
      title: 'Ready for the next pass',
      icon: Clock,
      hue: 'sky',
      onClick: () => toggleQueueFilter('queued'),
      active: queueFilterOn('queued'),
    },
    {
      id: 'running',
      label: 'Applying',
      value: runningCount,
      title: 'Running in your browser',
      icon: Play,
      hue: 'indigo',
      onClick: () => toggleQueueFilter('running'),
      active: queueFilterOn('running'),
    },
    {
      id: 'needs-attention',
      label: 'Needs you',
      value: needsUserCount,
      title: firstBlockerRun
        ? `Next blocker: ${firstBlockerRun.jobTitle}${firstBlockerRun.jobCompany ? ` at ${firstBlockerRun.jobCompany}` : ''}`
        : 'Nothing is blocked',
      icon: AlertTriangle,
      hue: needsUserCount > 0 ? 'amber' : 'teal',
      alert: needsUserCount > 0,
      onClick: () => toggleQueueFilter('needs_user'),
      active: queueFilterOn('needs_user'),
    },
    {
      id: 'submitted',
      label: 'Sent',
      value: submittedCount,
      title: 'Submitted via AI Apply · open Activity',
      icon: CheckCircle2,
      hue: 'emerald',
      onClick: () => onChooseTab('activity'),
    },
  ];
  if (emailReviewCount > 0) {
    statItems.push({
      id: 'email-reviews',
      label: emailReviewCount === 1 && !emailReviewHasMore ? 'email to check' : 'emails to check',
      value: `${emailReviewCount}${emailReviewHasMore ? '+' : ''}`,
      title: 'Application emails need your review · open Activity',
      icon: Mail,
      hue: 'orange',
      alert: true,
      onClick: () => onChooseTab('activity'),
    });
  }

  // The dot says whether the page is live; the "Needs you" pill carries the count.
  const liveLabel = liveError ? 'Updates interrupted' : active ? 'Live' : 'Idle';

  return (
    <JobsCommandRow
      title="AI Apply"
      hue="indigo"
      className="jobs-cmd--phone-actions-top"
      status={
        <span role="status">
          <JobsLiveDot label={liveLabel} tone={liveError ? 'warn' : active ? 'good' : 'idle'} />
        </span>
      }
      // Two pills at most; "Needs you" and emails to check never fold away.
      stats={<FoldedStatPills label="AI Apply status" items={statItems} max={2} />}
      views={
        <JobsSegmented
          label="AI Apply workspace"
          idPrefix="ai-apply"
          value={tab}
          onChange={onChooseTab}
          options={[
            { id: 'apply', label: 'Apply', icon: Send },
            { id: 'activity', label: 'Activity', icon: Activity },
            { id: 'setup', label: 'Setup', icon: SlidersHorizontal },
          ]}
        />
      }
      actions={
        <>
          {/* Checks and tools share one overflow pill; the row keeps one primary action. */}
          <MoreMenu label="AI Apply tools" iconOnly width={288}>
            {(close) => (
              <>
                <MenuItem
                  icon={ShieldCheck}
                  label="Pre-flight check"
                  hint="Is everything ready before AI Apply applies?"
                  close={close}
                  opensDialog
                  onClick={onOpenPreflight}
                />
                <MenuItem
                  icon={Eye}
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
                  icon={KeyRound}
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
            onSettings={onUpdateSettings}
            onToggleBrowserRunner={onToggleBrowserRunner}
            onOpenSettings={onOpenAutomation}
          />
          <button
            type="button"
            className="jobs-btn-hue"
            disabled={busy !== null}
            onClick={onAutopick}
            title="Queue your best matches now"
          >
            {busy === 'autopick' ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Sparkles className="size-3.5" aria-hidden />
            )}
            {/* The page's one primary action keeps its words; phones fold it to the icon. */}
            <span className="max-sm:sr-only">Queue best matches</span>
          </button>
        </>
      }
    />
  );
}
