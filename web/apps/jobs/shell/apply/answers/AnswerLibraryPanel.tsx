import { useRef, useState } from 'react';
import { useToast } from '@linearbits/shared/ui/toast';
import { formatResumeAiError, isOpenAIKeyError } from '@jobs/shell/resumes/formatResumeAiError';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import {
  createAnswer,
  deleteAnswer,
  enrichAnswersFromResume,
  suggestAnswer,
  updateAnswer,
  type Answer,
  type AnswerCategory,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { getInferredAnswerIds } from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { PanelLoading } from '../PanelLoading';
import { ANSWER_MAX_CHARS, overLimitMessage, unfinishedTemplateMessage } from '../applyLimits';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { ApplyErrorNotice } from '../applyUi';
import { UnansweredQuestions } from './UnansweredQuestions';
import { AnswerAuditCard } from './AnswerAuditCard';
import { useAnswerCharLimit } from './AnswerLengthMeter';
import { FAVORITE_ANSWERS_MAX, sortFavoritesFirst, type AnswerDraft } from './answerLibraryHelpers';
import { useAnswerLibraryData } from './useAnswerLibraryData';
import { AnswerComposer } from './AnswerComposer';
import { AnswerFilterBar } from './AnswerFilterBar';
import { AnswerListSection } from './AnswerListSection';

export { sortFavoritesFirst };

/** Answer Library — reusable answers to common screening questions, with an AI "suggest" assist. */
export function AnswerLibraryPanel() {
  const signedIn = useSignedIn();
  const { push: toast } = useToast();
  const connectAI = useJobsConnectAIOptional();
  const [categoryFilter, setCategoryFilter] = useState<'all' | AnswerCategory>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const { prefs: uiPrefs, update: updateUiPrefs } = useJobsUiPrefs();
  const favoriteIds = new Set(uiPrefs.favoriteAnswers);
  const favoriteCount = favoriteIds.size;
  const favorites = favoritesOnly ? uiPrefs.favoriteAnswers.join(',') : undefined;
  const [charLimit, setCharLimit] = useAnswerCharLimit();

  const data = useAnswerLibraryData(signedIn, favorites);

  const [category, setCategory] = useState<AnswerCategory>('general');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const formRevision = useRef(0);
  const [answerSourceVersion, setAnswerSourceVersion] = useState(0);
  const [suggesting, setSuggesting] = useState(false);
  const [enrichingFromResume, setEnrichingFromResume] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const defaultBusyRef = useRef(new Set<string>());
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
  const questionRef = useRef<HTMLInputElement>(null);

  const editingAnswer = editingId ? data.answers.find((item) => item.id === editingId) : undefined;
  const editDirty =
    editingAnswer !== undefined &&
    (editQuestion !== editingAnswer.question || editAnswer !== editingAnswer.answer);
  useUnsavedGuard(Boolean(question.trim() || answer.trim()) || editDirty);

  const handleEnrichFromResume = async () => {
    if (enrichingFromResume || !signedIn) return;
    setEnrichingFromResume(true);
    setActionError(null);
    try {
      const { profile, enrichment } = await enrichAnswersFromResume();
      data.setInferredIds(getInferredAnswerIds(profile));
      await data.refresh();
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
        const raw = err instanceof Error ? err.message : 'Suggestion failed';
        setAiError(formatResumeAiError(raw));
        if (isOpenAIKeyError(raw)) {
          connectAI?.openConnectAi({
            reason: 'Connect your LLM provider to suggest screening answers on your own tokens.',
          });
        }
      }
    } finally {
      setSuggesting(false);
    }
  };

  const answerTooLong = overLimitMessage(answer, ANSWER_MAX_CHARS, 'answer');
  const editTooLong = overLimitMessage(editAnswer, ANSWER_MAX_CHARS, 'answer');

  const handleAdd = async () => {
    if (savingRef.current || saving || !question.trim()) return;
    if (!answer.trim()) {
      setFormError('Enter an answer before saving.');
      return;
    }
    const problem = answerTooLong ?? unfinishedTemplateMessage(answer);
    if (problem) {
      setFormError(problem);
      return;
    }
    savingRef.current = true;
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
      await data.refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDefault = async (a: Answer) => {
    if (defaultBusyRef.current.has(a.id)) return;
    defaultBusyRef.current.add(a.id);
    setActionError(null);
    try {
      await updateAnswer(a.id, { isDefault: !a.isDefault });
      await data.refresh();
    } catch (err) {
      setActionError({
        title: 'Could not update the default answer',
        message: err instanceof Error ? err.message : 'Update failed',
      });
    } finally {
      defaultBusyRef.current.delete(a.id);
    }
  };

  const startEdit = (a: Answer) => {
    if (editingId === a.id) return;
    const open = () => {
      editRevision.current += 1;
      setEditError(null);
      setEditingId(a.id);
      setEditQuestion(a.question);
      setEditAnswer(a.answer);
    };
    if (editDirty) leaveUnsaved(open);
    else open();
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
      await data.refresh();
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
      data.setAnswers((prev) => prev.filter((a) => a.id !== id));
      if (favoriteIds.has(id)) {
        updateUiPrefs((prev) => ({
          ...prev,
          favoriteAnswers: prev.favoriteAnswers.filter((favoriteID) => favoriteID !== id),
        }));
      }
      setConfirmDeleteId(null);
      await data.refresh();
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

  if (data.loading) return <PanelLoading label="Loading answers" />;

  // The form folds to one "Add an answer" button once the library has answers;
  // a picked sample or a half-written answer keeps it open.
  const showComposer =
    composerOpen || data.answers.length === 0 || Boolean(question.trim()) || Boolean(answer.trim());

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {data.listError && (
        <ApplyErrorNotice
          title="Could not load your answers"
          description={data.listError}
          onRetry={() => void data.refresh()}
        />
      )}
      {actionError && (
        <ApplyErrorNotice title={actionError.title} description={actionError.message} />
      )}
      <UnansweredQuestions onAnswered={() => void data.refresh()} />
      <AnswerAuditCard
        hasAnswers={data.answers.length > 0 || data.totalMatches > 0}
        revision={data.auditRevision}
        onFilterByQuestion={(prompt) => data.setSavedSearch(prompt.slice(0, 80))}
      />
      <AnswerComposer
        signedIn={signedIn}
        showComposer={showComposer}
        category={category}
        question={question}
        answer={answer}
        answerSourceVersion={answerSourceVersion}
        answerTooLong={answerTooLong}
        charLimit={charLimit}
        onCharLimitChange={setCharLimit}
        enrichingFromResume={enrichingFromResume}
        suggesting={suggesting}
        saving={saving}
        aiError={aiError}
        formError={formError}
        questionRef={questionRef}
        onOpenComposer={() => setComposerOpen(true)}
        onEnrichFromResume={() => void handleEnrichFromResume()}
        onCategoryChange={(nextCategory) => {
          formRevision.current += 1;
          setCategory(nextCategory);
        }}
        onQuestionChange={(nextQuestion) => {
          formRevision.current += 1;
          setQuestion(nextQuestion);
        }}
        onAnswerChange={changeAnswer}
        onReplaceAnswer={replaceAnswer}
        onReplaceForm={replaceForm}
        onSuggest={() => void handleSuggest()}
        onAdd={() => void handleAdd()}
      />
      <AnswerFilterBar
        coveredCategories={data.stats.coveredCategories}
        defaultAnswerCount={data.stats.defaultCount}
        savedSearch={data.savedSearch}
        onSavedSearchChange={data.setSavedSearch}
        resultsCurrent={data.resultsCurrent}
        loadedCount={data.answers.length}
        totalMatches={data.totalMatches}
        searching={data.searching}
        totals={data.totals}
        categoryFilter={categoryFilter}
        onCategoryFilterChange={setCategoryFilter}
        favoritesOnly={favoritesOnly}
        onToggleFavoritesOnly={() => setFavoritesOnly((on) => !on)}
        favoriteCount={favoriteCount}
      />
      <AnswerListSection
        resultsCurrent={data.resultsCurrent}
        favoritesOnly={favoritesOnly}
        answers={data.answers}
        savedSearch={data.savedSearch}
        listError={data.listError}
        categoryFilter={categoryFilter}
        favoriteIds={favoriteIds}
        totals={data.totals}
        nextOffsets={data.nextOffsets}
        inferredIds={data.inferredIds}
        charLimit={charLimit}
        onCharLimitChange={setCharLimit}
        editingId={editingId}
        editQuestion={editQuestion}
        editAnswer={editAnswer}
        editTooLong={editTooLong}
        editError={editError}
        savingEdit={savingEdit}
        confirmDeleteId={confirmDeleteId}
        deletingId={deletingId}
        loadingMoreCategory={data.loadingMoreCategory}
        searching={data.searching}
        onClearSearch={() => data.setSavedSearch('')}
        onResetFilters={() => {
          setCategoryFilter('all');
          setFavoritesOnly(false);
        }}
        onEditQuestionChange={(value) => {
          editRevision.current += 1;
          setEditQuestion(value);
        }}
        onEditAnswerChange={(value) => {
          editRevision.current += 1;
          setEditAnswer(value);
        }}
        onCancelEdit={() => {
          editRevision.current += 1;
          setEditingId(null);
        }}
        onSaveEdit={(id) => void handleEditSave(id)}
        onCopyAnswer={copyAnswer}
        onToggleFavorite={toggleFavorite}
        onToggleDefault={(a) => void handleDefault(a)}
        onStartEdit={startEdit}
        onDuplicateAnswer={duplicateAnswer}
        onRequestDelete={setConfirmDeleteId}
        onCancelDelete={() => setConfirmDeleteId(null)}
        onConfirmDelete={(id) => void handleDelete(id)}
        onLoadMore={(cat) => void data.loadMore(cat)}
        onRefresh={() => void data.refresh()}
      />
    </div>
  );
}
