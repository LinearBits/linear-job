import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuthOptional } from '@/platform/session/authContext';
import { getProfileIntegrations } from '@/platform/api/profileIntegrationsApi';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import type { HostedDraftAllowance, ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { useResumeAiRoute } from '@jobs/shell/resumes/studio/useStudioServices';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import { formatResumeAiError, isOpenAIKeyError } from '@jobs/shell/resumes/formatResumeAiError';
import type { LetterJob } from './coverLetterHelpers';
import { getCachedCandidateEnrichment } from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import {
  createCoverLetter,
  generateCoverLetter,
  getJobsFeatureState,
  refineCoverLetter,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { coverStarters, fillCoverStarter } from '../starterTemplates';
import { PanelLoading } from '../PanelLoading';
import { LETTER_MAX_CHARS, overLimitMessage } from '../applyLimits';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { useTemplateProfileName } from '../templates/useTemplateProfileName';
import { hasLetterPlaceholders } from './letterPlaceholders';
import {
  COVER_AI_ACCESS_ERROR,
  copyLetterText,
  formatCoverLetterAiError,
  letterFileName,
  letterJob,
} from './coverLetterHelpers';
import { useTrackedJobSearch } from './useTrackedJobSearch';
import { useCoverLetterLibrary } from './useCoverLetterLibrary';
import { useCoverLetterSheet } from './useCoverLetterSheet';
import { CoverLetterComposer, type CoverLetterGenerateBlocker } from './CoverLetterComposer';
import { SavedLettersList } from './SavedLettersList';
import { CoverLetterSheet } from './CoverLetterSheet';

export { letterFileName };

/** Cover Letters manager — AI generation from a resume + job, or manual entries. */
export function CoverLettersPanel({
  resumes,
  jobs,
  sourcesError = null,
  onRetrySources,
}: {
  resumes: ResumeSummary[];
  jobs: LetterJob[];
  /** The résumés or tracked jobs could not be read, so the pickers may be incomplete. */
  sourcesError?: string | null;
  onRetrySources?: () => void;
}) {
  const { push: toast } = useToast();
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const auth = useAuthOptional();
  const signedIn = useSignedIn();
  const connectAI = useJobsConnectAIOptional();

  const library = useCoverLetterLibrary(signedIn);
  const jobSearchState = useTrackedJobSearch(signedIn);
  const sheet = useCoverLetterSheet({
    letters: library.letters,
    setLetters: library.setLetters,
    refresh: async () => {
      await library.refresh();
    },
  });

  const [resumeId, setResumeId] = useState(() => resumes[0]?.id ?? '');
  useEffect(() => {
    if (!resumeId && resumes[0]) setResumeId(resumes[0].id);
  }, [resumeId, resumes]);
  const [selectedJob, setSelectedJob] = useState<LetterJob | null>(null);
  const [tone, setTone] = useState('professional');
  const [draft, setDraft] = useState('');
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const formRevision = useRef(0);
  const [draftSourceVersion, setDraftSourceVersion] = useState(0);
  const [refineInstruction, setRefineInstruction] = useState('');
  const [refining, setRefining] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { route: aiRoute } = useResumeAiRoute();
  const [remainingHostedDrafts, setRemainingHostedDrafts] = useState<HostedDraftAllowance | null>(
    null,
  );
  const hostedDrafts = aiRoute?.hostedDrafts
    ? (remainingHostedDrafts ?? aiRoute.hostedDrafts)
    : null;
  const generatingRef = useRef(false);
  const refiningRef = useRef(false);
  const savingRef = useRef(false);

  const aiMetaQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'cover-letter-ai-meta'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: async () => {
        const [featureState, integrations] = await Promise.all([
          getJobsFeatureState('ai_resume').catch(() => null),
          getProfileIntegrations().catch(() => null),
        ]);
        let personal: boolean | null = null;
        if (integrations?.ok) {
          const { ai, openai } = integrations.data;
          personal =
            Boolean(ai?.providers.some((provider) => provider.active && provider.configured)) ||
            (openai.configured && !ai?.providers.length);
        }
        return { aiAccess: featureState, hasPersonalAI: personal };
      },
    },
    queryClient,
  );
  const aiAccess = signedIn ? (aiMetaQuery.data?.aiAccess ?? null) : null;
  const hasPersonalAI = signedIn ? (aiMetaQuery.data?.hasPersonalAI ?? null) : null;
  const { refetch: refetchAiMeta } = aiMetaQuery;

  const aiLocked =
    (aiAccess === 'upgrade' || aiAccess === 'unavailable') && hasPersonalAI === false;
  const aiSetupError =
    error !== null && (error === COVER_AI_ACCESS_ERROR || isOpenAIKeyError(error));
  const visibleJobs = jobSearchState.jobSearch.trim() ? jobSearchState.matchedJobs : jobs;
  const jobOptions =
    selectedJob && !visibleJobs.some((job) => job.id === selectedJob.id)
      ? [selectedJob, ...visibleJobs]
      : visibleJobs;

  const jobId = selectedJob?.id ?? '';
  const pickedJob = jobOptions.find((job) => job.id === jobId);
  const postingId = pickedJob?.manual ? undefined : pickedJob?.id;
  const myName = useTemplateProfileName();
  const known = useMemo(
    () => ({ role: pickedJob?.title, company: pickedJob?.companyName, myName }),
    [myName, pickedJob?.companyName, pickedJob?.title],
  );

  useUnsavedGuard(Boolean(draft.trim()));

  useEffect(() => {
    if (!signedIn) return;
    const onAiChange = () => void refetchAiMeta();
    window.addEventListener('linearbits:ai-provider-changed', onAiChange);
    return () => {
      window.removeEventListener('linearbits:ai-provider-changed', onAiChange);
    };
  }, [signedIn, refetchAiMeta]);

  const changeDraft = (next: string) => {
    formRevision.current += 1;
    setDraft(next);
  };

  /** Replace the draft, offering Undo when that throws away text the user had. */
  const replaceDraft = (next: string, message: string, nextTone?: string) => {
    const previous = draft;
    const previousTone = tone;
    changeDraft(next);
    if (nextTone !== undefined) setTone(nextTone);
    setDraftSourceVersion((version) => version + 1);
    if ((previous.trim() && previous !== next) || (nextTone !== undefined && nextTone !== tone)) {
      toast(message, 'info', {
        label: 'Undo',
        onClick: () => {
          changeDraft(previous);
          if (nextTone !== undefined) setTone(previousTone);
          setDraftSourceVersion((version) => version + 1);
        },
      });
    }
  };

  const handleUseStarter = (id: string) => {
    const starter = coverStarters.find((item) => item.id === id);
    if (!starter) return;
    const cached = getCachedCandidateEnrichment(auth?.profile?.id, runtime);
    const candidate = cached
      ? {
          fullName: cached.fullName,
          location: cached.location,
          ...(cached.metadata?.currentTitle ? { currentTitle: cached.metadata.currentTitle } : {}),
          ...(cached.metadata?.topSkills ? { topSkills: cached.metadata.topSkills } : {}),
        }
      : undefined;
    replaceDraft(
      fillCoverStarter(starter, pickedJob, candidate),
      'Draft replaced with a sample letter.',
      starter.tone,
    );
    setError(null);
  };

  const handleGenerate = async (hosted = false) => {
    if (generatingRef.current || !resumeId || !postingId || (hosted ? !hostedDrafts : aiLocked))
      return;
    generatingRef.current = true;
    setGenerating(true);
    setError(null);
    const version = formRevision.current;
    try {
      const res = await generateCoverLetter({
        resumeId,
        jobId: postingId,
        tone,
        ...(hosted ? { hosted: true } : {}),
      });
      if (res.hostedDrafts) setRemainingHostedDrafts(res.hostedDrafts);
      if (version !== formRevision.current) {
        setError('Your letter changed while AI was writing. Your edits were kept. Generate again.');
        return;
      }
      replaceDraft(
        res.body,
        res.hasPlaceholders
          ? 'Draft replaced with the AI letter. Fill its placeholders before saving.'
          : 'Draft replaced with the AI letter.',
      );
    } catch (err) {
      if (version === formRevision.current) {
        const raw = err instanceof Error ? err.message : 'Generation failed';
        setError(hosted ? formatResumeAiError(raw) : formatCoverLetterAiError(raw));
        if (!hosted && isOpenAIKeyError(raw)) {
          connectAI?.openConnectAi({
            reason: 'Connect your LLM provider to generate cover letters on your own tokens.',
          });
        }
      }
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const handleRefine = async () => {
    // Guard re-entrancy here, not just on the button: Enter in the instruction
    // field calls this directly and would otherwise fire concurrent AI calls.
    if (refiningRef.current || refining || aiLocked || !draft.trim() || !refineInstruction.trim()) {
      return;
    }
    refiningRef.current = true;
    setRefining(true);
    setError(null);
    const version = formRevision.current;
    try {
      const res = await refineCoverLetter({
        text: draft.trim(),
        instruction: refineInstruction.trim(),
        tone,
      });
      if (version !== formRevision.current) {
        setError('Your letter changed while AI was refining. Your edits were kept. Refine again.');
        return;
      }
      replaceDraft(
        res.body,
        res.hasPlaceholders
          ? 'Draft replaced with the AI refinement. Fill its placeholders before saving.'
          : 'Draft replaced with the AI refinement.',
      );
      setRefineInstruction('');
    } catch (err) {
      if (version === formRevision.current) {
        const raw = err instanceof Error ? err.message : 'Refine failed';
        setError(formatCoverLetterAiError(raw));
        if (isOpenAIKeyError(raw)) {
          connectAI?.openConnectAi({
            reason: 'Connect your LLM provider to refine cover letters on your own tokens.',
          });
        }
      }
    } finally {
      refiningRef.current = false;
      setRefining(false);
    }
  };

  const draftTooLong = overLimitMessage(draft, LETTER_MAX_CHARS, 'letter');

  const handleSave = async () => {
    if (savingRef.current || saving || !draft.trim()) return;
    if (draftTooLong) {
      setError(draftTooLong);
      return;
    }
    if (hasLetterPlaceholders(draft)) {
      setError('Finish all template fields with your own facts before saving.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const version = formRevision.current;
    try {
      const job = pickedJob;
      await createCoverLetter({
        ...(postingId ? { jobId: postingId } : {}),
        ...(job?.title ? { jobTitle: job.title } : {}),
        ...(job?.companyName ? { jobCompany: job.companyName } : {}),
        title:
          (job && letterJob({ jobCompany: job.companyName, jobTitle: job.title })) ||
          'Cover letter',
        body: draft.trim(),
        tone,
      });
      if (version === formRevision.current) changeDraft('');
      toast('Cover letter saved.', 'good');
      await library.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const generateBlocker: CoverLetterGenerateBlocker = pickedJob?.manual
    ? 'manual'
    : aiLocked
      ? null
      : resumes.length === 0
        ? 'resume'
        : jobOptions.length === 0
          ? 'job'
          : !resumeId || !jobId
            ? 'pick'
            : null;

  if (library.loading) return <PanelLoading label="Loading cover letters" />;

  const copyLetter = (body: string) =>
    copyLetterText(body, (ok) =>
      toast(ok ? 'Cover letter copied.' : 'Clipboard copy unavailable.', ok ? 'good' : 'info'),
    );
  const draftFileTitle =
    (selectedJob &&
      letterJob({ jobCompany: selectedJob.companyName, jobTitle: selectedJob.title })) ||
    'cover-letter';

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)]">
      <CoverLetterComposer
        resumes={resumes}
        resumeId={resumeId}
        onResumeChange={(id) => {
          formRevision.current += 1;
          setResumeId(id);
        }}
        tone={tone}
        onToneChange={(nextTone) => {
          formRevision.current += 1;
          setTone(nextTone);
        }}
        jobId={jobId}
        jobOptions={jobOptions}
        onJobChange={(id) => {
          formRevision.current += 1;
          setSelectedJob(jobOptions.find((job) => job.id === id) ?? null);
        }}
        jobSearch={jobSearchState.jobSearch}
        onJobSearchChange={jobSearchState.onJobSearchChange}
        matchedJobsCount={jobSearchState.matchedJobs.length}
        jobSearchTotal={jobSearchState.jobSearchTotal}
        jobSearchOffset={jobSearchState.jobSearchOffset}
        jobSearchLoading={jobSearchState.jobSearchLoading}
        jobSearchLoadingMore={jobSearchState.jobSearchLoadingMore}
        jobSearchError={jobSearchState.jobSearchError}
        onLoadMoreOrRetryJobs={jobSearchState.loadMoreOrRetryJobs}
        sourcesError={sourcesError}
        onRetrySources={onRetrySources}
        hostedDrafts={hostedDrafts}
        aiAccess={aiAccess}
        hasPersonalAI={hasPersonalAI}
        aiLocked={aiLocked}
        aiSetupError={aiSetupError}
        generateBlocker={generateBlocker}
        generating={generating}
        saving={saving}
        refining={refining}
        error={error}
        draft={draft}
        draftRef={draftRef}
        draftSourceVersion={draftSourceVersion}
        draftTooLong={draftTooLong}
        draftFileTitle={draftFileTitle}
        known={known}
        refineInstruction={refineInstruction}
        onDraftChange={changeDraft}
        onReplaceDraft={replaceDraft}
        onUseStarter={handleUseStarter}
        onGenerate={(hosted) => void handleGenerate(hosted)}
        onRefineInstructionChange={(value) => {
          formRevision.current += 1;
          setRefineInstruction(value);
        }}
        onRefine={() => void handleRefine()}
        onCopyDraft={copyLetter}
        onSave={() => void handleSave()}
      />

      <SavedLettersList
        letters={library.letters}
        savedSearch={library.savedSearch}
        onSavedSearchChange={library.setSavedSearch}
        resultsCurrent={library.resultsCurrent}
        hasMoreLetters={library.hasMoreLetters}
        searching={library.searching}
        loadingMore={library.loadingMore}
        listError={library.listError}
        openLetterId={sheet.openLetterId}
        onRefresh={() => void library.refresh()}
        onLoadMore={() => void library.loadMore()}
        onSelectLetter={sheet.selectLetter}
        onWriteLetter={() => draftRef.current?.focus()}
      />

      {sheet.openLetter ? (
        <CoverLetterSheet
          openLetter={sheet.openLetter}
          editing={sheet.editingId === sheet.openLetter.id}
          editTitle={sheet.editTitle}
          editBody={sheet.editBody}
          editTone={sheet.editTone}
          editTooLong={sheet.editTooLong}
          editDirty={sheet.editDirty}
          savingEdit={sheet.savingEdit}
          confirmDelete={sheet.confirmDeleteId === sheet.openLetter.id}
          deletingCurrent={sheet.deletingId === sheet.openLetter.id}
          deletingAny={sheet.deletingId !== null}
          duplicatingAny={sheet.duplicatingId !== null}
          actionError={sheet.actionError}
          editTitleRef={sheet.editTitleRef}
          pagination={(() => {
            if (library.letters.length < 2) return undefined;
            const idx = library.letters.findIndex((l) => l.id === sheet.openLetter!.id);
            if (idx < 0) return undefined;
            return {
              currentIndex: idx,
              total: library.letters.length,
              onPrev: () => {
                const prev = library.letters[idx - 1];
                if (prev) sheet.selectLetter(prev.id);
              },
              onNext: () => {
                const next = library.letters[idx + 1];
                if (next) sheet.selectLetter(next.id);
              },
            };
          })()}
          onClose={sheet.closeLetter}
          onEditTitleChange={sheet.onEditTitleChange}
          onEditToneChange={sheet.onEditToneChange}
          onEditBodyChange={sheet.onEditBodyChange}
          onStartEdit={sheet.startEdit}
          onCancelEdit={sheet.cancelEdit}
          onSaveEdit={(id) => void sheet.handleEditSave(id)}
          onDuplicate={(letter) => void sheet.handleDuplicate(letter)}
          onCopy={copyLetter}
          onRequestDelete={sheet.setConfirmDeleteId}
          onCancelDelete={() => sheet.setConfirmDeleteId(null)}
          onConfirmDelete={(id) => void sheet.handleDelete(id)}
        />
      ) : null}
    </div>
  );
}
