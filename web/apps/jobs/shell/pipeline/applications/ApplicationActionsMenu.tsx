import {
  AlarmClockIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
} from 'lucide-react';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { PIPELINE_STAGES, stageOf } from '@jobs/shell/hub/applications/pipelineMeta';
import {
  companionCanOpenJob,
  encodeCompanionResumeId,
  openJobWithCompanion,
} from '@jobs/shell/hub/shared/companionCapabilities';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { applicationCompany, applicationTitle } from './applicationText';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import { SNOOZE_OPTIONS } from './trackerSnooze';

export function ArchiveMenuItem({
  app,
  close,
  onArchive,
}: {
  app: Application;
  close: () => void;
  onArchive: (app: Application, archived: boolean) => void;
}) {
  const restore = app.historyReason === 'archived' || app.historyReason === 'old';
  if (!restore && stageOf(app.status).id === 'closed') return null;
  return (
    <MenuItem
      icon={restore ? ArchiveRestoreIcon : ArchiveIcon}
      label={restore ? 'Restore to pipeline' : 'Archive application'}
      close={close}
      onClick={() => onArchive(app, !restore)}
    />
  );
}

/**
 * A card's or row's secondary actions behind one "⋯": the original posting,
 * stepping a stage either way, and snoozing it off the board for a while.
 */
export function ApplicationActionsMenu({
  app,
  onStep,
  canStepBack = false,
  canStepForward = false,
  onSnooze,
  onArchive,
  className,
}: {
  app: Application;
  onStep?: ((app: Application, direction: -1 | 1) => void) | undefined;
  canStepBack?: boolean;
  canStepForward?: boolean;
  onSnooze?: ((app: Application, days: number) => void) | undefined;
  onArchive?: ((app: Application, archived: boolean) => void) | undefined;
  className?: string;
}) {
  const companion = useCompanionBridge();
  const sourceUrl = safeExternalUrl(app.sourceUrl);
  const steps = Boolean(onStep) && (canStepBack || canStepForward);
  // Name the column a step lands in, so the reader knows where the role goes.
  const stageIndex = PIPELINE_STAGES.findIndex((stage) => stage.id === stageOf(app.status).id);
  const previousStage = PIPELINE_STAGES[stageIndex - 1];
  const nextStage = PIPELINE_STAGES[stageIndex + 1];
  const restore = app.historyReason === 'archived' || app.historyReason === 'old';
  const canArchive = onArchive && (restore || stageOf(app.status).id !== 'closed');
  if (!sourceUrl && !steps && !onSnooze && !canArchive) return null;
  const title = applicationTitle(app);
  const company = applicationCompany(app);
  return (
    <MoreMenu
      iconOnly
      label={`More actions: ${title}${company ? `, ${company}` : ''}`}
      width={240}
      {...(className ? { className } : {})}
    >
      {(close) => (
        <>
          {sourceUrl ? (
            <MenuItem
              icon={ExternalLinkIcon}
              label="Open the posting"
              hint={new URL(sourceUrl).hostname.replace(/^www\./, '')}
              close={close}
              onClick={() => {
                if (companionCanOpenJob(companion.state, sourceUrl)) {
                  void openJobWithCompanion(companion.openJob, sourceUrl, {
                    jobId: app.jobId || undefined,
                    applicationId: app.id,
                    title,
                    company,
                    employmentType: app.employmentType || app.job?.employmentType,
                    contractType: app.contractType || app.job?.contractType,
                    resumeId: encodeCompanionResumeId(app.resumeId, app.resumeVariantId),
                    tab: 'job',
                  });
                } else {
                  window.open(sourceUrl, '_blank', 'noopener,noreferrer');
                }
              }}
            />
          ) : null}
          {steps && canStepForward && nextStage ? (
            <MenuItem
              icon={ChevronRightIcon}
              label={`Move to ${nextStage.label}`}
              hint="Next stage · Shift+→"
              close={close}
              onClick={() => onStep?.(app, 1)}
            />
          ) : null}
          {steps && canStepBack && previousStage ? (
            <MenuItem
              icon={ChevronLeftIcon}
              label={`Move back to ${previousStage.label}`}
              hint="Previous stage · Shift+←"
              close={close}
              onClick={() => onStep?.(app, -1)}
            />
          ) : null}
          {onArchive ? <ArchiveMenuItem app={app} close={close} onArchive={onArchive} /> : null}
          {onSnooze && !restore && stageOf(app.status).id !== 'closed' ? (
            <>
              <MenuLabel>Hide until later</MenuLabel>
              {SNOOZE_OPTIONS.map((option) => (
                <MenuItem
                  key={option.id}
                  icon={AlarmClockIcon}
                  label={option.label}
                  close={close}
                  onClick={() => onSnooze(app, option.days)}
                />
              ))}
            </>
          ) : null}
        </>
      )}
    </MoreMenu>
  );
}
