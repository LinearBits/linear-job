import { Bot } from 'lucide-react';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import type { AIApplyOverview, AIApplyRun } from './aiApplyApi';
import { AIApplyPreflightModal } from './AIApplyPreflightModal';
import { AIApplyProofModal } from './AIApplyProofModal';
import { AIApplyRunInspector } from './AIApplyRunInspector';
import { AIApplySimulatorModal } from './AIApplySimulatorModal';

interface AIApplyOverlaysProps {
  overview: AIApplyOverview;
  activeRuns: AIApplyRun[];
  busy: string | null;
  now: number;
  mobileSheetRun: AIApplyRun | null;
  mobileInspectorOpen: boolean;
  isDesktop: boolean;
  preflightOpen: boolean;
  simulatorTarget: {
    open: boolean;
    jobId?: string | undefined;
    applicationId?: string | undefined;
  };
  simulatorCandidates: Array<{
    jobId?: string | undefined;
    applicationId?: string | undefined;
    title: string;
    company: string;
  }>;
  proofRunId: string | null;
  onCloseMobileInspector: () => void;
  onAction: (run: AIApplyRun, action: 'cancel' | 'retry' | 'complete', confirm?: boolean) => void;
  onFocusTab: (run: AIApplyRun) => Promise<void>;
  onOpenSetupFromSheet: () => void;
  onAccountsChanged: () => void;
  onAnswerSaved: () => void;
  onViewProof: (run: AIApplyRun) => void;
  onAllowConsents: (run: AIApplyRun) => void;
  onRunApproved?: ((run: AIApplyRun) => void) | undefined;
  onClosePreflight: () => void;
  onCloseSimulator: () => void;
  onCloseProof: () => void;
}

/** Mobile inspector drawer and Pre-flight / Simulator / Proof modals for AI Apply. */
export function AIApplyOverlays({
  overview,
  activeRuns,
  busy,
  now,
  mobileSheetRun,
  mobileInspectorOpen,
  isDesktop,
  preflightOpen,
  simulatorTarget,
  simulatorCandidates,
  proofRunId,
  onCloseMobileInspector,
  onAction,
  onFocusTab,
  onOpenSetupFromSheet,
  onAccountsChanged,
  onAnswerSaved,
  onViewProof,
  onAllowConsents,
  onRunApproved,
  onClosePreflight,
  onCloseSimulator,
  onCloseProof,
}: AIApplyOverlaysProps) {
  return (
    <>
      {mobileInspectorOpen && !isDesktop && mobileSheetRun ? (
        <SideSheet
          title={mobileSheetRun.jobTitle || 'Application run'}
          subtitle={mobileSheetRun.jobCompany || 'Run details'}
          icon={Bot}
          onClose={onCloseMobileInspector}
        >
          <AIApplyRunInspector
            run={mobileSheetRun}
            accounts={overview.accounts}
            busy={busy}
            now={now}
            onAction={onAction}
            onFocusTab={onFocusTab}
            onOpenSetup={onOpenSetupFromSheet}
            onAccountsChanged={onAccountsChanged}
            onAnswerSaved={onAnswerSaved}
            onViewProof={onViewProof}
            onAllowConsents={onAllowConsents}
            onRunApproved={onRunApproved}
            showTitle={false}
          />
        </SideSheet>
      ) : null}

      <AIApplyPreflightModal
        isOpen={preflightOpen}
        onClose={onClosePreflight}
        // Each run's application already names its job; sending both counted every job twice.
        applicationIds={activeRuns.map((r) => r.applicationId).filter(Boolean)}
      />
      {simulatorTarget.open ? (
        <AIApplySimulatorModal
          isOpen={simulatorTarget.open}
          onClose={onCloseSimulator}
          jobId={simulatorTarget.jobId}
          applicationId={simulatorTarget.applicationId}
          candidates={simulatorCandidates}
          aiAvailable={overview.aiAvailable !== false}
        />
      ) : null}
      {proofRunId ? (
        <AIApplyProofModal
          runId={proofRunId}
          isOpen={Boolean(proofRunId)}
          onClose={onCloseProof}
        />
      ) : null}
    </>
  );
}
