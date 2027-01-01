import { lazy, Suspense, type ReactNode } from 'react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { ApplicationDetailNav } from './ApplicationDetail';
import { ApplicationDetailPanel } from './ApplicationDetailPanel';
import { PipelineRulesDialog } from './PipelineRulesMenu';
import type { PipelineApplications } from './pipelineTypes';

const QuickAddDialog = lazy(() =>
  import('./QuickAddForm').then((m) => ({ default: m.QuickAddDialog })),
);
const CsvImportDialog = lazy(() =>
  import('./CsvImportDialog').then((m) => ({ default: m.CsvImportDialog })),
);
const NewKitDialog = lazy(() =>
  import('@jobs/shell/apply/kits/NewKitDialog').then((m) => ({ default: m.NewKitDialog })),
);
const WorkSearchExportDialog = lazy(() =>
  import('@jobs/shell/hub/workSearch/WorkSearchExportDialog').then((m) => ({
    default: m.WorkSearchExportDialog,
  })),
);
const PipelineVelocityDialog = lazy(() =>
  import('./PipelineVelocityDialog').then((m) => ({ default: m.PipelineVelocityDialog })),
);
const FollowUpQueueDialog = lazy(() =>
  import('./FollowUpQueueDialog').then((m) => ({ default: m.FollowUpQueueDialog })),
);
const WeeklyCareerReportDialog = lazy(() =>
  import('@jobs/shell/dashboard/WeeklyCareerReportDialog').then((m) => ({
    default: m.WeeklyCareerReportDialog,
  })),
);

export function ApplicationsDialogs({
  signedIn,
  canWrite,
  canAutoApply,
  privateHidden,
  pipeline,
  adding,
  buildingKit,
  importing,
  exporting,
  velocityOpen,
  rulesOpen,
  followUpsOpen,
  weeklyReportOpen,
  tabImportDialog,
  conflictsDialog,
  selected,
  dockInStudio,
  selectedInterview,
  detailNav,
  otherOpenCount,
  onCloseAdding,
  onCloseBuildingKit,
  onCloseImporting,
  onCloseExporting,
  onCloseVelocity,
  onCloseRules,
  onCloseFollowUps,
  onCloseWeeklyReport,
  onOpenApplication,
  onCloseDetail,
  onMoveSelected,
  onRemoveSelected,
}: {
  signedIn: boolean;
  canWrite: boolean;
  canAutoApply: boolean;
  privateHidden: boolean;
  pipeline: PipelineApplications;
  adding: boolean;
  buildingKit: boolean;
  importing: boolean;
  exporting: boolean;
  velocityOpen: boolean;
  rulesOpen: boolean;
  followUpsOpen: boolean;
  weeklyReportOpen: boolean;
  tabImportDialog: ReactNode;
  conflictsDialog: ReactNode;
  selected: Application | null;
  dockInStudio: boolean;
  selectedInterview?: InterviewEvent | undefined;
  detailNav?: ApplicationDetailNav | undefined;
  otherOpenCount: number;
  onCloseAdding: () => void;
  onCloseBuildingKit: () => void;
  onCloseImporting: () => void;
  onCloseExporting: () => void;
  onCloseVelocity: () => void;
  onCloseRules: () => void;
  onCloseFollowUps: () => void;
  onCloseWeeklyReport: () => void;
  onOpenApplication: (id: string) => void;
  onCloseDetail: () => void;
  onMoveSelected: (app: Application, status: ApplicationStatus) => void;
  onRemoveSelected?: (id: string) => ReturnType<PipelineApplications['remove']>;
}) {
  const { push } = useToast();

  return (
    <>
      {adding ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading dialog…
            </div>
          }
        >
          <QuickAddDialog
            signedIn={signedIn}
            canAIApply={signedIn && canWrite && canAutoApply}
            onAddJob={pipeline.addJob}
            onAddUrl={pipeline.addUrl}
            onClose={onCloseAdding}
            onDone={(message, tone = 'good') => {
              onCloseAdding();
              push(message, tone);
              void pipeline.reload();
            }}
          />
        </Suspense>
      ) : null}

      {buildingKit ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading dialog…
            </div>
          }
        >
          <NewKitDialog onClose={onCloseBuildingKit} onCreated={() => pipeline.reload()} />
        </Suspense>
      ) : null}

      {tabImportDialog}

      {importing ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading import…
            </div>
          }
        >
          <CsvImportDialog
            onAddJob={pipeline.addJob}
            onAddUrl={pipeline.addUrl}
            onLookupTracked={pipeline.trackedStatuses}
            onClose={onCloseImporting}
            onDone={({ imported, skipped, failed }) => {
              onCloseImporting();
              const parts = [`Imported ${imported} ${imported === 1 ? 'role' : 'roles'}`];
              if (skipped) parts.push(`skipped ${skipped}`);
              if (failed) parts.push(`${failed} not added`);
              push(`${parts.join(', ')}.`, imported > 0 ? 'good' : 'info');
            }}
          />
        </Suspense>
      ) : null}

      {selected && !dockInStudio ? (
        <ApplicationDetailPanel
          app={selected}
          interview={selectedInterview}
          nav={detailNav}
          signedIn={signedIn}
          canWrite={canWrite}
          otherOpenCount={otherOpenCount}
          onClose={onCloseDetail}
          onMove={(status) => onMoveSelected(selected, status)}
          onReviewed={pipeline.reload}
          onOfferAccepted={pipeline.reload}
          onSaveNotes={(notes, base) => pipeline.patch(selected.id, { notes }, base)}
          onPatch={(patch, base) => pipeline.patch(selected.id, patch, base)}
          onRemove={() =>
            onRemoveSelected ? onRemoveSelected(selected.id) : pipeline.remove(selected.id)
          }
        />
      ) : null}

      {conflictsDialog}

      {exporting ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading export…
            </div>
          }
        >
          <WorkSearchExportDialog signedIn={signedIn} onClose={onCloseExporting} />
        </Suspense>
      ) : null}

      {velocityOpen ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading velocity…
            </div>
          }
        >
          <PipelineVelocityDialog open={velocityOpen} onClose={onCloseVelocity} />
        </Suspense>
      ) : null}

      {rulesOpen && signedIn && canWrite && !privateHidden ? (
        <PipelineRulesDialog onClose={onCloseRules} />
      ) : null}

      {followUpsOpen && signedIn && !privateHidden ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading follow-ups…
            </div>
          }
        >
          <FollowUpQueueDialog
            open={followUpsOpen}
            onClose={onCloseFollowUps}
            onOpenApplication={onOpenApplication}
          />
        </Suspense>
      ) : null}

      {weeklyReportOpen ? (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed bottom-4 end-4 z-[var(--z-modal,100)] rounded-full border border-edge bg-panel px-3 py-1.5 text-[12px] text-ink2 shadow-sm"
            >
              Loading report…
            </div>
          }
        >
          <WeeklyCareerReportDialog open={weeklyReportOpen} onClose={onCloseWeeklyReport} />
        </Suspense>
      ) : null}
    </>
  );
}
