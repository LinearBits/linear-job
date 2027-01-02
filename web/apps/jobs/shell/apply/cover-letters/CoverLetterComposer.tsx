import { useId, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  BookmarkPlusIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ListChecksIcon,
  Loader2Icon,
  PenLineIcon,
  SaveIcon,
  SparklesIcon,
  Wand2Icon,
} from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { ProLockBadge } from '@linearbits/design/components/ProLockBadge';
import { JOBS_PATHS, templatesPath } from '@jobs/jobsPaths';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import type { HostedDraftAllowance, ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import type { JobsFeatureState } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { LetterJob } from './coverLetterHelpers';
import { ApplyCard } from '../ApplyCard';
import { StarterPicker } from '../StarterPicker';
import { TemplateFieldGuide } from '../TemplateFieldGuide';
import { coverStarterCategories } from '../starterTemplates';
import { OWN_CATEGORY, useOwnTexts } from '../templates/useOwnTexts';
import {
  coverLetterKit,
  isKitEmpty,
  SectionKitEditor,
  serializeKit,
  type KitValue,
} from '../writing-kit';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
  idList,
} from '../applyUi';
import { hasLetterPlaceholders } from './letterPlaceholders';
import { LetterStats, PlaceholderWarning } from './LetterFeedback';
import { CoverLetterSourcePickers } from './CoverLetterSourcePickers';
import {
  AI_KEYS_PATH,
  COVER_STARTER_ITEMS,
  QUICK_REFINE_PROMPTS,
  downloadLetterMd,
  downloadLetterTxt,
  scanCoverLetterCliches,
} from './coverLetterHelpers';

export type CoverLetterGenerateBlocker = 'resume' | 'job' | 'pick' | 'manual' | null;

/** Cover letter authoring card: source pickers, AI generation/refinement, editor, and save actions. */
export function CoverLetterComposer({
  resumes,
  resumeId,
  onResumeChange,
  tone,
  onToneChange,
  jobId,
  jobOptions,
  onJobChange,
  jobSearch,
  onJobSearchChange,
  matchedJobsCount,
  jobSearchTotal,
  jobSearchOffset,
  jobSearchLoading,
  jobSearchLoadingMore,
  jobSearchError,
  onLoadMoreOrRetryJobs,
  sourcesError,
  onRetrySources,
  hostedDrafts,
  aiAccess,
  hasPersonalAI,
  aiLocked,
  aiSetupError,
  generateBlocker,
  generating,
  saving,
  refining,
  error,
  draft,
  draftRef,
  draftSourceVersion,
  draftTooLong,
  draftFileTitle,
  known,
  refineInstruction,
  onDraftChange,
  onReplaceDraft,
  onUseStarter,
  onGenerate,
  onRefineInstructionChange,
  onRefine,
  onCopyDraft,
  onSave,
}: {
  resumes: ResumeSummary[];
  resumeId: string;
  onResumeChange: (id: string) => void;
  tone: string;
  onToneChange: (tone: string) => void;
  jobId: string;
  jobOptions: LetterJob[];
  onJobChange: (id: string) => void;
  jobSearch: string;
  onJobSearchChange: (value: string) => void;
  matchedJobsCount: number;
  jobSearchTotal: number;
  jobSearchOffset: number;
  jobSearchLoading: boolean;
  jobSearchLoadingMore: boolean;
  jobSearchError: boolean;
  onLoadMoreOrRetryJobs: () => void;
  sourcesError: string | null;
  onRetrySources?: (() => void) | undefined;
  hostedDrafts: HostedDraftAllowance | null;
  aiAccess: JobsFeatureState | null;
  hasPersonalAI: boolean | null;
  aiLocked: boolean;
  aiSetupError: boolean;
  generateBlocker: CoverLetterGenerateBlocker;
  generating: boolean;
  saving: boolean;
  refining: boolean;
  error: string | null;
  draft: string;
  draftRef: RefObject<HTMLTextAreaElement | null>;
  draftSourceVersion: number;
  draftTooLong: string | null;
  draftFileTitle: string;
  /** The role, company and name this letter is about, for templates and gaps. */
  known: TemplateValues;
  refineInstruction: string;
  onDraftChange: (next: string) => void;
  onReplaceDraft: (next: string, message: string, nextTone?: string) => void;
  onUseStarter: (starterId: string) => void;
  onGenerate: (hosted?: boolean) => void;
  onRefineInstructionChange: (value: string) => void;
  onRefine: () => void;
  onCopyDraft: (body: string) => void;
  onSave: () => void;
}) {
  const generateHintId = useId();
  const cannotGenerate = generating || !resumeId || !jobId || generateBlocker === 'manual';
  const draftWarningId = useId();
  const [showKit, setShowKit] = useState(false);
  const [kitValue, setKitValue] = useState<KitValue>({});
  const connectAi = useJobsConnectAIOptional();
  const { push: toast } = useToast();
  const downloadFailed = () => toast('Could not download the letter. Try again.', 'bad');

  const connectAction = connectAi ? (
    <button
      tabIndex={0}
      type="button"
      onClick={() =>
        connectAi.openConnectAi({
          reason: 'Connect your LLM provider to draft and refine cover letters on your own tokens.',
        })
      }
      className="font-medium text-accent hover:underline"
    >
      Connect an AI key
    </button>
  ) : (
    <Link to={AI_KEYS_PATH} className="font-medium text-accent hover:underline">
      Connect an AI key
    </Link>
  );

  const aiHint = hasPersonalAI ? (
    'Uses your active LLM provider, or write your own below.'
  ) : aiAccess === 'unavailable' ? (
    <>{connectAction} to generate letters, or write one below.</>
  ) : aiAccess === 'upgrade' ? (
    <>{connectAction} to generate letters on your own tokens, or write one below.</>
  ) : (
    <>{connectAction} to generate letters on your own tokens, or write one below.</>
  );

  const own = useOwnTexts('cover_letter', known);
  const applyOwn = (id: string) => {
    const picked = own.use(id);
    if (picked) onReplaceDraft(picked.text, `Draft replaced with “${picked.template.title}”.`);
    return picked !== null;
  };

  const cliches = draft.trim().length > 0 ? scanCoverLetterCliches(draft) : null;

  return (
    <ApplyCard
      title="New cover letter"
      icon={PenLineIcon}
      actions={
        <>
          <button
            tabIndex={0}
            type="button"
            onClick={() => setShowKit((v) => !v)}
            aria-expanded={showKit}
            className={APPLY_BTN_SOFT}
          >
            <ListChecksIcon className="h-3.5 w-3.5" aria-hidden />
            {showKit ? 'Hide guided sections' : 'Guided sections'}
          </button>
          <StarterPicker
            label="Sample cover letters"
            libraryHref={templatesPath({ family: 'cover_letter' })}
            items={[...own.items, ...COVER_STARTER_ITEMS]}
            categories={
              own.items.length > 0
                ? [OWN_CATEGORY, ...coverStarterCategories]
                : coverStarterCategories
            }
            onUse={(id) => {
              if (!applyOwn(id)) onUseStarter(id);
            }}
          />
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {sourcesError && (
          <ApplyErrorNotice
            title="Some letter sources didn’t load"
            description={sourcesError}
            {...(onRetrySources ? { onRetry: onRetrySources } : {})}
          />
        )}
        <CoverLetterSourcePickers
          resumes={resumes}
          resumeId={resumeId}
          onResumeChange={onResumeChange}
          tone={tone}
          onToneChange={onToneChange}
          jobId={jobId}
          jobOptions={jobOptions}
          onJobChange={onJobChange}
          jobSearch={jobSearch}
          onJobSearchChange={onJobSearchChange}
          matchedJobsCount={matchedJobsCount}
          jobSearchTotal={jobSearchTotal}
          jobSearchOffset={jobSearchOffset}
          jobSearchLoading={jobSearchLoading}
          jobSearchLoadingMore={jobSearchLoadingMore}
          jobSearchError={jobSearchError}
          onLoadMoreOrRetryJobs={onLoadMoreOrRetryJobs}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink3">
            <p>{aiHint}</p>
            {hostedDrafts ? (
              <p>
                {hostedDrafts.remaining} of {hostedDrafts.limit} monthly hosted drafts left across
                résumés and cover letters. A hosted draft sends matching résumé sections and the
                posting to LinearBits’ AI provider for your review.
              </p>
            ) : aiLocked ? (
              <p data-testid="cover-letter-pro-preview">
                Your own key is free to use. Pro adds 20 hosted letter and résumé drafts a month.
              </p>
            ) : null}
            {generateBlocker ? (
              <p id={generateHintId}>
                {generateBlocker === 'manual' ? (
                  'Write a letter or use a template for this role. AI generation requires a linked job posting.'
                ) : generateBlocker === 'resume' ? (
                  <>
                    Generate needs a résumé.{' '}
                    <Link
                      to={JOBS_PATHS.resumes}
                      className="font-medium text-accent hover:underline"
                    >
                      Add one in Résumé Studio
                    </Link>
                    .
                  </>
                ) : generateBlocker === 'job' ? (
                  <>
                    AI needs a job posting to write a letter. You haven’t saved one yet.{' '}
                    <Link
                      to={JOBS_PATHS.search}
                      className="font-medium text-accent hover:underline"
                    >
                      Find jobs
                    </Link>
                    .
                  </>
                ) : (
                  'Pick a résumé and a job to generate a letter.'
                )}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {hostedDrafts ? (
              <button
                tabIndex={cannotGenerate ? -1 : 0}
                type="button"
                onClick={() => onGenerate(true)}
                disabled={cannotGenerate}
                className={APPLY_BTN_SECONDARY}
              >
                <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
                Generate hosted letter
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onGenerate()}
              disabled={cannotGenerate || aiLocked}
              tabIndex={cannotGenerate || aiLocked ? -1 : 0}
              {...(generateBlocker ? { 'aria-describedby': generateHintId } : {})}
              className={cn(APPLY_BTN_SECONDARY, 'relative')}
            >
              {generating ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              Generate with AI
              {aiLocked && aiAccess === 'upgrade' ? <ProLockBadge /> : null}
            </button>
          </div>
        </div>
        {error && (
          <ApplyErrorNotice
            badge={aiSetupError ? 'Setup' : 'Error'}
            title={aiSetupError ? 'AI access needs attention' : 'Something went wrong'}
            description={error}
            {...(aiSetupError
              ? {
                  actions: (
                    <Link
                      to={AI_KEYS_PATH}
                      className="text-[length:var(--fs-xs)] font-medium text-accent hover:underline"
                    >
                      Open AI keys
                    </Link>
                  ),
                }
              : {})}
          />
        )}
        {showKit && (
          <div className="flex flex-col gap-3 rounded-lg border border-[var(--jobs-hairline)] p-3">
            <p className="text-[12px] text-ink3">{coverLetterKit.description}</p>
            <SectionKitEditor kit={coverLetterKit} value={kitValue} onChange={setKitValue} />
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                onReplaceDraft(
                  serializeKit(coverLetterKit, kitValue),
                  'Draft replaced with your guided sections.',
                );
                setShowKit(false);
              }}
              disabled={isKitEmpty(coverLetterKit, kitValue)}
              className={cn(APPLY_BTN_SECONDARY, 'self-end')}
            >
              Use as draft
            </button>
          </div>
        )}
        <textarea
          ref={draftRef}
          aria-label="Cover letter draft"
          aria-describedby={idList(
            hasLetterPlaceholders(draft) && draftWarningId,
            draftTooLong && `${draftWarningId}-max`,
          )}
          aria-invalid={draftTooLong ? true : undefined}
          className={cn(APPLY_TEXTAREA, 'min-h-72 resize-y')}
          placeholder="Write or paste your letter here, or start from a sample. AI is optional."
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
        />
        <TemplateFieldGuide
          key={draftSourceVersion}
          value={draft}
          onChange={onDraftChange}
          known={known}
        />
        {draft.trim() && !aiLocked && (
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1">
              {QUICK_REFINE_PROMPTS.map((preset) => (
                <button
                  tabIndex={refining ? -1 : 0}
                  key={preset.label}
                  type="button"
                  disabled={refining}
                  onClick={() => onRefineInstructionChange(preset.instruction)}
                  className="inline-flex h-6 items-center rounded-md bg-[var(--jobs-muted-fill)] px-2 text-[12px] font-medium text-ink2 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 gap-1.5">
              <input
                aria-label="Refinement instruction"
                className={cn(INPUT_CLASS, 'h-8')}
                placeholder="Refine: e.g. “make the opening more concise”"
                value={refineInstruction}
                onChange={(e) => onRefineInstructionChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onRefine();
                  }
                }}
              />
              <button
                tabIndex={0}
                type="button"
                onClick={onRefine}
                disabled={refining || !refineInstruction.trim()}
                title="Rewrites the draft to apply your instruction. It keeps the letter instead of starting over."
                className={APPLY_BTN_SECONDARY}
              >
                {refining ? (
                  <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Wand2Icon className="h-3.5 w-3.5" aria-hidden />
                )}
                Refine
              </button>
            </div>
          </div>
        )}
        <PlaceholderWarning id={draftWarningId} text={draft} textareaRef={draftRef} />
        {cliches !== null ? (
          <div
            data-testid="cover-letter-cliche-linter"
            className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink3"
          >
            {cliches.length > 0 ? (
              <>
                <span className="font-semibold text-warn">Cliché check ({cliches.length}):</span>
                <span>Consider replacing {cliches.join(', ')} with a concrete opener.</span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 text-good">
                <CheckIcon className="size-3.5" aria-hidden />
                Cliché check clean — direct, specific phrasing
              </span>
            )}
          </div>
        ) : null}
        {draftTooLong ? (
          <p id={`${draftWarningId}-max`} className="text-[12px] font-medium text-bad">
            {draftTooLong}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] pt-3">
          <LetterStats text={draft} />
          <div className="flex flex-wrap items-center gap-1.5">
            {draft.trim() ? (
              <>
                <MoreMenu label="More draft actions" iconOnly>
                  {(close) => (
                    <>
                      <MenuItem
                        icon={DownloadIcon}
                        label="Download .txt"
                        hint="Plain text for any application form"
                        close={close}
                        onClick={() => downloadLetterTxt(draftFileTitle, draft, downloadFailed)}
                      />
                      <MenuItem
                        icon={DownloadIcon}
                        label="Download .md"
                        hint="Markdown document with title heading"
                        close={close}
                        onClick={() => downloadLetterMd(draftFileTitle, draft, downloadFailed)}
                      />
                      <MenuItem
                        icon={BookmarkPlusIcon}
                        label="Save as template"
                        hint="Reuse this letter for other roles"
                        opensDialog
                        close={close}
                        onClick={() => own.keep(draft)}
                      />
                    </>
                  )}
                </MoreMenu>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onCopyDraft(draft)}
                  className={APPLY_BTN_SECONDARY}
                >
                  <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                  Copy
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={onSave}
              disabled={
                saving || !draft.trim() || Boolean(draftTooLong) || hasLetterPlaceholders(draft)
              }
              tabIndex={0}
              {...(hasLetterPlaceholders(draft) ? { 'aria-describedby': draftWarningId } : {})}
              className={APPLY_BTN_PRIMARY}
            >
              {saving ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <SaveIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              Save cover letter
            </button>
          </div>
        </div>
      </div>
      {own.dialog}
    </ApplyCard>
  );
}
