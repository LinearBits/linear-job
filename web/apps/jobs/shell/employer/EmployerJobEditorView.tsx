import type { RefObject } from 'react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { roleLabel } from '@jobs/shell/jobs/data/roleTaxonomy';
import { SALARY_CURRENCIES } from '@jobs/shell/salaries/salaryInsightsApi';
import type {
  ApplicationRoute,
  EmployerJob,
  EmployerJobInput,
  EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import type { assessJobQuality } from './employerIntelligence';
import { HIRING_ROLE_CATEGORIES, categoryForDepartment, titlePlaceholder } from './roleCategories';
import { EmployerField, EmployerPanel, InlineAlert, inputClass, textareaClass } from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import {
  applicationEmailError,
  applicationUrlError,
  JOB_FIELD_LIMITS,
  MAX_SALARY,
  parseSalaryInput,
  salaryProblem,
  salaryWarning,
  screeningQuestions,
  splitTokens,
  UNSAVED_PROMPTS,
} from './employerJobsHelpers';
import { EmployerJobEditorHeader } from './EmployerJobEditorHeader';
import { EmployerJobEditorSidebar } from './EmployerJobEditorSidebar';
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
  onApplyTemplate?: ((templateId: string) => void) | undefined;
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
  onApplyTemplate,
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
        <div
          role="alertdialog"
          aria-labelledby={unsavedTitleId}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onResolveUnsaved('cancel');
          }}
          className="flex flex-wrap items-center gap-2 rounded-theme border border-warn/40 bg-panel px-3 py-2"
        >
          <p
            id={unsavedTitleId}
            className="min-w-0 flex-1 basis-56 text-[length:var(--fs-sm)] text-ink2"
          >
            {UNSAVED_PROMPTS[unsavedChoice].message}
          </p>
          <Button
            ref={unsavedPromptRef}
            size="xs"
            variant="primary"
            onClick={() => onResolveUnsaved('save')}
          >
            {UNSAVED_PROMPTS[unsavedChoice].save}
          </Button>
          <Button size="xs" variant="danger" onClick={() => onResolveUnsaved('discard')}>
            {UNSAVED_PROMPTS[unsavedChoice].discard}
          </Button>
          <Button size="xs" variant="quiet" onClick={() => onResolveUnsaved('cancel')}>
            {unsavedChoice === 'leave' ? 'Keep editing' : 'Cancel'}
          </Button>
        </div>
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

      <fieldset disabled={Boolean(actioning)} className="contents">
        {!editingId && onApplyTemplate ? (
          <EmployerJobTemplateBar onSelect={onApplyTemplate} />
        ) : null}
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.72fr)]">
          <div className="grid gap-3">
            <EmployerPanel title="Role">
              <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
                <EmployerField
                  label="Role category"
                  required
                  hint="Tech roles only; sets where the role shows in search."
                >
                  <select
                    className={inputClass}
                    value={editor.department ?? ''}
                    onChange={(event) => onUpdateField('department', event.target.value)}
                  >
                    {!editor.department ? <option value="">Choose a category</option> : null}
                    {editor.department && !category ? (
                      <option value={editor.department}>{editor.department} (current)</option>
                    ) : null}
                    {HIRING_ROLE_CATEGORIES.map((entry) => (
                      <option key={entry.id} value={entry.label}>
                        {roleLabel(entry.id)}
                      </option>
                    ))}
                  </select>
                </EmployerField>
                <div className="min-w-0 xl:col-span-2">
                  <EmployerField
                    label="Job title"
                    required
                    hint={`The title engineers search for, e.g. ${(category ?? HIRING_ROLE_CATEGORIES[0]).titles.join(' or ')}.`}
                  >
                    <input
                      className={inputClass}
                      value={editor.title}
                      maxLength={JOB_FIELD_LIMITS.title}
                      aria-invalid={Boolean(roleError)}
                      onChange={(event) => onUpdateField('title', event.target.value)}
                      placeholder={titlePlaceholder(editor.department)}
                      autoFocus={!editingId && !coarsePointer}
                    />
                  </EmployerField>
                </div>
                <EmployerField label="Location">
                  <input
                    className={inputClass}
                    value={editor.location ?? ''}
                    maxLength={JOB_FIELD_LIMITS.location}
                    onChange={(event) => onUpdateField('location', event.target.value)}
                    placeholder="Chicago, IL"
                  />
                </EmployerField>
                <EmployerField label="Work mode">
                  <select
                    className={inputClass}
                    value={editor.workMode}
                    onChange={(event) =>
                      onUpdateField('workMode', event.target.value as EmployerJobInput['workMode'])
                    }
                  >
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="onsite">On-site</option>
                  </select>
                </EmployerField>
                <EmployerField label="Employment type">
                  <select
                    className={inputClass}
                    value={editor.employmentType}
                    onChange={(event) =>
                      onUpdateField(
                        'employmentType',
                        event.target.value as EmployerJobInput['employmentType'],
                      )
                    }
                  >
                    <option value="full_time">Full time</option>
                    <option value="part_time">Part time</option>
                    <option value="contract">Contract</option>
                    <option value="temporary">Temporary</option>
                    <option value="internship">Internship</option>
                  </select>
                </EmployerField>
                <EmployerField label="Seniority">
                  <input
                    className={inputClass}
                    value={editor.seniority ?? ''}
                    maxLength={JOB_FIELD_LIMITS.seniority}
                    onChange={(event) => onUpdateField('seniority', event.target.value)}
                    placeholder="Senior"
                  />
                </EmployerField>
                <EmployerField label="Industry">
                  <input
                    className={inputClass}
                    value={editor.industry ?? ''}
                    maxLength={JOB_FIELD_LIMITS.industry}
                    onChange={(event) => onUpdateField('industry', event.target.value)}
                    placeholder="Software"
                  />
                </EmployerField>
                <EmployerField label="Company size">
                  <input
                    className={inputClass}
                    value={editor.companySize ?? ''}
                    maxLength={JOB_FIELD_LIMITS.companySize}
                    onChange={(event) => onUpdateField('companySize', event.target.value)}
                    placeholder="51–200 employees"
                  />
                </EmployerField>
                <label className="flex min-h-9 items-center gap-2 self-end rounded-theme border border-[var(--jobs-hairline)] px-3 text-[length:var(--fs-sm)] text-ink2">
                  <input
                    type="checkbox"
                    checked={editor.sponsorship}
                    onChange={(event) => onUpdateField('sponsorship', event.target.checked)}
                  />
                  Visa sponsorship available
                </label>
              </div>
            </EmployerPanel>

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

            <EmployerPanel title="Job description">
              <div className="grid gap-3 p-3">
                <EmployerField label="Description" required>
                  <textarea
                    className={cn(textareaClass, 'min-h-64')}
                    value={editor.description}
                    maxLength={JOB_FIELD_LIMITS.description}
                    onChange={(event) => onUpdateField('description', event.target.value)}
                    placeholder="What this engineer will own, the stack and team, and what success looks like in six months…"
                  />
                </EmployerField>
                <div className="grid gap-3 sm:grid-cols-2">
                  <EmployerField label="Skills" hint="Comma-separated">
                    <input
                      className={inputClass}
                      value={skillsText}
                      onChange={(event) => {
                        onSkillsTextChange(event.target.value);
                        onUpdateField('skills', splitTokens(event.target.value));
                      }}
                      placeholder="Go, PostgreSQL, Kubernetes"
                    />
                  </EmployerField>
                  <EmployerField label="Benefits" hint="Comma-separated">
                    <input
                      className={inputClass}
                      value={benefitsText}
                      onChange={(event) => {
                        onBenefitsTextChange(event.target.value);
                        onUpdateField('benefits', splitTokens(event.target.value));
                      }}
                      placeholder="Health insurance, Learning budget"
                    />
                  </EmployerField>
                </div>
              </div>
            </EmployerPanel>

            <EmployerPanel title="Application">
              <div className="grid gap-3 p-3">
                <EmployerField label="Application route">
                  <select
                    className={inputClass}
                    value={editor.applicationRoute}
                    onChange={(event) =>
                      onUpdateField('applicationRoute', event.target.value as ApplicationRoute)
                    }
                  >
                    <option value="internal">Apply on LinearBits</option>
                    <option value="email">Company email</option>
                    <option value="external">External ATS</option>
                  </select>
                </EmployerField>
                {editor.applicationRoute === 'email' ? (
                  <EmployerField
                    label="Application email"
                    required
                    error={applicationEmailError(editor.applicationEmail)}
                  >
                    <input
                      className={inputClass}
                      type="email"
                      value={editor.applicationEmail ?? ''}
                      maxLength={JOB_FIELD_LIMITS.applicationEmail}
                      onChange={(event) => onUpdateField('applicationEmail', event.target.value)}
                    />
                  </EmployerField>
                ) : null}
                {editor.applicationRoute === 'external' ? (
                  <EmployerField
                    label="External application URL"
                    required
                    error={applicationUrlError(editor.applicationUrl)}
                  >
                    <input
                      className={inputClass}
                      type="url"
                      value={editor.applicationUrl ?? ''}
                      maxLength={JOB_FIELD_LIMITS.applicationUrl}
                      onChange={(event) => onUpdateField('applicationUrl', event.target.value)}
                    />
                  </EmployerField>
                ) : null}
                <EmployerField
                  label="Screening questions"
                  hint="One required question per line. Candidate answers are snapshotted with consent."
                >
                  <textarea
                    className={textareaClass}
                    value={questionsText}
                    onChange={(event) => {
                      onQuestionsTextChange(event.target.value);
                      onUpdateField(
                        'screeningQuestions',
                        screeningQuestions(event.target.value, editor.screeningQuestions),
                      );
                    }}
                    placeholder={
                      'Are you authorized to work in the United States?\nWhich system you built are you proudest of, and why?'
                    }
                  />
                </EmployerField>
                {!questionsText.trim() ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      tabIndex={0}
                      type="button"
                      data-testid="insert-standard-screening-questions"
                      onClick={() => {
                        const sample = [
                          'Are you legally authorized to work in the target location without visa sponsorship?',
                          'What is your earliest available start date or notice period?',
                          'Briefly describe one production system you owned and its measurable impact.',
                        ].join('\n');
                        onQuestionsTextChange(sample);
                        onUpdateField(
                          'screeningQuestions',
                          screeningQuestions(sample, editor.screeningQuestions),
                        );
                      }}
                      className="rounded-md border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2.5 py-1 text-[11px] font-medium text-ink2 transition-colors hover:text-ink"
                    >
                      + Insert 3 standard engineering questions
                    </button>
                  </div>
                ) : null}
              </div>
            </EmployerPanel>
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
