import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { PanelLoading } from '../PanelLoading';
import { StarterPicker, type StarterPickerItem } from '../StarterPicker';
import { UnansweredQuestions } from './UnansweredQuestions';
import { AnswerAuditCard } from './AnswerAuditCard';
import { TemplateFieldGuide } from '../TemplateFieldGuide';
import { answerStarterCategories, answerStarters } from '../starterTemplates';
import { hasLetterPlaceholders } from '../cover-letters/letterPlaceholders';
import { PlaceholderWarning } from '../cover-letters/LetterFeedback';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import { useUnsavedGuard } from '../useUnsavedGuard';
import {
  Copy,
  CopyPlus,
  FileText,
  Heart,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  StarOff,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { LEARN_LINKS, templatesPath } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { formatResumeAiError, isOpenAIKeyError } from '@jobs/shell/resumes/formatResumeAiError';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import type { JobsHue } from '@jobs/design/jobsHue';
import {
  createAnswer,
  deleteAnswer,
  enrichAnswersFromResume,
  pageAnswers,
  suggestAnswer,
  updateAnswer,
  type Answer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  getInferredAnswerIds,
  subscribeInferredAnswerIds,
} from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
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
  APPLY_ICON_BTN,
  APPLY_INPUT as INPUT_CLASS,
  APPLY_LABEL,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
  idList,
} from '../applyUi';
import { AnswerLengthMeter, answerLength, useAnswerCharLimit } from './AnswerLengthMeter';

const CATEGORIES: { id: AnswerCategory; label: string; hue: JobsHue }[] = [
  { id: 'general', label: 'General', hue: 'indigo' },
  { id: 'work_auth', label: 'Work authorization', hue: 'sky' },
  { id: 'compensation', label: 'Compensation', hue: 'emerald' },
  { id: 'relocation', label: 'Relocation', hue: 'amber' },
  { id: 'motivation', label: 'Motivation / Why us', hue: 'fuchsia' },
  { id: 'eeo', label: 'EEO', hue: 'teal' },
];

const ANSWER_PAGE_SIZE = 10;

const CATEGORY_CHIP =
  'inline-flex h-6 items-center max-sm:h-10 max-sm:px-3 gap-1 rounded-md px-2 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const CHIP_ON = 'bg-[var(--jobs-muted-fill)] text-ink';
const CHIP_OFF = 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink';

type AnswerDraft = { category: AnswerCategory; question: string; answer: string };

/** Most favourites kept; the oldest drop off first. */
const FAVORITE_ANSWERS_MAX = 200;

/** Favourites first, each group in its loaded order. */
export function sortFavoritesFirst<T extends { id: string }>(
  items: readonly T[],
  favorites: ReadonlySet<string>,
): T[] {
  return [
    ...items.filter((item) => favorites.has(item.id)),
    ...items.filter((item) => !favorites.has(item.id)),
  ];
}

const ANSWER_STARTER_ITEMS: StarterPickerItem[] = answerStarters.map((starter) => ({
  id: starter.id,
  category: starter.sampleGroup ?? starter.category,
  title: starter.question,
  preview: starter.answer,
}));

function evaluateAnswerStarQuality(text: string): {
  hasContext: boolean;
  hasAction: boolean;
  hasMetric: boolean;
  score: number;
} {
  const trimmed = text.trim();
  const hasContext =
    /\b(when|at|during|while|faced|needed|challenge|goal|team|project|role)\b/i.test(trimmed);
  const hasAction =
    /\b(built|led|designed|migrated|reduced|launched|implemented|automated|created|architected|improved|resolved|owned|drove|delivered)\b/i.test(
      trimmed,
    );
  const hasMetric =
    /(\d+%|\$\d+|\b\d+x\b|\b\d+\s*(ms|seconds|minutes|hours|days|weeks|months|years|users|engineers|services|clients|requests)\b)/i.test(
      trimmed,
    );
  const score = Number(hasContext) + Number(hasAction) + Number(hasMetric);
  return { hasContext, hasAction, hasMetric, score };
}

/** Answer Library — reusable answers to common screening questions, with an AI "suggest" assist. */
export function AnswerLibraryPanel() {
  const signedIn = useSignedIn();
  const { push: toast } = useToast();
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [savedSearch, setSavedSearch] = useState('');
  const [loadedQuery, setLoadedQuery] = useState<{
    search: string;
    favorites?: string | undefined;
  }>({ search: '' });
  const [totals, setTotals] = useState<Partial<Record<AnswerCategory, number>>>({});
  const [stats, setStats] = useState({ coveredCategories: 0, defaultCount: 0 });
  const [nextOffsets, setNextOffsets] = useState<Partial<Record<AnswerCategory, number>>>({});
  const [searching, setSearching] = useState(false);
  const [loadingMoreCategory, setLoadingMoreCategory] = useState<AnswerCategory | null>(null);
  const requestVersion = useRef(0);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<AnswerCategory>('general');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const answerChoices = answerStarters.find((starter) => starter.question === question)?.choices;
  const formRevision = useRef(0);
  const [answerSourceVersion, setAnswerSourceVersion] = useState(0);
  const [suggesting, setSuggesting] = useState(false);
  const [enrichingFromResume, setEnrichingFromResume] = useState(false);
  const [inferredIds, setInferredIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [showStar, setShowStar] = useState(false);
  const [starValue, setStarValue] = useState<KitValue>({});
  const [listError, setListError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ title: string; message: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const editRevision = useRef(0);
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  /** Why the open edit could not save, shown under that answer rather than at the top. */
  const [editError, setEditError] = useState<string | null>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const editAnswerRef = useRef<HTMLTextAreaElement>(null);
  const answerWarningId = useId();
  const editWarningId = useId();
  const editErrorId = useId();
  const [categoryFilter, setCategoryFilter] = useState<'all' | AnswerCategory>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const { prefs: uiPrefs, update: updateUiPrefs } = useJobsUiPrefs();
  const favoriteIds = new Set(uiPrefs.favoriteAnswers);
  const favoriteCount = favoriteIds.size;
  const favorites = favoritesOnly ? uiPrefs.favoriteAnswers.join(',') : undefined;
  const latestQuery = useRef({ search: '', favorites });
  latestQuery.current = { search: savedSearch.trim(), favorites };
  const [charLimit, setCharLimit] = useAnswerCharLimit();
  const answerCounterId = useId();
  const editCounterId = useId();
  const questionRef = useRef<HTMLInputElement>(null);
  const resultsCurrent =
    savedSearch.trim() === loadedQuery.search && favorites === loadedQuery.favorites;
  const totalMatches = CATEGORIES.reduce((count, cat) => count + (totals[cat.id] ?? 0), 0);
  const { coveredCategories, defaultCount: defaultAnswerCount } = stats;
  const readinessPct = Math.round((coveredCategories / CATEGORIES.length) * 100);
  const editingAnswer = editingId ? answers.find((item) => item.id === editingId) : undefined;
  useUnsavedGuard(
    Boolean(question.trim() || answer.trim()) ||
      (editingAnswer !== undefined &&
        (editQuestion !== editingAnswer.question || editAnswer !== editingAnswer.answer)),
  );

  const loadFirstPage = useCallback(
    async (query: { search: string; favorites?: string | undefined }) => {
      const version = ++requestVersion.current;
      try {
        const page = await pageAnswers({ ...query, limit: ANSWER_PAGE_SIZE });
        if (version === requestVersion.current) {
          setAnswers(page.answers);
          setTotals(page.totals);
          if (page.stats) setStats(page.stats);
          setNextOffsets(
            Object.fromEntries(
              CATEGORIES.map((cat) => [
                cat.id,
                page.answers.filter((item) => item.category === cat.id).length,
              ]),
            ) as Partial<Record<AnswerCategory, number>>,
          );
          setLoadedQuery(query);
          setListError(null);
        }
      } catch (err) {
        if (version === requestVersion.current) {
          setListError(err instanceof Error ? err.message : 'Could not load your answers');
        }
      }
    },
    [],
  );

  const [auditRevision, setAuditRevision] = useState(0);
  const refresh = () => {
    setAuditRevision((v) => v + 1);
    return loadFirstPage(latestQuery.current);
  };

  const loadMore = async (category: AnswerCategory) => {
    if (loadingMoreCategory || searching || !resultsCurrent) return;
    const offset = nextOffsets[category] ?? 0;
    if (offset >= (totals[category] ?? 0)) return;
    const version = requestVersion.current;
    setLoadingMoreCategory(category);
    try {
      const page = await pageAnswers({
        ...loadedQuery,
        category,
        limit: ANSWER_PAGE_SIZE,
        offset,
      });
      if (version === requestVersion.current) {
        setAnswers((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...page.answers.filter((item) => !seen.has(item.id))];
        });
        setNextOffsets((previous) => ({
          ...previous,
          [category]: offset + page.answers.length,
        }));
        setTotals((previous) => ({
          ...previous,
          [category]: page.totals[category] ?? offset,
        }));
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load more answers');
      }
    } finally {
      setLoadingMoreCategory(null);
    }
  };

  useEffect(() => {
    if (!signedIn) {
      setAnswers([]);
      setTotals({});
      setNextOffsets({});
      setLoadedQuery({ search: '' });
      setStats({ coveredCategories: 0, defaultCount: 0 });
      setLoading(false);
      return;
    }
    let alive = true;
    const requestCounter = requestVersion;
    setSearching(true);
    const timer = window.setTimeout(
      () => {
        void loadFirstPage({ search: savedSearch.trim(), favorites }).finally(() => {
          if (alive) {
            setLoading(false);
            setSearching(false);
          }
        });
      },
      savedSearch ? 200 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
      requestCounter.current++;
    };
  }, [signedIn, savedSearch, favorites, loadFirstPage]);

  useEffect(() => {
    if (!signedIn) {
      setInferredIds(new Set());
      return;
    }
    if (typeof subscribeInferredAnswerIds !== 'function') return;
    return subscribeInferredAnswerIds((ids) => setInferredIds(ids));
  }, [signedIn]);

  const handleEnrichFromResume = async () => {
    if (enrichingFromResume || !signedIn) return;
    setEnrichingFromResume(true);
    setActionError(null);
    try {
      const { profile, enrichment } = await enrichAnswersFromResume();
      setInferredIds(getInferredAnswerIds(profile));
      await refresh();
      if (enrichment.answersCreated > 0) {
        toast(
          `Filled ${enrichment.answersCreated} starter ${enrichment.answersCreated === 1 ? 'answer' : 'answers'} from your parsed résumé (0 extra AI tokens).`,
          'good',
        );
      } else {
        toast(
          'Your answer library already covers every factual field from your latest résumé.',
          'info',
        );
      }
    } catch (err) {
      setActionError({
        title: 'Could not fill answers from résumé',
        message: err instanceof Error ? err.message : 'Try uploading a résumé first.',
      });
    } finally {
      setEnrichingFromResume(false);
    }
  };

  const changeAnswer = (next: string) => {
    formRevision.current += 1;
    setAnswer(next);
  };

  /** Replace the answer, offering Undo when that throws away text the user had. */
  const replaceAnswer = (next: string, message: string) => {
    const previous = answer;
    changeAnswer(next);
    setAnswerSourceVersion((version) => version + 1);
    if (previous.trim() && previous !== next) {
      toast(message, 'info', {
        label: 'Undo',
        onClick: () => {
          changeAnswer(previous);
          setAnswerSourceVersion((version) => version + 1);
        },
      });
    }
  };

  const restoreForm = (draft: AnswerDraft) => {
    formRevision.current += 1;
    setCategory(draft.category);
    setQuestion(draft.question);
    setAnswer(draft.answer);
    setAnswerSourceVersion((version) => version + 1);
  };

  /** Load a draft into the add form, offering Undo back to what was there. */
  const replaceForm = (next: AnswerDraft, message: string) => {
    const previous = { category, question, answer };
    if (
      previous.category === next.category &&
      previous.question === next.question &&
      previous.answer === next.answer
    )
      return;
    restoreForm(next);
    setFormError(null);
    toast(message, 'info', { label: 'Undo', onClick: () => restoreForm(previous) });
  };

  const duplicateAnswer = (a: Answer) => {
    replaceForm(
      { category: a.category, question: a.question, answer: a.answer },
      'Answer copied into the form. Edit it and add it as a variant.',
    );
    questionRef.current?.focus();
  };

  const toggleFavorite = (id: string) => {
    updateUiPrefs((prev) => ({
      ...prev,
      favoriteAnswers: prev.favoriteAnswers.includes(id)
        ? prev.favoriteAnswers.filter((item) => item !== id)
        : [...prev.favoriteAnswers, id].slice(-FAVORITE_ANSWERS_MAX),
    }));
  };

  const copyAnswer = (a: Answer) => {
    const failed = () => toast('Clipboard copy unavailable.', 'info');
    if (!navigator.clipboard?.writeText) {
      failed();
      return;
    }
    void navigator.clipboard
      .writeText(a.answer)
      .then(() => toast('Answer copied.', 'good'), failed);
  };

  const handleSuggest = async () => {
    if (suggesting || !question.trim()) return;
    setSuggesting(true);
    setFormError(null);
    setAiError(null);
    const version = formRevision.current;
    try {
      const draft = await suggestAnswer(question.trim());
      if (version !== formRevision.current) {
        setAiError('Your draft changed while AI was writing. Ask again for a new suggestion.');
        return;
      }
      if (draft) replaceAnswer(draft, 'Answer replaced with the AI suggestion.');
      else setAiError('No grounded answer is available. Enter your own answer or use a sample.');
    } catch (err) {
      if (version === formRevision.current) {
        setAiError(formatResumeAiError(err instanceof Error ? err.message : 'Suggestion failed'));
      }
    } finally {
      setSuggesting(false);
    }
  };

  const answerTooLong = overLimitMessage(answer, ANSWER_MAX_CHARS, 'answer');
  const editTooLong = overLimitMessage(editAnswer, ANSWER_MAX_CHARS, 'answer');

  const handleAdd = async () => {
    if (!question.trim()) return;
    if (!answer.trim()) {
      setFormError('Enter an answer before saving.');
      return;
    }
    const problem = answerTooLong ?? unfinishedTemplateMessage(answer);
    if (problem) {
      setFormError(problem);
      return;
    }
    setSaving(true);
    setFormError(null);
    const version = formRevision.current;
    try {
      await createAnswer({ category, question: question.trim(), answer: answer.trim() });
      if (version === formRevision.current) {
        formRevision.current += 1;
        setQuestion('');
        setAnswer('');
      }
      toast('Answer added to your library.', 'good');
      await refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDefault = async (a: Answer) => {
    setActionError(null);
    try {
      await updateAnswer(a.id, { isDefault: !a.isDefault });
      await refresh();
    } catch (err) {
      setActionError({
        title: 'Could not update the default answer',
        message: err instanceof Error ? err.message : 'Update failed',
      });
    }
  };

  const startEdit = (a: Answer) => {
    editRevision.current += 1;
    setEditError(null);
    setEditingId(a.id);
    setEditQuestion(a.question);
    setEditAnswer(a.answer);
  };

  const handleEditSave = async (id: string) => {
    if (savingEdit || !editQuestion.trim()) return;
    if (!editAnswer.trim()) {
      setEditError('Enter an answer before saving.');
      return;
    }
    const problem = editTooLong ?? unfinishedTemplateMessage(editAnswer);
    if (problem) {
      setEditError(problem);
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    const version = editRevision.current;
    try {
      await updateAnswer(id, { question: editQuestion.trim(), answer: editAnswer.trim() });
      if (version === editRevision.current) setEditingId(null);
      toast('Answer saved.', 'good');
      await refresh();
    } catch (err) {
      if (version === editRevision.current) {
        setEditError(err instanceof Error ? err.message : 'Could not save your changes.');
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeletingId(id);
    setActionError(null);
    try {
      await deleteAnswer(id);
      setAnswers((prev) => prev.filter((a) => a.id !== id));
      if (favoriteIds.has(id)) {
        updateUiPrefs((prev) => ({
          ...prev,
          favoriteAnswers: prev.favoriteAnswers.filter((favoriteID) => favoriteID !== id),
        }));
      }
      setConfirmDeleteId(null);
      await refresh();
    } catch (err) {
      setActionError({
        title: 'Could not delete the answer',
        message: err instanceof Error ? err.message : 'Delete failed',
      });
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  };

  if (loading) return <PanelLoading label="Loading answers" />;

  // The form folds to one "Add an answer" button once the library has answers;
  // a picked sample or a half-written answer keeps it open.
  const showComposer =
    composerOpen || answers.length === 0 || Boolean(question.trim()) || Boolean(answer.trim());

  const filteredEmpty =
    (answers.length > 0 || favoritesOnly) &&
    !answers.some(
      (item) =>
        (categoryFilter === 'all' || item.category === categoryFilter) &&
        (!favoritesOnly || favoriteIds.has(item.id)),
    );
  const textLinkClass =
    'rounded-sm font-medium text-ink2 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {listError && (
        <ApplyErrorNotice
          title="Could not load your answers"
          description={listError}
          onRetry={() => void refresh()}
        />
      )}
      {actionError && (
        <ApplyErrorNotice title={actionError.title} description={actionError.message} />
      )}
      <UnansweredQuestions onAnswered={() => void refresh()} />
      <AnswerAuditCard
        hasAnswers={answers.length > 0 || totalMatches > 0}
        revision={auditRevision}
        onFilterByQuestion={(prompt) => setSavedSearch(prompt.slice(0, 80))}
      />
      <div className="flex flex-col gap-2.5 border-b border-[var(--jobs-hairline)] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {showComposer ? (
            <p className="text-[length:var(--fs-xs)] font-semibold tracking-[-0.01em] text-ink">
              Add an answer
            </p>
          ) : (
            <button
              type="button"
              onClick={() => {
                setComposerOpen(true);
                requestAnimationFrame(() => questionRef.current?.focus());
              }}
              className={APPLY_BTN_SOFT}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add an answer
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {signedIn ? (
              <button
                type="button"
                onClick={() => void handleEnrichFromResume()}
                disabled={enrichingFromResume}
                title="Auto-fill blank starter answers (name, experience, degree, skills, summary) from your parsed résumé without spending extra AI tokens"
                className={APPLY_BTN_SOFT}
              >
                {enrichingFromResume ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <FileText className="h-3.5 w-3.5" aria-hidden />
                )}
                <span>{enrichingFromResume ? 'Filling…' : 'Fill from résumé'}</span>
              </button>
            ) : null}
            <StarterPicker
              label="Sample profile answers"
              libraryHref={templatesPath({ family: 'answer' })}
              items={ANSWER_STARTER_ITEMS}
              categories={answerStarterCategories}
              onUse={(id) => {
                const starter = answerStarters.find((item) => item.id === id);
                if (!starter) return;
                replaceForm(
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
                onChange={(e) => {
                  formRevision.current += 1;
                  setCategory(e.target.value as AnswerCategory);
                }}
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
                placeholder="Question (e.g. Why do you want to work here?)"
                value={question}
                onChange={(e) => {
                  formRevision.current += 1;
                  setQuestion(e.target.value);
                }}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className={APPLY_LABEL}>Answer</span>
              <button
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
                <ListChecks className="h-3.5 w-3.5" />
                {showStar ? 'Hide STAR helper' : 'STAR helper'}
              </button>
            </div>
            {showStar && (
              <div className="flex flex-col gap-3 border-y border-[var(--jobs-hairline)] py-3">
                <p className="text-[12px] text-ink3">{starKit.description}</p>
                <SectionKitEditor kit={starKit} value={starValue} onChange={setStarValue} />
                <button
                  type="button"
                  onClick={() => {
                    replaceAnswer(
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
                      replaceAnswer(event.target.value, 'Answer replaced with your choice.');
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
              placeholder="Your answer…"
              value={answer}
              onChange={(e) => changeAnswer(e.target.value)}
            />
            <AnswerLengthMeter
              id={answerCounterId}
              text={answer}
              limit={charLimit}
              onLimitChange={setCharLimit}
            />
            {answer.trim().length >= 16
              ? (() => {
                  const star = evaluateAnswerStarQuality(answer);
                  return (
                    <div
                      data-testid="answer-star-meter"
                      className="flex flex-wrap items-center gap-2 text-[11px] text-ink3"
                    >
                      <span className="font-semibold text-ink2">STAR signal ({star.score}/3):</span>
                      <span className={star.hasContext ? 'text-good' : 'text-ink3'}>
                        {star.hasContext ? '✓ Context' : '○ Add context'}
                      </span>
                      <span className={star.hasAction ? 'text-good' : 'text-ink3'}>
                        {star.hasAction ? '✓ Action verb' : '○ Add action verb'}
                      </span>
                      <span className={star.hasMetric ? 'text-good' : 'text-ink3'}>
                        {star.hasMetric ? '✓ Quantified metric' : '○ Add metric (%, $, time)'}
                      </span>
                    </div>
                  );
                })()
              : null}
            {answerTooLong ? (
              <p id={`${answerCounterId}-max`} className="text-[length:var(--fs-2xs)] text-bad">
                {answerTooLong}
              </p>
            ) : null}
            <TemplateFieldGuide key={answerSourceVersion} value={answer} onChange={changeAnswer} />
            <PlaceholderWarning
              id={answerWarningId}
              text={answer}
              textareaRef={answerRef}
              noun="answer"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSuggest()}
                disabled={suggesting || !question.trim()}
                className={APPLY_BTN_SECONDARY}
              >
                {suggesting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                Suggest with AI
              </button>
              <button
                type="button"
                onClick={() => void handleAdd()}
                disabled={
                  saving ||
                  !question.trim() ||
                  !answer.trim() ||
                  Boolean(answerTooLong) ||
                  hasLetterPlaceholders(answer)
                }
                className={cn(APPLY_BTN_PRIMARY, 'ml-auto')}
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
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
                      actions: (
                        <LearnLink
                          href={LEARN_LINKS.profileIntegrations()}
                          className="text-[length:var(--fs-xs)] font-medium text-accent hover:underline"
                        >
                          Open Profile integrations
                        </LearnLink>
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
      </div>

      {totalMatches > 0 || savedSearch || favoriteCount > 0 || favoritesOnly ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex h-7 shrink-0 items-center gap-2 pr-1 text-[12px] text-ink3"
            title={`Category coverage: ${coveredCategories}/${CATEGORIES.length} · ${defaultAnswerCount} default${defaultAnswerCount === 1 ? '' : 's'}`}
          >
            <span className="font-medium tabular-nums text-ink">
              {coveredCategories}/{CATEGORIES.length}
            </span>
            covered
            <span className="jobs-meter w-12" aria-hidden>
              <span style={{ width: `${readinessPct}%` }} />
            </span>
            <span className="tabular-nums" aria-hidden>
              {defaultAnswerCount}★
            </span>
            <span className="sr-only">
              {defaultAnswerCount} default{defaultAnswerCount === 1 ? '' : 's'}
            </span>
          </span>
          <label className="relative min-w-[10rem] flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
              aria-hidden
            />
            <input
              type="search"
              aria-label="Search saved answers"
              className={cn(INPUT_CLASS, 'h-7 pl-8')}
              placeholder="Find a saved answer"
              value={savedSearch}
              maxLength={120}
              onChange={(event) => setSavedSearch(event.target.value)}
            />
          </label>
          <span className="shrink-0 text-[12px] tabular-nums text-ink3">
            {resultsCurrent
              ? `${answers.length} of ${totalMatches}`
              : searching
                ? 'Searching…'
                : 'Search unavailable'}
          </span>
          <div
            role="group"
            aria-label="Filter answers by category"
            className="flex w-full flex-wrap items-center gap-1"
          >
            <button
              type="button"
              aria-pressed={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={cn(CATEGORY_CHIP, categoryFilter === 'all' ? CHIP_ON : CHIP_OFF)}
            >
              All
            </button>
            {favoriteCount > 0 || favoritesOnly ? (
              <button
                type="button"
                aria-pressed={favoritesOnly}
                onClick={() => setFavoritesOnly((on) => !on)}
                title="Only the answers you marked as favorites"
                className={cn(CATEGORY_CHIP, 'tabular-nums', favoritesOnly ? CHIP_ON : CHIP_OFF)}
              >
                <Heart
                  className="h-3 w-3"
                  aria-hidden
                  fill={favoritesOnly ? 'currentColor' : 'none'}
                />
                <span>Favorites</span>
                <span className="opacity-70">{favoriteCount}</span>
              </button>
            ) : null}
            {CATEGORIES.map((cat) => {
              const count = totals[cat.id] ?? 0;
              if (count === 0) return null;
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  data-hue={cat.hue}
                  onClick={() => setCategoryFilter(active ? 'all' : cat.id)}
                  className={cn(CATEGORY_CHIP, 'tabular-nums', active ? CHIP_ON : CHIP_OFF)}
                >
                  <span>{cat.label}</span>
                  <span className="opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {!resultsCurrent ? null : !favoritesOnly &&
        answers.length === 0 &&
        !savedSearch &&
        !listError ? (
        <JobsEmptyState
          inline
          art="record"
          title="No saved answers yet"
          hint="Answers you add above show here. Star one to put it in every kit."
        />
      ) : !favoritesOnly && answers.length === 0 ? (
        !listError ? (
          <p className="py-4 text-center text-[12px] text-ink3">
            No saved answers match your search.{' '}
            <button type="button" className={textLinkClass} onClick={() => setSavedSearch('')}>
              Clear search
            </button>
          </p>
        ) : null
      ) : filteredEmpty ? (
        <p role="status" className="py-4 text-center text-[12px] text-ink3">
          {favoritesOnly ? 'No favorite answers in this view.' : 'No answers in this category.'}{' '}
          <button
            type="button"
            className={textLinkClass}
            onClick={() => {
              setCategoryFilter('all');
              setFavoritesOnly(false);
            }}
          >
            Show all answers
          </button>
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {CATEGORIES.filter((cat) => categoryFilter === 'all' || categoryFilter === cat.id).map(
            (cat) => {
              const inCategory = answers.filter((a) => a.category === cat.id);
              const items = sortFavoritesFirst(
                favoritesOnly ? inCategory.filter((a) => favoriteIds.has(a.id)) : inCategory,
                favoriteIds,
              );
              if (items.length === 0) return null;
              const total = totals[cat.id] ?? items.length;
              return (
                <div key={cat.id} className="flex flex-col gap-1">
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
                    {cat.label}
                    <span className="tabular-nums">{total}</span>
                  </p>
                  <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-[var(--jobs-hairline)]">
                    {items.map((a) => (
                      <li key={a.id} className="py-2.5">
                        {editingId === a.id ? (
                          <div className="flex flex-col gap-2">
                            <input
                              aria-label="Screening question"
                              className={INPUT_CLASS}
                              placeholder="Question"
                              value={editQuestion}
                              onChange={(e) => {
                                editRevision.current += 1;
                                setEditQuestion(e.target.value);
                              }}
                            />
                            <textarea
                              ref={editAnswerRef}
                              aria-label="Answer"
                              aria-describedby={idList(
                                editCounterId,
                                hasLetterPlaceholders(editAnswer) && editWarningId,
                                editError && editErrorId,
                              )}
                              aria-invalid={editTooLong ? true : undefined}
                              value={editAnswer}
                              onChange={(e) => {
                                editRevision.current += 1;
                                setEditAnswer(e.target.value);
                              }}
                              rows={4}
                              autoFocus
                              placeholder="Your answer…"
                              className={cn(APPLY_TEXTAREA, 'resize-none')}
                            />
                            <AnswerLengthMeter
                              id={editCounterId}
                              text={editAnswer}
                              limit={charLimit}
                              onLimitChange={setCharLimit}
                            />
                            <PlaceholderWarning
                              id={editWarningId}
                              text={editAnswer}
                              textareaRef={editAnswerRef}
                              noun="answer"
                            />
                            {editError || editTooLong ? (
                              <p
                                id={editErrorId}
                                role="alert"
                                className="text-[length:var(--fs-2xs)] text-bad"
                              >
                                {editError ?? editTooLong}
                              </p>
                            ) : null}
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  editRevision.current += 1;
                                  setEditingId(null);
                                }}
                                className={APPLY_BTN_SECONDARY}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleEditSave(a.id)}
                                disabled={
                                  savingEdit ||
                                  !editQuestion.trim() ||
                                  !editAnswer.trim() ||
                                  Boolean(editTooLong) ||
                                  hasLetterPlaceholders(editAnswer)
                                }
                                className={APPLY_BTN_PRIMARY}
                              >
                                {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1 pt-1">
                                <p className="text-[length:var(--fs-xs)] font-medium leading-snug text-ink">
                                  {a.question}
                                </p>
                                {inferredIds.has(a.id) ? (
                                  <span
                                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2 py-0.5 text-[10px] font-medium text-ink3"
                                    title="Auto-filled from your parsed résumé — edit or remove anytime."
                                  >
                                    <Sparkles className="h-2.5 w-2.5 text-accent" aria-hidden />
                                    Inferred from résumé
                                  </span>
                                ) : null}
                              </div>
                              <div className="-mr-1 flex shrink-0 items-center">
                                <button
                                  type="button"
                                  onClick={() => copyAnswer(a)}
                                  aria-label="Copy answer"
                                  title="Copy the answer"
                                  className={APPLY_ICON_BTN}
                                >
                                  <Copy className="h-3.5 w-3.5" aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleFavorite(a.id)}
                                  aria-pressed={favoriteIds.has(a.id)}
                                  aria-label="Favorite answer"
                                  title={
                                    favoriteIds.has(a.id)
                                      ? 'Favorite — listed first. Click to unfavorite'
                                      : 'Favorite — keep it at the top'
                                  }
                                  className={cn(
                                    APPLY_ICON_BTN,
                                    favoriteIds.has(a.id) ? 'text-bad' : 'hover:text-bad',
                                  )}
                                >
                                  <Heart
                                    className="h-3.5 w-3.5"
                                    aria-hidden
                                    fill={favoriteIds.has(a.id) ? 'currentColor' : 'none'}
                                  />
                                </button>
                                {a.isDefault ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleDefault(a)}
                                    aria-label="Default answer — auto-included in kits"
                                    title="Default answer — auto-included in kits. Click to remove"
                                    className={cn(APPLY_ICON_BTN, 'text-warn')}
                                  >
                                    <Star className="h-3.5 w-3.5" aria-hidden fill="currentColor" />
                                  </button>
                                ) : null}
                                <MoreMenu label="More answer actions" iconOnly>
                                  {(close) => (
                                    <>
                                      <MenuItem
                                        icon={Pencil}
                                        label="Edit answer"
                                        close={close}
                                        onClick={() => startEdit(a)}
                                      />
                                      <MenuItem
                                        icon={a.isDefault ? StarOff : Star}
                                        label={a.isDefault ? 'Remove default' : 'Mark as default'}
                                        hint="Defaults are auto-included in every kit"
                                        close={close}
                                        onClick={() => void handleDefault(a)}
                                      />
                                      <MenuItem
                                        icon={CopyPlus}
                                        label="Duplicate answer"
                                        hint="Into the form as a new variant"
                                        close={close}
                                        // Runs after the menu hands focus back, so the form keeps it.
                                        opensDialog
                                        onClick={() => duplicateAnswer(a)}
                                      />
                                      <MenuItem
                                        icon={Trash2}
                                        label="Delete answer"
                                        disabled={deletingId !== null || confirmDeleteId === a.id}
                                        close={close}
                                        onClick={() => setConfirmDeleteId(a.id)}
                                      />
                                    </>
                                  )}
                                </MoreMenu>
                              </div>
                            </div>
                            {confirmDeleteId === a.id ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                <span className="min-w-0 flex-1 text-[12px] text-bad">
                                  Delete this answer? This can’t be undone.
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingId === a.id}
                                  onClick={() => void handleDelete(a.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-bad transition-colors hover:bg-[var(--jobs-muted-fill)] disabled:opacity-50"
                                >
                                  {deletingId === a.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                                  ) : null}
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === a.id}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink disabled:opacity-50"
                                >
                                  Keep
                                </button>
                              </div>
                            ) : null}
                            <p className="mt-1 line-clamp-4 whitespace-pre-line text-[length:var(--fs-xs)] leading-relaxed text-ink3">
                              {a.answer}
                            </p>
                            {answerLength(a.answer) > charLimit ? (
                              <span className="mt-1 inline-flex items-center gap-1.5 text-[12px] tabular-nums text-warn">
                                <span aria-hidden className="jobs-dot jobs-dot--warn" />
                                {answerLength(a.answer).toLocaleString()} chars · over{' '}
                                {charLimit.toLocaleString()}
                              </span>
                            ) : null}
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                  {(nextOffsets[cat.id] ?? inCategory.length) < total ? (
                    <button
                      type="button"
                      className={APPLY_BTN_SOFT}
                      disabled={loadingMoreCategory !== null || searching}
                      onClick={() => void loadMore(cat.id)}
                    >
                      {loadingMoreCategory === cat.id ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : null}
                      Load more {cat.label.toLowerCase()} answers
                    </button>
                  ) : inCategory.length < total ? (
                    <button type="button" className={APPLY_BTN_SOFT} onClick={() => void refresh()}>
                      Refresh {cat.label.toLowerCase()} answers
                    </button>
                  ) : null}
                </div>
              );
            },
          )}
        </div>
      )}
    </div>
  );
}
