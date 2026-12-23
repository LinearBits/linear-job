import { Suspense, lazy } from 'react';
import { Loader2Icon, SparklesIcon } from 'lucide-react';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { CoachFinding } from './coach/resumeCoach';
import type {
  Resume,
  ResumeAiRoute,
  ResumeMapping,
  ResumePresentation,
  ResumeSourceLayout,
  ResumeVectorStatus,
} from './data/resumesApi';
import { resetResumeVisualDesign } from './customize/editorModel';
import { ResumeAiStudioBar, type ResumeAiDiffResult } from './ai/ResumeAiStudioBar';
import { EncyclopediaPanel } from './encyclopedia/EncyclopediaPanel';
import { ResumeHistoryPanel } from './history/ResumeHistoryPanel';
import type { ResumeHistoryState } from './history/useResumeHistory';
import { ResumeMatchesPanel } from './matches/ResumeMatchesPanel';
import type { StudioMatches } from './matches/useResumeMatches';
import { MeaningPanel } from './meaning/MeaningPanel';
import { ResumeEditorForm } from './ResumeEditorForm';
import { withTemplate } from './source/originalTemplate';
import { SourcePanel } from './source/SourcePanel';
import { ReviewPanel } from './studio/ReviewPanel';
import { TailorPanel } from './studio/TailorPanel';
import type { StudioTailorState } from './studio/useStudioTailor';
import type { TargetJobState } from './studio/useTargetJob';
import type { ResumeEditorState } from './useResumeEditorState';
import { ResumeDesignPanel } from './workspace/ResumeStudioPanels';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
import { AI_DRAFT_BLOCK, type StudioToast } from './resumeEditorStudioUtils';

const PrepareWithLinearBitsPanel = lazy(() =>
  import('./prepare/PrepareWithLinearBits').then((module) => ({
    default: module.PrepareWithLinearBitsPanel,
  })),
);

export interface ResumeEditorDockContentProps {
  dock: ResumeEditorTab | null;
  dockTabs: readonly ResumeEditorTab[];
  resume: Resume;
  state: ResumeEditorState;
  history: ResumeHistoryState;
  matches: StudioMatches;
  target: TargetJobState;
  shownTarget: TargetJobState;
  tailor: StudioTailorState;
  readOnly: boolean;
  draftOpen: boolean;
  shownMapping: ResumeMapping;
  baseEditBlocked?: string | undefined;
  aiRoute: ResumeAiRoute | null;
  vectorStatus: ResumeVectorStatus | null;
  reviewOpen: boolean;
  onReviewOpenChange: (open: boolean) => void;
  encSkillId: string | null;
  pages: number;
  pageTarget: number;
  shrinking: boolean;
  onPageTargetChange: (count: number) => void;
  onShrinkToFit: () => void;
  onEditShown: (update: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => void;
  onUpdatePresentation: (patch: Partial<ResumePresentation>) => void;
  onRestoreOriginal: (layout: ResumeSourceLayout | null) => void;
  onDownloadOriginal: () => void;
  onOpenUpdate: () => void;
  onSourceSpotChange: (section: string | null) => void;
  onSelectSourceSection: (section: string) => void;
  onAddSkills: (names: string[]) => void;
  onJumpToField: (fieldPath: string) => void;
  onOpenDock: (tab: ResumeEditorTab) => void;
  onOpenEncyclopediaSkill: (skillId: string) => void;
  onShowConnectAi: () => void;
  onFlushBeforeAi: () => Promise<boolean>;
  onAiDiffReady: (res: ResumeAiDiffResult, actionName: string) => void;
  onAiFixFinding: (finding: CoachFinding) => Promise<void>;
  onBranchSnapshot?: ((snapshot: { title: string; mapping: ResumeMapping }) => void) | undefined;
  toast: StudioToast;
}

export function ResumeEditorDockContent({
  dock,
  dockTabs,
  resume,
  state,
  history,
  matches,
  target,
  shownTarget,
  tailor,
  readOnly,
  draftOpen,
  shownMapping,
  baseEditBlocked,
  aiRoute,
  vectorStatus,
  reviewOpen,
  onReviewOpenChange,
  encSkillId,
  pages,
  pageTarget,
  shrinking,
  onPageTargetChange,
  onShrinkToFit,
  onEditShown,
  onUpdatePresentation,
  onRestoreOriginal,
  onDownloadOriginal,
  onOpenUpdate,
  onSourceSpotChange,
  onSelectSourceSection,
  onAddSkills,
  onJumpToField,
  onOpenDock,
  onOpenEncyclopediaSkill,
  onShowConnectAi,
  onFlushBeforeAi,
  onAiDiffReady,
  onAiFixFinding,
  onBranchSnapshot,
  toast,
}: ResumeEditorDockContentProps) {
  const { title, mapping } = state;

  // Polish, Ask and Redesign live in the Improve panel, beside the quick fixes
  // and the coach — not behind a separate menu.
  const aiTools = readOnly ? null : (
    <ResumeAiStudioBar
      resumeId={resume.id}
      readOnly={readOnly}
      route={state.isGuest ? null : aiRoute}
      targetRole={target.target.role}
      jobDescription={target.target.description}
      onDiffReady={onAiDiffReady}
      onAiNotConfigured={onShowConnectAi}
      onError={(msg) => toast(msg, 'bad')}
      beforeRun={onFlushBeforeAi}
      blockedReason={
        state.isGuest
          ? 'Sign in to polish, ask about or redesign your résumé with AI.'
          : draftOpen
            ? AI_DRAFT_BLOCK
            : ''
      }
    />
  );

  switch (dock) {
    case 'edit':
      return tailor.draft ? (
        <div className="rstudio-dock-note">
          <SparklesIcon className="h-4 w-4" aria-hidden />
          <p>
            You’re previewing <strong>{tailor.draft.label}</strong>. Edit it on the page, or apply
            or close it to edit your résumé’s fields.
          </p>
        </div>
      ) : (
        <ResumeEditorForm
          state={state}
          reviewOpen={reviewOpen}
          onReviewOpenChange={onReviewOpenChange}
        />
      );
    case 'meaning':
      return (
        <MeaningPanel
          resumeId={resume.id}
          mapping={shownMapping}
          readOnly={readOnly}
          isGuest={state.isGuest}
          targetRole={target.target.role}
          aiRoute={aiRoute}
          onChangeMapping={onEditShown}
          onAddSkill={readOnly ? undefined : (skill) => onAddSkills([skill])}
          onJump={onJumpToField}
          onOpenPrepare={() => onOpenDock('prepare')}
          onAiNotConfigured={onShowConnectAi}
          onToast={(message) => toast(message, 'good')}
          beforeRun={onFlushBeforeAi}
          blockedReason={draftOpen ? AI_DRAFT_BLOCK : ''}
        />
      );
    case 'tailor':
      return (
        <TailorPanel
          resumeId={resume.id}
          mapping={shownMapping}
          readOnly={readOnly}
          isGuest={state.isGuest}
          target={shownTarget}
          tailor={tailor}
          aiRoute={aiRoute}
          onAddSkills={onAddSkills}
          onConnectAi={onShowConnectAi}
          onInspectSkill={onOpenEncyclopediaSkill}
          beforeAi={onFlushBeforeAi}
        />
      );
    case 'encyclopedia':
      return (
        <EncyclopediaPanel
          key={encSkillId ?? 'browse'}
          mapping={shownMapping}
          readOnly={readOnly}
          missingTargetKeywords={shownTarget.coverage.missing}
          onAddSkills={readOnly ? undefined : onAddSkills}
          onChangeMapping={readOnly ? undefined : onEditShown}
          onJump={onJumpToField}
          initialSkillId={encSkillId}
        />
      );
    case 'review':
      return (
        <ReviewPanel
          mapping={shownMapping}
          readOnly={readOnly}
          setMapping={onEditShown}
          onJump={onJumpToField}
          onAddSkills={readOnly ? undefined : onAddSkills}
          onAiFixFinding={
            readOnly || draftOpen ? undefined : (finding) => void onAiFixFinding(finding)
          }
          onToast={(message) => toast(message, 'good')}
          onOpenEncyclopedia={() => onOpenDock('encyclopedia')}
          ai={aiTools}
          pages={pages}
          pageTarget={pageTarget}
        />
      );
    case 'source':
      return (
        <SourcePanel
          resume={resume}
          mapping={shownMapping}
          isGuest={state.isGuest}
          readOnly={readOnly}
          vector={vectorStatus}
          onRestoreOriginal={readOnly ? undefined : onRestoreOriginal}
          onHoverSection={onSourceSpotChange}
          onSelectSection={onSelectSourceSection}
          onDownloadOriginal={state.isGuest ? undefined : onDownloadOriginal}
          onUpdateFromFile={readOnly ? undefined : onOpenUpdate}
          updateFromFileBlocked={baseEditBlocked}
        />
      );
    case 'design':
      return (
        <ResumeDesignPanel
          mapping={shownMapping}
          pages={pages}
          pageTarget={pageTarget}
          onPageTargetChange={onPageTargetChange}
          onShrinkToFit={readOnly ? undefined : onShrinkToFit}
          shrinking={shrinking}
          onTemplateChange={(templateId) => onEditShown((m) => withTemplate(m, templateId))}
          onPresentationChange={onUpdatePresentation}
          onResetDesign={readOnly ? undefined : () => onEditShown(resetResumeVisualDesign)}
          onRestoreOriginal={readOnly ? undefined : () => onRestoreOriginal(null)}
          onOpenSource={dockTabs.includes('source') ? () => onOpenDock('source') : undefined}
          staff={Boolean(aiRoute?.staff)}
        />
      );
    case 'history':
      return (
        <ResumeHistoryPanel
          history={history}
          title={title}
          mapping={mapping}
          readOnly={readOnly}
          restoreBlocked={baseEditBlocked}
          canBranch={Boolean(onBranchSnapshot)}
          onBranchToSlot={
            onBranchSnapshot
              ? (snap) =>
                  onBranchSnapshot({
                    title: `${snap.title} (${snap.label})`,
                    mapping: snap.mapping,
                  })
              : undefined
          }
        />
      );
    case 'matches':
      return (
        <ResumeMatchesPanel
          matches={matches}
          skills={mapping.skills ?? []}
          onConnectAi={onShowConnectAi}
          onSave={onFlushBeforeAi}
          resumeId={resume.id}
          title={title || resume.title}
          isAnonymous={state.isGuest || isLocalId(resume.id)}
          canWrite={!readOnly}
          onOpenTailored={() => onOpenDock('tailor')}
        />
      );
    case 'prepare':
      return (
        <Suspense
          fallback={
            <p className="resume-prepare__loading" role="status">
              <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
              Loading practice tools…
            </p>
          }
        >
          <PrepareWithLinearBitsPanel
            mapping={mapping}
            resumeId={resume.id}
            initialTarget={target.target}
            canUseAi={Boolean(aiRoute?.available) && !state.isGuest && !readOnly}
          />
        </Suspense>
      );
    default:
      return null;
  }
}
