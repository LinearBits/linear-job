import { useId, useMemo, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  BookmarkPlusIcon,
  FileTextIcon,
  ListChecksIcon,
  Loader2Icon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JOBS_PATHS, templatesPath } from '@jobs/jobsPaths';
import { isOpenAIKeyError } from '@jobs/shell/resumes/formatResumeAiError';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import type { AnswerCategory } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { StarterPicker } from '../StarterPicker';
import { TemplateFieldGuide } from '../TemplateFieldGuide';
import { answerStarterCategories, answerStarters } from '../starterTemplates';
import { OWN_CATEGORY, useOwnTexts } from '../templates/useOwnTexts';
import { useTemplateProfileName } from '../templates/useTemplateProfileName';
import { hasLetterPlaceholders } from '../cover-letters/letterPlaceholders';
import { PlaceholderWarning } from '../cover-letters/LetterFeedback';
import {
  isKitEmpty,
  parseKit,
  SectionKitEditor,
  serializeKit,
  starKit,
  type KitValue,
} from '../writing-kit';
import {
  APPLY_BTN_PRIMARY,
  APPLY_BTN_SECONDARY,
  APPLY_BTN_SOFT,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
  idList,
} from '../applyUi';
import { AnswerLengthMeter, type AnswerCharLimit } from './AnswerLengthMeter';
import {
  ANSWER_STARTER_ITEMS,
  CATEGORIES,
  evaluateAnswerStarQuality,
  type AnswerDraft,
} from './answerLibraryHelpers';

/** Collapsible "Add an answer" composer with starter picker, STAR helper, and AI suggestion. */
export function AnswerComposer({
  signedIn,
  showComposer,
  category,
  question,
  answer,
  answerSourceVersion,
  answerTooLong,
  charLimit,
  onCharLimitChange,
  enrichingFromResume,
  suggesting,
  saving,
  aiError,
  formError,
  questionRef,
  onOpenComposer,
  onEnrichFromResume,
  onCategoryChange,
  onQuestionChange,
  onAnswerChange,
  onReplaceAnswer,
  onReplaceForm,
  onSuggest,
  onAdd,
}: {
  signedIn: boolean;
  showComposer: boolean;
  category: AnswerCategory;
  question: string;
  answer: string;
  answerSourceVersion: number;
  answerTooLong: string | null;
  charLimit: AnswerCharLimit;
  onCharLimitChange: (limit: AnswerCharLimit) => void;
  enrichingFromResume: boolean;
  suggesting: boolean;
  saving: boolean;
  aiError: string | null;
  formError: string | null;
  questionRef: RefObject<HTMLInputElement | null>;
  onOpenComposer: () => void;
  onEnrichFromResume: () => void;
  onCategoryChange: (category: AnswerCategory) => void;
  onQuestionChange: (question: string) => void;
  onAnswerChange: (answer: string) => void;
  onReplaceAnswer: (next: string, message: string) => void;
  onReplaceForm: (next: AnswerDraft, message: string) => void;
  onSuggest: () => void;
  onAdd: () => void;
}) {
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const answerWarningId = useId();
  const answerCounterId = useId();
  const [showStar, setShowStar] = useState(false);
  const [starValue, setStarValue] = useState<KitValue>({});
  const connectAi = useJobsConnectAIOptional();
  const myName = useTemplateProfileName();
  const known = useMemo(() => ({ myName }), [myName]);
  const own = useOwnTexts('answer', known);

  const answerChoices = answerStarters.find((starter) => starter.question === question)?.choices;
  const starQuality = answer.trim().length >= 16 ? evaluateAnswerStarQuality(answer) : null;

  return (
    <div className="flex flex-col gap-2.5 border-b border-[var(--jobs-hairline)] pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showComposer ? (
          <p className="text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink">
            Add an answer
          </p>
        ) : (
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              onOpenComposer();
              requestAnimationFrame(() => questionRef.current?.focus());
            }}
            className={APPLY_BTN_SOFT}
          >
            <PlusIcon className="h-3.5 w-3.5" aria-hidden />
            Add an answer
          </button>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {signedIn ? (
            <button
              tabIndex={enrichingFromResume ? -1 : 0}
              type="button"
              onClick={onEnrichFromResume}
              disabled={enrichingFromResume}
              title="Auto-fill blank starter answers (name, experience, degree, skills, summary) from your parsed résumé without spending extra AI tokens"
              className={APPLY_BTN_SOFT}
            >
              {enrichingFromResume ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <FileTextIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              <span>{enrichingFromResume ? 'Filling…' : 'Fill from résumé'}</span>
            </button>
          ) : null}
          <StarterPicker
            label="Sample profile answers"
            libraryHref={templatesPath({ family: 'answer' })}
            items={[...own.items, ...ANSWER_STARTER_ITEMS]}
            categories={
              own.items.length > 0
                ? [OWN_CATEGORY, ...answerStarterCategories]
                : answerStarterCategories
            }
            onUse={(id) => {
              const mine = own.use(id);
              if (mine) {
                onReplaceForm(
                  {
                    category: mine.template.answerCategory ?? category,
                    question: mine.template.title,
                    answer: mine.text,
                  },
                  `Answer replaced with “${mine.template.title}”.`,
                );
                return;
              }
              const starter = answerStarters.find((item) => item.id === id);
              if (!starter) return;
              onReplaceForm(
                {
                  category: starter.category,
                  question: starter.question,
                  answer: starter.answer,
                },
                'Answer replaced with a sample.',
              );
            }}
          />
        </div>
      </div>
      {showComposer ? (
        <>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
            <select
              aria-label="Answer category"
              value={category}
              onChange={(e) => onCategoryChange(e.target.value as AnswerCategory)}
              className={INPUT_CLASS}
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              ref={questionRef}
              aria-label="Screening question"
              className={INPUT_CLASS}
              placeholder="Why do you want to work here?"
              value={question}
              onChange={(e) => onQuestionChange(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className={APPLY_LABEL}>Answer</span>
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                setShowStar((open) => {
                  const next = !open;
                  if (next && isKitEmpty(starKit, starValue) && answer.trim()) {
                    setStarValue(parseKit(starKit, answer));
                  }
                  return next;
                });
              }}
              className={APPLY_BTN_SOFT}
            >
              <ListChecksIcon className="h-3.5 w-3.5" />
              {showStar ? 'Hide STAR helper' : 'STAR helper'}
            </button>
          </div>
          {showStar && (
            <div className="flex flex-col gap-3 border-y border-[var(--jobs-hairline)] py-3">
              <p className="text-[12px] text-ink3">{starKit.description}</p>
              <SectionKitEditor kit={starKit} value={starValue} onChange={setStarValue} />
              <button
                tabIndex={0}
                type="button"
                onClick={() => {
                  onReplaceAnswer(
                    serializeKit(starKit, starValue),
                    'Answer replaced with your STAR answer.',
                  );
                  setShowStar(false);
                }}
                disabled={isKitEmpty(starKit, starValue)}
                className={APPLY_BTN_SECONDARY}
              >
                Build answer
              </button>
            </div>
          )}
          {answerChoices?.length ? (
            <label className={APPLY_LABEL}>
              Choose an answer or write your own below
              <select
                aria-label="Suggested answer choices"
                className={INPUT_CLASS}
                value={answerChoices.includes(answer) ? answer : ''}
                onChange={(event) => {
                  if (event.target.value)
                    onReplaceAnswer(event.target.value, 'Answer replaced with your choice.');
                }}
              >
                <option value="">Choose using your own facts…</option>
                {answerChoices.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <textarea
            ref={answerRef}
            aria-label="Answer"
            aria-describedby={idList(
              answerCounterId,
              hasLetterPlaceholders(answer) && answerWarningId,
              answerTooLong && `${answerCounterId}-max`,
            )}
            aria-invalid={answerTooLong ? true : undefined}
            className={cn(APPLY_TEXTAREA, 'min-h-24')}
            placeholder="I led the move to weekly releases. Bugs in production fell by a third in two months."
            value={answer}
            onChange={(e) => onAnswerChange(e.target.value)}
          />
          <AnswerLengthMeter
            id={answerCounterId}
            text={answer}
            limit={charLimit}
            onLimitChange={onCharLimitChange}
          />
          {starQuality !== null ? (
            <div
              data-testid="answer-star-meter"
              className="flex flex-wrap items-center gap-2 text-xs text-ink3"
            >
              <span className="font-semibold text-ink2">STAR signal ({starQuality.score}/3):</span>
              <span className={starQuality.hasContext ? 'text-good' : 'text-ink3'}>
                {starQuality.hasContext ? '✓ Context' : '○ Add context'}
              </span>
              <span className={starQuality.hasAction ? 'text-good' : 'text-ink3'}>
                {starQuality.hasAction ? '✓ Action verb' : '○ Add action verb'}
              </span>
              <span className={starQuality.hasMetric ? 'text-good' : 'text-ink3'}>
                {starQuality.hasMetric ? '✓ Quantified metric' : '○ Add metric (%, $, time)'}
              </span>
            </div>
          ) : null}
          {answerTooLong ? (
            <p id={`${answerCounterId}-max`} className="text-[length:var(--fs-2xs)] text-bad">
              {answerTooLong}
            </p>
          ) : null}
          <TemplateFieldGuide
            key={answerSourceVersion}
            value={answer}
            onChange={onAnswerChange}
            known={known}
          />
          <PlaceholderWarning
            id={answerWarningId}
            text={answer}
            textareaRef={answerRef}
            noun="answer"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              tabIndex={0}
              type="button"
              onClick={onSuggest}
              disabled={suggesting || !question.trim()}
              className={APPLY_BTN_SECONDARY}
            >
              {suggesting ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <SparklesIcon className="h-3.5 w-3.5" />
              )}
              Suggest with AI
            </button>
            {answer.trim() ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => own.keep(answer, question.trim())}
                className={APPLY_BTN_SECONDARY}
              >
                <BookmarkPlusIcon className="h-3.5 w-3.5" aria-hidden />
                Save as template
              </button>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              onClick={onAdd}
              disabled={
                saving ||
                !question.trim() ||
                !answer.trim() ||
                Boolean(answerTooLong) ||
                hasLetterPlaceholders(answer)
              }
              className={cn(APPLY_BTN_PRIMARY, 'ms-auto')}
            >
              {saving ? (
                <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PlusIcon className="h-3.5 w-3.5" />
              )}{' '}
              Add answer
            </button>
          </div>
          {aiError && (
            <ApplyErrorNotice
              badge={isOpenAIKeyError(aiError) ? 'Setup' : 'Error'}
              title={
                isOpenAIKeyError(aiError)
                  ? 'AI provider not configured'
                  : 'Could not suggest an answer'
              }
              description={aiError}
              {...(isOpenAIKeyError(aiError)
                ? {
                    actions: connectAi ? (
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() =>
                          connectAi.openConnectAi({
                            reason:
                              'Connect your LLM provider to suggest screening answers on your own tokens.',
                          })
                        }
                        className="text-[length:var(--fs-xs)] font-medium text-accent hover:underline"
                      >
                        Connect LLM provider
                      </button>
                    ) : (
                      <Link
                        to={`${JOBS_PATHS.settings}#ai-keys`}
                        className="text-[length:var(--fs-xs)] font-medium text-accent hover:underline"
                      >
                        Open Jobs AI settings
                      </Link>
                    ),
                  }
                : {})}
            />
          )}
          {formError && (
            <ApplyErrorNotice title="Could not save the answer" description={formError} />
          )}
        </>
      ) : null}
      {own.dialog}
    </div>
  );
}
