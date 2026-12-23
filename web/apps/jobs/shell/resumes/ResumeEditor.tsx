import type { ReactNode } from 'react';
import { CopyIcon, Loader2Icon } from 'lucide-react';
import type { Resume, ResumeMapping } from './data/resumesApi';
import { setResumeSectionHidden } from './customize/editorModel';
import { ResumeEditorActionBar } from './ResumeEditorActionBar';
import {
  ResumeEditorNotices,
  ResumeEditorStatusPill,
  buildEditorMoreItems,
} from './ResumeEditorChrome';
import { ResumeEditorDialogs } from './ResumeEditorDialogs';
import { ResumeEditorDockContent } from './ResumeEditorDockContent';
import { ResumeOutline, ResumeSectionJump } from './ResumeOutline';
import { OriginalFileView, ResumeViewSwitch } from './source/OriginalFileView';
import { StudioDock } from './studio/StudioDock';
import { StudioStrength, TargetJobPill, VariantSwitcher } from './studio/StudioSignals';
import { StageLensControls, StageZoomControls, StudioStage } from './studio/StudioStage';
import { StudioStatusBar } from './studio/StudioStatusBar';
import { applyStudioDensity, readStudioDensity } from './studio/studioDensity';
import { targetLabel } from './studio/targetJob';
import { useResumeEditorSession } from './useResumeEditorSession';
import {
  outlineOfSection,
  spotlightFromSource,
  spotlightOf,
  type ResumePanelRequest,
} from './resumeEditorStudioUtils';
import { FindReplaceBar } from './workspace/FindReplaceBar';
import type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
import './studio/studio.css';
import './studio/studio-compact.css';

export type { ResumeEditorTab } from './workspace/resumeWorkspaceTypes';
export type { ResumePanelRequest } from './resumeEditorStudioUtils';

/**
 * The Résumé Studio — one page for editing and tailoring. The résumé itself
 * fills the centre and is edited in place; the outline sits on the left, the
 * tools dock on the right (Edit · Improve · Tailor · Prepare · Design ·
 * History), one command bar on top and a status bar below. Tailoring never
 * leaves the page: drafts and variants preview in the centre.
 */
export function ResumeEditor({
  resume,
  readOnly = false,
  initialTab = 'edit',
  panelRequest = null,
  switcher,
  showMatches = false,
  onBack,
  backLabel = 'Résumés',
  onSaved,
  onSaveAsCopy,
  onBranchSnapshot,
  onDirtyChange,
  persistResume,
  owned = false,
  leaving = false,
  onDockChange,
}: {
  resume: Resume;
  readOnly?: boolean;
  /** The viewer owns this résumé, so read-only means their plan, not someone else's file. */
  owned?: boolean;
  initialTab?: ResumeEditorTab;
  /** Opens a dock panel after mount (the switcher's Practice on the open résumé). */
  panelRequest?: ResumePanelRequest | null;
  /** The résumé switcher (library popover), shown beside the title. */
  switcher?: ReactNode;
  showMatches?: boolean;
  /** Only given when the résumé was opened from somewhere to return to. */
  onBack?: () => void;
  backLabel?: string;
  onSaved: (r: Resume) => void;
  onSaveAsCopy?: () => Promise<{ ok: boolean; error?: string }>;
  /** Branches a snapshot into a new résumé slot when `< 4` slots exist. */
  onBranchSnapshot?: ((snapshot: { title: string; mapping: ResumeMapping }) => void) | undefined;
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * The page is switching to another résumé and this one is on its way out (its
   * unsaved edits were discarded at the prompt): nothing may save it any more.
   */
  leaving?: boolean;
  /** The open dock panel changed (null: closed), so the page can keep it in the URL. */
  onDockChange?: ((tab: ResumeEditorTab | null, resumeId: string) => void) | undefined;
  persistResume?: (patch: {
    title: string;
    mapping: ResumeMapping;
    isPublic: boolean;
  }) => Promise<Resume | null>;
}) {
  const {
    state,
    toast,
    narrow,
    dockState,
    view,
    dialogs,
    prefs,
    services,
    matches,
    history,
    target,
    tailor,
    draftOpen,
    shownMapping,
    baseEditBlocked,
    draftExport,
    editShown,
    proposalReview,
    shownTarget,
    stageKeywords,
    outstandingNotes,
    workflows,
    stats,
    coach,
    spaceBudget,
    encAudit,
    commands,
  } = useResumeEditorSession({
    resume,
    readOnly,
    owned,
    initialTab,
    panelRequest,
    showMatches,
    onBack,
    backLabel,
    onSaved,
    onSaveAsCopy,
    onDirtyChange,
    leaving,
    onDockChange,
    persistResume,
  });

  const fileDetails = dockState.dockTabs.includes('source')
    ? () => dockState.openDock('source')
    : undefined;
  const readOnlyNote = readOnly
    ? owned
      ? 'Your plan doesn’t include résumé editing — changes can’t be saved.'
      : resume.isPublic
        ? 'You’re viewing a public résumé — changes can’t be saved here.'
        : 'You’re viewing someone else’s résumé — changes can’t be saved here.'
    : undefined;
  const match = shownTarget.keywords.length > 0 ? shownTarget.coverage.score : null;

  return (
    <div
      className="rstudio"
      data-hue="indigo"
      data-focus={view.focusMode ? '' : undefined}
      data-dock={dockState.dock ? 'open' : 'closed'}
    >
      <ResumeEditorActionBar
        state={state}
        shownMapping={shownMapping}
        onBack={onBack}
        backLabel={backLabel}
        switcher={switcher}
        readOnlyNote={readOnlyNote}
        readOnlyActions={
          readOnly && state.onSaveAsCopy ? (
            <button
              tabIndex={state.copying ? -1 : 0}
              type="button"
              onClick={() => void state.handleSaveAsCopy()}
              disabled={state.copying}
              className="jobs-btn-hue"
            >
              {state.copying ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <CopyIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              {state.copying ? 'Copying…' : 'Save as my copy'}
            </button>
          ) : null
        }
        signals={
          <>
            {view.hasFile && !tailor.draft ? (
              <ResumeViewSwitch
                view={view.showFile ? 'file' : 'edit'}
                onChange={view.setPageView}
                readOnly={readOnly}
              />
            ) : null}
            <ResumeEditorStatusPill
              resume={resume}
              state={state}
              readOnly={readOnly}
              showFile={view.showFile}
              aiRoute={services.aiRoute}
              outstandingNotes={outstandingNotes}
              fileDetails={fileDetails}
              onConnectAi={dialogs.showConnectAi}
              onReviewFields={workflows.revealReview}
              onOpenDock={dockState.openDock}
            />
            {!readOnly && (
              <StudioStrength mapping={shownMapping} onOpen={() => dockState.openDock('review')} />
            )}
            {target.isSet ? (
              <TargetJobPill
                label={targetLabel(target.target)}
                matchScore={match}
                active={dockState.dock === 'tailor' || dockState.dock === 'matches'}
                onOpen={() => dockState.openDock('tailor')}
              />
            ) : null}
            <VariantSwitcher
              variants={tailor.variants}
              draft={tailor.draft}
              onOpen={tailor.openVariant}
              onBase={tailor.closeDraft}
            />
          </>
        }
        guardExport={workflows.exportGuard.guard}
        draftExport={draftExport}
        onDownloadOriginal={view.hasFile ? workflows.downloadOriginal : undefined}
        onOpenExportStudio={() => dialogs.setExportOpen(true)}
        moreItems={buildEditorMoreItems({
          resumeId: resume.id,
          readOnly,
          isGuest: state.isGuest,
          baseEditBlocked,
          fileDetails,
          readAloudSupported: services.readAloud.supported,
          readAloudSpeaking: services.readAloud.speaking,
          onToggleReadAloud: services.toggleReadAloud,
          onOpenUpdate: () => dialogs.setUpdateOpen(true),
          onOpenShare: () =>
            void services.flushBeforeAi().then((ok) => ok && dialogs.setShareOpen(true)),
          onOpenTranslate: () =>
            void services.flushBeforeAi().then((ok) => ok && dialogs.setTranslateOpen(true)),
        })}
        focusMode={view.focusMode}
        onToggleFocusMode={() => view.setFocusMode((value) => !value)}
        onOpenPalette={() => dialogs.setPaletteOpen(true)}
        onOpenFind={() => (view.findOpen ? view.setFindOpen(false) : view.openFind())}
        findOpen={view.findOpen}
        onSnapshot={readOnly ? undefined : workflows.takeSnapshot}
        onOpenShortcuts={dialogs.openShortcuts}
      />

      <ResumeEditorNotices
        state={state}
        history={history}
        baseEditBlocked={baseEditBlocked}
        proposal={proposalReview.proposal}
        onReviewProposal={() => proposalReview.setOpen(true)}
      />

      {view.findOpen ? (
        <FindReplaceBar
          mapping={shownMapping}
          readOnly={readOnly}
          onChange={editShown}
          onJump={workflows.jumpToField}
          onClose={() => view.setFindOpen(false)}
          onReplaced={(count) =>
            toast(
              count ? `Replaced ${count} match${count === 1 ? '' : 'es'}.` : 'Nothing to replace.',
              count ? 'good' : 'info',
            )
          }
        />
      ) : null}

      <div className="rstudio-body">
        {!view.focusMode && !view.showFile ? (
          <div className="rstudio-rail">
            <ResumeOutline
              rail
              formRef={state.editorFormRef}
              spyKey={dockState.dock === 'edit' && !tailor.draft}
              mapping={shownMapping}
              current={view.selectedSection}
              onSelect={workflows.selectSection}
              onToggleHidden={
                readOnly
                  ? undefined
                  : (section, hidden) =>
                      editShown((m) => setResumeSectionHidden(m, section, hidden))
              }
              issues={coach.bySection}
              coachFixes={coach.fixes}
              onOpenCoach={() => dockState.openDock('review')}
              onNextFix={workflows.nextFix}
              onMove={readOnly ? undefined : workflows.moveSection}
              canMove={workflows.canMoveSection}
              onCopy={workflows.copySection}
              onShowAll={readOnly ? undefined : workflows.showAllSections}
              pinToggleNonce={dockState.railPinNonce}
              spaceBudget={spaceBudget}
              unbackedSkillCount={encAudit.unbackedSkills.length}
              onOpenEncyclopedia={() => dockState.openDock('encyclopedia')}
            />
          </div>
        ) : null}

        <div
          role="region"
          aria-label="Résumé canvas"
          className="rstudio-center"
          inert={narrow && Boolean(dockState.dock) && !view.focusMode}
        >
          {view.showFile ? (
            <OriginalFileView
              resume={resume}
              mapping={state.mapping}
              onAddSkill={readOnly ? undefined : (skill) => workflows.addSkills([skill])}
              onDownload={workflows.downloadOriginal}
            />
          ) : (
            <StudioStage
              mapping={state.mapping}
              title={state.title || resume.title}
              readOnly={readOnly}
              resetKey={resume.id}
              draft={tailor.draft}
              draftBusy={tailor.busy !== null}
              canSaveDraft={tailor.canSaveVariants}
              keywords={stageKeywords}
              onChange={state.setMapping}
              onDraftChange={tailor.editDraft}
              onApplyDraft={tailor.applyDraft}
              onSaveDraft={() => void tailor.saveDraft()}
              onDiscardDraft={tailor.closeDraft}
              onRegenerateFresh={() =>
                void tailor.runAi(
                  true,
                  false,
                  tailor.draft?.tokenSavings?.tailorDepth === 'full' ? 'full' : 'lean',
                )
              }
              onAddSkill={readOnly ? undefined : (skill) => workflows.addSkills([skill])}
              onOpenPanel={(panel) => dockState.openDock(panel === 'review' ? 'review' : 'design')}
              onOpenMeaning={() => dockState.openDock('meaning')}
              onOpenEncyclopediaSkill={dockState.openEncyclopediaSkill}
              onAiRewriteBullet={
                readOnly || state.isGuest
                  ? undefined
                  : (req) => void services.handleCanvasRewriteBullet(req)
              }
              onOpenFind={view.openFind}
              onSelectSection={(section) => view.setSelectedSection(outlineOfSection(section))}
              onPagesChange={view.setPages}
              shrinking={workflows.shrinking}
              spotlight={spotlightFromSource(view.sourceSpot) ?? spotlightOf(view.selectedSection)}
              spellcheck={prefs.spellcheck}
              explain={prefs.explain}
              lens={view.lens}
              onLensChange={view.setLens}
              pageBreaks={view.pageBreaks}
              guides={view.guides}
              zoom={view.zoom}
              onZoomChange={view.setZoom}
              onZoomMeasured={view.setZoomScale}
            />
          )}
        </div>

        {!view.focusMode ? (
          <StudioDock
            tabs={dockState.dockTabs}
            active={dockState.dock}
            onChange={dockState.changeDock}
            overlay={narrow}
            headerAction={
              narrow && dockState.dock === 'edit' && !tailor.draft ? (
                <ResumeSectionJump onSelect={workflows.selectSection} />
              ) : null
            }
            badges={{
              review: coach.fixes || undefined,
              tailor: match !== null ? `${match}%` : undefined,
              encyclopedia:
                encAudit.implicitSkills.length + encAudit.unbackedSkills.length || undefined,
              history: history.snapshots.length || undefined,
            }}
          >
            <ResumeEditorDockContent
              dock={dockState.dock}
              dockTabs={dockState.dockTabs}
              resume={resume}
              state={state}
              history={history}
              matches={matches}
              target={target}
              shownTarget={shownTarget}
              tailor={tailor}
              readOnly={readOnly}
              draftOpen={draftOpen}
              shownMapping={shownMapping}
              baseEditBlocked={baseEditBlocked}
              aiRoute={services.aiRoute}
              vectorStatus={services.vector.status}
              reviewOpen={dockState.reviewOpen}
              onReviewOpenChange={dockState.setReviewOpen}
              encSkillId={dockState.encSkillId}
              pages={view.pages}
              pageTarget={prefs.pageTarget}
              shrinking={workflows.shrinking}
              onPageTargetChange={prefs.setPageTarget}
              onShrinkToFit={workflows.shrinkToFit}
              onEditShown={editShown}
              onUpdatePresentation={workflows.updatePresentation}
              onRestoreOriginal={workflows.restoreOriginal}
              onDownloadOriginal={workflows.downloadOriginal}
              onOpenUpdate={() => dialogs.setUpdateOpen(true)}
              onSourceSpotChange={view.setSourceSpot}
              onSelectSourceSection={workflows.selectSourceSection}
              onAddSkills={workflows.addSkills}
              onJumpToField={workflows.jumpToField}
              onOpenDock={dockState.openDock}
              onOpenEncyclopediaSkill={dockState.openEncyclopediaSkill}
              onShowConnectAi={dialogs.showConnectAi}
              onFlushBeforeAi={services.flushBeforeAi}
              onAiDiffReady={workflows.handleAiDiffReady}
              onAiFixFinding={workflows.handleAiFixFinding}
              onBranchSnapshot={onBranchSnapshot}
              toast={toast}
            />
          </StudioDock>
        ) : null}
      </div>

      <StudioStatusBar
        stats={stats}
        pages={view.pages}
        pageTarget={prefs.pageTarget}
        onShrinkToFit={
          readOnly || tailor.draft || view.showFile ? undefined : workflows.shrinkToFit
        }
        shrinking={workflows.shrinking}
        density={readStudioDensity(shownMapping.presentation)}
        onDensityChange={
          readOnly || view.showFile
            ? undefined
            : (preset) =>
                editShown((m) => ({
                  ...m,
                  presentation: applyStudioDensity(m.presentation, preset),
                }))
        }
        savedTokensTotal={tailor.tokenLedger.totalSaved}
        lastCacheHit={Boolean(tailor.draft?.cached)}
        onOpenTokenBreakdown={() => dockState.openDock('tailor')}
        lenses={
          view.showFile ? null : (
            <StageLensControls
              lens={view.lens}
              onLensChange={view.setLens}
              pageBreaks={view.pageBreaks}
              onPageBreaksChange={view.setPageBreaks}
              guides={view.guides}
              onGuidesChange={view.setGuides}
              keywords={stageKeywords}
            />
          )
        }
        zoom={
          view.showFile || readOnly || view.lens === 'ats' ? null : (
            <StageZoomControls
              zoom={view.zoom}
              scale={view.zoomScale}
              onZoomChange={view.setZoom}
            />
          )
        }
        vector={services.vector.status}
        vectorSyncing={services.vector.syncing}
        onReindex={
          readOnly || state.isGuest
            ? undefined
            : () =>
                void services.vector.reindex().then((ok) => {
                  toast(
                    ok ? 'Re-indexed in the vector store.' : 'Could not re-index — try again.',
                    ok ? 'good' : 'bad',
                  );
                })
        }
        aiRoute={state.isGuest ? null : services.aiRoute}
        onConnectAi={dialogs.showConnectAi}
        autosave={prefs.autosave}
        onAutosaveChange={readOnly ? undefined : prefs.setAutosave}
        spellcheck={prefs.spellcheck}
        onSpellcheckChange={readOnly ? undefined : prefs.setSpellcheck}
        explain={prefs.explain}
        onExplainChange={prefs.setExplain}
        saveState={
          state.busy
            ? 'saving'
            : state.isDirty
              ? state.saveError
                ? 'failed'
                : 'dirty'
              : state.savedFlash
                ? 'saved'
                : 'clean'
        }
        readOnly={readOnly}
      />

      <ResumeEditorDialogs
        resume={resume}
        state={state}
        history={history}
        readOnly={readOnly}
        shownMapping={shownMapping}
        pages={view.pages}
        pageTarget={prefs.pageTarget}
        draftExport={draftExport}
        baseEditBlocked={baseEditBlocked}
        shareOpen={dialogs.shareOpen}
        onShareOpenChange={dialogs.setShareOpen}
        translateOpen={dialogs.translateOpen}
        onTranslateOpenChange={dialogs.setTranslateOpen}
        exportOpen={dialogs.exportOpen}
        onExportOpenChange={dialogs.setExportOpen}
        updateOpen={dialogs.updateOpen}
        onUpdateOpenChange={dialogs.setUpdateOpen}
        paletteOpen={dialogs.paletteOpen}
        onPaletteOpenChange={dialogs.setPaletteOpen}
        shortcutsOpen={dialogs.shortcutsOpen}
        onShortcutsOpenChange={dialogs.setShortcutsOpen}
        commands={commands}
        proposalReview={proposalReview}
        aiDiff={workflows.aiDiff}
        onCloseAiDiff={() => workflows.setAiDiff(null)}
        onApplyAiDiff={workflows.handleApplyAiDiff}
        connectAiOpen={dialogs.connectAiOpen}
        onCloseConnectAi={() => dialogs.setConnectAiOpen(false)}
        onRefreshAiRoute={services.refreshAiRoute}
        onFlushBeforeAi={services.flushBeforeAi}
        onServerExport={workflows.serverExport}
        exportGuardDialog={workflows.exportGuard.dialog}
        toast={toast}
      />
    </div>
  );
}
