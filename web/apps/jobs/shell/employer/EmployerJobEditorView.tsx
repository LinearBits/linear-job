import type { RefObject } from 'react';
import { AlertTriangleIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import { SALARY_CURRENCIES } from '@jobs/shell/salaries/salaryCurrencies';
import type {
  EmployerJob,
  EmployerJobInput,
  EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import type { assessJobQuality } from './employerIntelligence';
import { categoryForDepartment, titlePlaceholder } from './roleCategories';
import { EmployerField, EmployerPanel, InlineAlert, inputClass } from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import {
  MAX_SALARY,
  parseSalaryInput,
  salaryProblem,
  salaryWarning,
  UNSAVED_PROMPTS,
} from './employerJobsHelpers';
import {
  EmployerJobApplicationPanel,
  EmployerJobDescriptionPanel,
} from './EmployerJobContentPanels';
import { EmployerJobEditorHeader } from './EmployerJobEditorHeader';
import { EmployerJobEditorSidebar } from './EmployerJobEditorSidebar';
import { EmployerJobRolePanel } from './EmployerJobRolePanel';
import { EmployerJobTemplateBar } from './EmployerJobTemplateBar';

interface EmployerJobEditorViewProps {
  organization: EmployerOrganization;
  editor: EmployerJobInput;
  editingId: string | null;
  currentJob: EmployerJob | null;
  copiedJobId: string;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  saveError: string;
  roleError: string;
  listActionError: string;
  editingLiveRole: boolean;
  dirty: boolean;
  exiting: boolean;
  actioning: string;
  conflict: boolean;
  lifecycleLocked: boolean;
  organizationVerified: boolean;
  canPublish: boolean;
  quality: ReturnType<typeof assessJobQuality> | null;
  showPublish: boolean;
  publishBlockedReason: string;
  coarsePointer: boolean;
  unsavedChoice: null | 'leave' | 'pause' | 'close';
  unsavedPromptRef: RefObject<HTMLButtonElement | null>;
  unsavedTitleId: string;
  salaryErrorId: string;
  skillsText: string;
  benefitsText: string;
  questionsText: string;
  onRouteChange?: ((route: EmployerWorkspaceRoute) => void) | undefined;
  onSkillsTextChange: (value: string) => void;
  onBenefitsTextChange: (value: string) => void;
  onQuestionsTextChange: (value: string) => void;
  onUpdateField: <K extends keyof EmployerJobInput>(key: K, value: EmployerJobInput[K]) => void;
  onClose: () => void;
  onSaveNow: () => void;
  onReloadConflicted: () => void;
  onDiscardConflicted: () => void;
  onResolveUnsaved: (choice: 'save' | 'discard' | 'cancel') => void;
  onRunAction: (action: 'publish' | 'pause' | 'close') => void;
  onCopyPublicLink: (job: EmployerJob) => void;
  onDuplicate: (job: EmployerJob) => void;
  /** The job post template being filled in, '' for the gallery, or null while it is closed. */
  templateOpen: string | null;
  onTemplateOpenChange: (templateId: string | null) => void;
  /** Returns an undo. */
  onFillFromTemplate: (next: EmployerJobInput) => () => void;
}

/** Full-page job editor form with validation banners and candidate preview rail. */
export function EmployerJobEditorView({
  organization,
  editor,
  editingId,
  currentJob,
  copiedJobId,
  saveState,
  saveError,
  roleError,
  listActionError,
  editingLiveRole,
  dirty,
  exiting,
  actioning,
  conflict,
  lifecycleLocked,
  organizationVerified,
  canPublish,
  quality,
  showPublish,
  publishBlockedReason,
  coarsePointer,
  unsavedChoice,
  unsavedPromptRef,
  unsavedTitleId,
  salaryErrorId,
  skillsText,
  benefitsText,
  questionsText,
  onRouteChange,
  onSkillsTextChange,
  onBenefitsTextChange,
  onQuestionsTextChange,
  onUpdateField,
  onClose,
  onSaveNow,
  onReloadConflicted,
  onDiscardConflicted,
  onResolveUnsaved,
  onRunAction,
  onCopyPublicLink,
  onDuplicate,
  templateOpen,
  onTemplateOpenChange,
  onFillFromTemplate,
}: EmployerJobEditorViewProps) {
  const category = categoryForDepartment(editor.department);
  const salaryMin = editor.salaryMin;
  const salaryMax = editor.salaryMax;
  const salaryInverted =
    typeof salaryMin === 'number' && typeof salaryMax === 'number' && salaryMin > salaryMax;
  const salaryError = salaryProblem(salaryMin, salaryMax);
  const salaryNote = salaryError || salaryInverted ? '' : salaryWarning(salaryMin, salaryMax);

  return (
    <div className="grid gap-3">
      <EmployerJobEditorHeader
        editor={editor}
        editingId={editingId}
        currentJob={currentJob}
        copiedJobId={copiedJobId}
        saveState={saveState}
        editingLiveRole={editingLiveRole}
        dirty={dirty}
        exiting={exiting}
        actioning={actioning}
        conflict={conflict}
        lifecycleLocked={lifecycleLocked}
        organizationVerified={organizationVerified}
        canPublish={canPublish}
        qualityReady={Boolean(quality?.ready)}
        roleError={roleError}
        showPublish={showPublish}
        publishBlockedReason={publishBlockedReason}
        onClose={onClose}
        onSaveNow={onSaveNow}
        onRunAction={onRunAction}
        onCopyPublicLink={onCopyPublicLink}
        onDuplicate={onDuplicate}
      />

      {listActionError ? <InlineAlert>{listActionError}</InlineAlert> : null}
      {unsavedChoice ? (
        <JobsDialog
          open
          role="alertdialog"
          size="small"
          hue="orange"
          icon={AlertTriangleIcon}
          title={
            unsavedChoice === 'leave'
              ? 'Leave with unsaved changes?'
              : unsavedChoice === 'pause'
                ? 'Pause role with unsaved changes?'
                : 'Close role with unsaved changes?'
          }
          onClose={() => onResolveUnsaved('cancel')}
          footer={
            <>
              <Button size="sm" variant="quiet" onClick={() => onResolveUnsaved('cancel')}>
                {unsavedChoice === 'leave' ? 'Keep editing' : 'Cancel'}
              </Button>
              <Button size="sm" variant="danger" onClick={() => onResolveUnsaved('discard')}>
                {UNSAVED_PROMPTS[unsavedChoice].discard}
              </Button>
              <Button
                ref={unsavedPromptRef}
                autoFocus
                size="sm"
                variant="primary"
                onClick={() => onResolveUnsaved('save')}
              >
                {UNSAVED_PROMPTS[unsavedChoice].save}
              </Button>
            </>
          }
        >
          <p id={unsavedTitleId} className="text-[length:var(--fs-sm)] text-ink2">
            {UNSAVED_PROMPTS[unsavedChoice].message}
          </p>
        </JobsDialog>
      ) : null}
      {roleError ? (
        <InlineAlert>
          <strong className="block font-semibold">This title can’t be published.</strong>
          {/^request failed/i.test(roleError)
            ? 'LinearBits lists technology roles only: software, data, AI, infrastructure, security, QA, IT and engineering leadership.'
            : roleError}{' '}
          Use the title engineers search for, for example “{titlePlaceholder(editor.department)}”.
          Your draft is saved.
        </InlineAlert>
      ) : null}
      {saveError ? (
        <div
          role="alert"
          className="rounded-theme border border-bad/30 bg-panel p-3 text-[length:var(--fs-sm)] text-bad"
        >
          <p>{saveError}</p>
          {conflict ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="xs" onClick={onReloadConflicted}>
                Reload latest
              </Button>
              <Button size="xs" variant="danger" onClick={onDiscardConflicted}>
                Discard my changes
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {!organizationVerified ? (
        <InlineAlert
          tone="warn"
          action={
            onRouteChange ? (
              <Button size="xs" variant="quiet" onClick={() => onRouteChange('settings')}>
                Verify company
              </Button>
            ) : undefined
          }
        >
          Verify your company in Hiring › Settings before publishing. Drafts keep saving.
        </InlineAlert>
      ) : null}

      {editingLiveRole && !canPublish ? (
        <InlineAlert tone="warn">
          Published roles are read-only for hiring managers. Ask an owner, admin, or recruiter to
          update this listing.
        </InlineAlert>
      ) : null}

      <fieldset
        disabled={Boolean(actioning) || (editingLiveRole && !canPublish)}
        className="contents"
      >
        <EmployerJobTemplateBar
          editor={editor}
          companyName={organization.name}
          starting={!currentJob || currentJob.status === 'draft'}
          open={templateOpen}
          onOpenChange={onTemplateOpenChange}
          onFill={onFillFromTemplate}
        />
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.72fr)]">
          <div className="grid gap-3">
            <EmployerJobRolePanel
              editor={editor}
              roleError={roleError}
              focusTitle={!editingId && !coarsePointer && templateOpen === null}
              onUpdateField={onUpdateField}
            />

            <EmployerPanel title="Compensation">
              <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3">
                <EmployerField label="Minimum">
                  <input
                    className={inputClass}
                    type="number"
                    min="0"
                    max={MAX_SALARY}
                    step="1"
                    inputMode="numeric"
                    value={editor.salaryMin ?? ''}
                    aria-invalid={salaryInverted || Boolean(salaryError) || undefined}
                    {...(salaryInverted || salaryError || salaryNote
                      ? { 'aria-describedby': salaryErrorId }
                      : {})}
                    onChange={(event) =>
                      onUpdateField('salaryMin', parseSalaryInput(event.target.value))
                    }
                  />
                </EmployerField>
                <EmployerField label="Maximum">
                  <input
                    className={inputClass}
                    type="number"
                    min="0"
                    max={MAX_SALARY}
                    step="1"
                    inputMode="numeric"
                    value={editor.salaryMax ?? ''}
                    aria-invalid={salaryInverted || Boolean(salaryError) || undefined}
                    {...(salaryInverted || salaryError || salaryNote
                      ? { 'aria-describedby': salaryErrorId }
                      : {})}
                    onChange={(event) =>
                      onUpdateField('salaryMax', parseSalaryInput(event.target.value))
                    }
                  />
                </EmployerField>
                <div className="min-w-0 max-sm:col-span-2">
                  <EmployerField label="Currency">
                    <select
                      className={inputClass}
                      value={editor.salaryCurrency || 'USD'}
                      onChange={(event) => onUpdateField('salaryCurrency', event.target.value)}
                    >
                      {editor.salaryCurrency &&
                      !(SALARY_CURRENCIES as readonly string[]).includes(editor.salaryCurrency) ? (
                        <option value={editor.salaryCurrency}>{editor.salaryCurrency}</option>
                      ) : null}
                      {SALARY_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </EmployerField>
                </div>
                {salaryError || salaryNote ? (
                  <p
                    id={salaryErrorId}
                    role={salaryError ? 'alert' : 'status'}
                    className={cn(
                      'col-span-2 text-[length:var(--fs-xs)] sm:col-span-3',
                      salaryError ? 'text-bad' : 'text-warn',
                    )}
                  >
                    {salaryError || salaryNote}
                  </p>
                ) : null}
                {salaryInverted && !salaryError ? (
                  <div
                    role="alert"
                    className="col-span-2 flex flex-wrap items-center gap-2 text-[length:var(--fs-xs)] text-warn sm:col-span-3"
                  >
                    <span id={salaryErrorId} className="min-w-0 flex-1">
                      The minimum salary is higher than the maximum, so this draft can’t save. Swap
                      the values.
                    </span>
                    <Button
                      size="xs"
                      onClick={() => {
                        onUpdateField('salaryMin', salaryMax);
                        onUpdateField('salaryMax', salaryMin);
                      }}
                    >
                      Swap values
                    </Button>
                  </div>
                ) : null}
              </div>
            </EmployerPanel>

            <EmployerJobDescriptionPanel
              editor={editor}
              skillsText={skillsText}
              benefitsText={benefitsText}
              onSkillsTextChange={onSkillsTextChange}
              onBenefitsTextChange={onBenefitsTextChange}
              onUpdateField={onUpdateField}
            />

            <EmployerJobApplicationPanel
              editor={editor}
              questionsText={questionsText}
              onQuestionsTextChange={onQuestionsTextChange}
              onUpdateField={onUpdateField}
            />
          </div>

          <EmployerJobEditorSidebar
            organization={organization}
            editor={editor}
            quality={quality}
            category={category}
          />
        </div>
      </fieldset>
    </div>
  );
}
