import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { useAuthOptional } from '@/platform/session/authContext';
import { Link } from 'react-router-dom';
import { ApplyCard } from '../ApplyCard';
import { StarterPicker, type StarterPickerItem } from '../StarterPicker';
import { TemplateFieldGuide } from '../TemplateFieldGuide';
import { coverStarterCategories, coverStarters, fillCoverStarter } from '../starterTemplates';
import { getCachedCandidateEnrichment } from '@jobs/shell/hub/auto-apply/inferredAnswerStore';
import { hasLetterPlaceholders } from './letterPlaceholders';
import { PanelLoading } from '../PanelLoading';
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  FileText,
  Files,
  ListChecks,
  Loader2,
  PenLine,
  Pencil,
  Save,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { formatShortDate } from '@jobs/lib/format';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import type { HostedDraftAllowance, ResumeSummary } from '@jobs/shell/resumes/data/resumesApi';
import { useResumeAiRoute } from '@jobs/shell/resumes/studio/useStudioServices';
import {
  COVER_LETTER_TONES,
  createCoverLetter,
  getJobsFeatureState,
  deleteCoverLetter,
  generateCoverLetter,
  pageCoverLetters,
  refineCoverLetter,
  updateCoverLetter,
  type CoverLetter,
  type JobsFeatureState,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { guardUnsavedLinkClick } from '@jobs/hooks/useUnsavedEdits';
import { LETTER_MAX_CHARS, overLimitMessage } from '../applyLimits';
import { useUnsavedGuard } from '../useUnsavedGuard';
import { listApplicationsStrict, type JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import {
  formatResumeAiError,
  isOpenAIKeyError,
  isUpgradeError,
} from '@jobs/shell/resumes/formatResumeAiError';
import { pagePath } from '@/lib/navigation/appRoute';
import { getProfileIntegrations } from '@/platform/api/profileIntegrationsApi';
import { useToast } from '@linearbits/shared/ui/toast';
import { ProLockBadge } from '@linearbits/design/components/ProLockBadge';
import { JOBS_PATHS, templatesPath } from '@jobs/jobsPaths';
import { LearnLink } from '@jobs/shell/components/LearnLink';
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
  APPLY_LABEL,
  APPLY_TEXTAREA,
  ApplyErrorNotice,
  ApplyField,
  idList,
} from '../applyUi';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { LetterStats, PlaceholderWarning } from './LetterFeedback';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

function toneLabel(tone: string): string {
  return COVER_LETTER_TONES.find((t) => t.value === tone)?.label ?? tone;
}

const LETTER_PAGE_SIZE = 12;
const JOB_SEARCH_PAGE_SIZE = 100;
const COVER_AI_ACCESS_ERROR = 'Connect an AI key in Settings, or choose a plan with platform AI.';
/** AI keys live in Jobs settings — AI Apply is a Pro page and would dead-end a free account. */
const AI_KEYS_PATH = `${JOBS_PATHS.settings}#ai-keys`;

function formatCoverLetterAiError(error: string): string {
  return isUpgradeError(error) ? COVER_AI_ACCESS_ERROR : formatResumeAiError(error);
}

const COVER_STARTER_ITEMS: StarterPickerItem[] = coverStarters.map((starter) => ({
  id: starter.id,
  category: starter.category,
  title: starter.title,
  subtitle: starter.description,
  preview: starter.body,
}));

const QUICK_REFINE_PROMPTS = [
  { label: 'Shorter (~180w)', instruction: 'Trim to around 180 words without losing specifics' },
  { label: 'Impact-led', instruction: 'Lead with measurable achievements and concrete impact' },
  {
    label: 'Warmer opening',
    instruction: 'Make the opening paragraph warmer and more conversational',
  },
] as const;

function copyLetterText(text: string, onDone: (ok: boolean) => void) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(
      () => onDone(true),
      () => onDone(false),
    );
  } else {
    onDone(false);
  }
}

/** A file name from a letter title, keeping letters in any script ("Café — Ingénieure"). */
export function letterFileName(title: string): string {
  const slug = title
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${slug || 'cover-letter'}.txt`;
}

function downloadLetterTxt(title: string, body: string) {
  try {
    triggerDownload(new Blob([body], { type: 'text/plain;charset=utf-8' }), letterFileName(title));
  } catch {
    // Ignore blob creation failures in restricted environments
  }
}

function downloadLetterMd(title: string, body: string) {
  try {
    const md = `# ${title.trim() || 'Cover Letter'}\n\n${body.trim()}\n`;
    triggerDownload(
      new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      letterFileName(title).replace(/\.txt$/, '.md'),
    );
  } catch {
    // Ignore blob creation failures in restricted environments
  }
}

const COVER_CLICHE_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: '“To whom it may concern”', regex: /to whom it may concern/i },
  { label: '“I am writing to apply”', regex: /i am writing to (apply|express my interest)/i },
  { label: '“Think outside the box”', regex: /think outside the box/i },
  { label: '“Hard worker / team player”', regex: /\b(hard worker|passionate team player)\b/i },
  { label: '“Synergy / go-getter”', regex: /\b(synergy|go-getter)\b/i },
];

function scanCoverLetterCliches(text: string): string[] {
  return COVER_CLICHE_PATTERNS.filter((item) => item.regex.test(text)).map((item) => item.label);
}

/** Cover Letters manager — AI generation from a resume + job, or manual entries. */
/** The job a letter was written for, e.g. "Acme — Backend Engineer". */
function letterJob(letter: Pick<CoverLetter, 'jobCompany' | 'jobTitle'>): string {
  return [letter.jobCompany?.trim(), letter.jobTitle?.trim()].filter(Boolean).join(' — ');
}

/** A saved title, else the job it targets — never "undefined — undefined". */
function letterTitle(letter: CoverLetter): string {
  return letter.title?.trim() || letterJob(letter) || 'Untitled letter';
}

/** Tone · job (when the title doesn't already say it) · AI · date, without empty parts. */
function letterMeta(letter: CoverLetter): string {
  const job = letterJob(letter);
  return [
    toneLabel(letter.tone),
    job && job !== letterTitle(letter) ? job : '',
    letter.source === 'ai' ? 'AI draft' : '',
    formatShortDate(letter.updatedAt, { empty: '', invalid: '' }),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function CoverLettersPanel({
  resumes,
  jobs,
  sourcesError = null,
  onRetrySources,
}: {
  resumes: ResumeSummary[];
  jobs: JobSummary[];
  /** The résumés or tracked jobs could not be read, so the pickers may be incomplete. */
  sourcesError?: string | null;
  onRetrySources?: () => void;
}) {
  const { push: toast } = useToast();
  const auth = useAuthOptional();
  const generateHintId = useId();
  const jobSelectId = useId();
  const jobSearchId = useId();
  const savedHeadingId = useId();
  const draftWarningId = useId();
  const editWarningId = useId();
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const editBodyRef = useRef<HTMLTextAreaElement>(null);
  const editTitleRef = useRef<HTMLInputElement>(null);
  /** The saved letter open in the side sheet. */
  const [openLetterId, setOpenLetterId] = useState<string | null>(null);
  const [letters, setLetters] = useState<CoverLetter[]>([]);
  const [savedSearch, setSavedSearch] = useState('');
  const [loadedSearch, setLoadedSearch] = useState('');
  const [hasMoreLetters, setHasMoreLetters] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestVersion = useRef(0);
  const [loading, setLoading] = useState(true);
  const [resumeId, setResumeId] = useState(() => resumes[0]?.id ?? '');
  useEffect(() => {
    if (!resumeId && resumes[0]) setResumeId(resumes[0].id);
  }, [resumeId, resumes]);
  const [jobId, setJobId] = useState('');
  const [selectedJob, setSelectedJob] = useState<JobSummary | null>(null);
  const [jobSearch, setJobSearch] = useState('');
  const [matchedJobs, setMatchedJobs] = useState<JobSummary[]>([]);
  const [jobSearchTotal, setJobSearchTotal] = useState(0);
  const [jobSearchOffset, setJobSearchOffset] = useState(0);
  const [jobSearchLoading, setJobSearchLoading] = useState(false);
  const [jobSearchLoadingMore, setJobSearchLoadingMore] = useState(false);
  const [jobSearchError, setJobSearchError] = useState(false);
  const [jobSearchAttempt, setJobSearchAttempt] = useState(0);
  const jobSearchVersion = useRef(0);
  const [tone, setTone] = useState('professional');
  const [draft, setDraft] = useState('');
  const formRevision = useRef(0);
  const [draftSourceVersion, setDraftSourceVersion] = useState(0);
  const [showKit, setShowKit] = useState(false);
  const [kitValue, setKitValue] = useState<KitValue>({});
  const [refineInstruction, setRefineInstruction] = useState('');
  const [refining, setRefining] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ title: string; message: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editRevision = useRef(0);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editTone, setEditTone] = useState('professional');
  const [savingEdit, setSavingEdit] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const revealLetterId = useRef<string | null>(null);
  const signedIn = useSignedIn();
  const [aiAccess, setAiAccess] = useState<JobsFeatureState | null>(null);
  const [hasPersonalAI, setHasPersonalAI] = useState<boolean | null>(null);
  const { route: aiRoute } = useResumeAiRoute();
  const [remainingHostedDrafts, setRemainingHostedDrafts] = useState<HostedDraftAllowance | null>(
    null,
  );
  const hostedDrafts = aiRoute?.hostedDrafts
    ? (remainingHostedDrafts ?? aiRoute.hostedDrafts)
    : null;
  const generatingRef = useRef(false);
  const aiLocked =
    (aiAccess === 'upgrade' || aiAccess === 'unavailable') && hasPersonalAI === false;
  const aiSetupError =
    error !== null && (error === COVER_AI_ACCESS_ERROR || isOpenAIKeyError(error));
  const resultsCurrent = savedSearch.trim() === loadedSearch;
  const visibleJobs = jobSearch.trim() ? matchedJobs : jobs;
  const jobOptions =
    selectedJob && !visibleJobs.some((job) => job.id === selectedJob.id)
      ? [selectedJob, ...visibleJobs]
      : visibleJobs;
  const editingLetter = editingId ? letters.find((letter) => letter.id === editingId) : undefined;
  useUnsavedGuard(
    Boolean(draft.trim()) ||
      (editingLetter !== undefined &&
        (editTitle !== editingLetter.title ||
          editBody !== editingLetter.body ||
          editTone !== editingLetter.tone)),
  );

  useEffect(() => {
    const version = ++jobSearchVersion.current;
    const search = jobSearch.trim();
    if (!signedIn || !search) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void listApplicationsStrict({ limit: JOB_SEARCH_PAGE_SIZE, offset: 0, search })
        .then((page) => {
          if (!alive || version !== jobSearchVersion.current) return;
          const seen = new Set<string>();
          setMatchedJobs(
            page.applications.flatMap((app) => {
              if (!app.job || seen.has(app.job.id)) return [];
              seen.add(app.job.id);
              return [app.job];
            }),
          );
          setJobSearchTotal(page.total);
          setJobSearchOffset(page.applications.length);
          setJobSearchError(false);
        })
        .catch(() => {
          if (alive && version === jobSearchVersion.current) setJobSearchError(true);
        })
        .finally(() => {
          if (alive && version === jobSearchVersion.current) setJobSearchLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [signedIn, jobSearch, jobSearchAttempt]);

  const loadMoreJobs = async () => {
    if (jobSearchLoading || jobSearchLoadingMore || jobSearchOffset >= jobSearchTotal) return;
    const version = jobSearchVersion.current;
    setJobSearchLoadingMore(true);
    setJobSearchError(false);
    try {
      const page = await listApplicationsStrict({
        limit: JOB_SEARCH_PAGE_SIZE,
        offset: jobSearchOffset,
        search: jobSearch.trim(),
      });
      if (version !== jobSearchVersion.current) return;
      setMatchedJobs((previous) => {
        const seen = new Set(previous.map((job) => job.id));
        return [
          ...previous,
          ...page.applications.flatMap((app) => {
            if (!app.job || seen.has(app.job.id)) return [];
            seen.add(app.job.id);
            return [app.job];
          }),
        ];
      });
      setJobSearchTotal(page.total);
      setJobSearchOffset(
        page.applications.length === 0 ? page.total : jobSearchOffset + page.applications.length,
      );
      setJobSearchError(false);
    } catch {
      if (version === jobSearchVersion.current) setJobSearchError(true);
    } finally {
      if (version === jobSearchVersion.current) setJobSearchLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    void getJobsFeatureState('ai_resume').then((state) => {
      if (alive) setAiAccess(state);
    });
    void getProfileIntegrations().then((result) => {
      if (!alive || !result.ok) return;
      const { ai, openai } = result.data;
      setHasPersonalAI(
        Boolean(ai?.providers.some((provider) => provider.active && provider.configured)) ||
          (openai.configured && !ai?.providers.length),
      );
    });
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const loadFirstPage = useCallback(async (search: string) => {
    const version = ++requestVersion.current;
    try {
      const page = await pageCoverLetters({ search, limit: LETTER_PAGE_SIZE });
      if (version === requestVersion.current) {
        setLetters(page.coverLetters);
        setHasMoreLetters(page.hasMore);
        setNextOffset(page.coverLetters.length);
        setLoadedSearch(search);
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load cover letters');
      }
    }
  }, []);

  const refresh = () => loadFirstPage(savedSearch.trim());

  const loadMore = async () => {
    if (loadingMore || searching || !hasMoreLetters || !resultsCurrent) return;
    const version = requestVersion.current;
    setLoadingMore(true);
    try {
      const page = await pageCoverLetters({
        search: loadedSearch,
        limit: LETTER_PAGE_SIZE,
        offset: nextOffset,
      });
      if (version === requestVersion.current) {
        setLetters((previous) => {
          const seen = new Set(previous.map((letter) => letter.id));
          return [...previous, ...page.coverLetters.filter((letter) => !seen.has(letter.id))];
        });
        setNextOffset((offset) => offset + page.coverLetters.length);
        setHasMoreLetters(page.hasMore);
        setListError(null);
      }
    } catch (err) {
      if (version === requestVersion.current) {
        setListError(err instanceof Error ? err.message : 'Could not load more cover letters');
      }
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!signedIn) {
      setLetters([]);
      setHasMoreLetters(false);
      setNextOffset(0);
      setLoadedSearch('');
      setLoading(false);
      return;
    }
    let alive = true;
    const requestCounter = requestVersion;
    setSearching(true);
    const timer = window.setTimeout(
      () => {
        void loadFirstPage(savedSearch.trim()).finally(() => {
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
  }, [signedIn, savedSearch, loadFirstPage]);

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

  const handleGenerate = async (hosted = false) => {
    if (generatingRef.current || !resumeId || !jobId || (hosted ? !hostedDrafts : aiLocked)) return;
    generatingRef.current = true;
    setGenerating(true);
    setError(null);
    const version = formRevision.current;
    try {
      const res = await generateCoverLetter({
        resumeId,
        jobId,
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
      }
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const handleRefine = async () => {
    // Guard re-entrancy here, not just on the button: Enter in the instruction
    // field calls this directly and would otherwise fire concurrent AI calls.
    if (refining || aiLocked || !draft.trim() || !refineInstruction.trim()) return;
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
      }
    } finally {
      setRefining(false);
    }
  };

  // A duplicate opens in the sheet with its title selected, ready to rename.
  useEffect(() => {
    if (!editingId || revealLetterId.current !== editingId) return;
    revealLetterId.current = null;
    editTitleRef.current?.focus();
    editTitleRef.current?.select();
  }, [editingId]);

  const draftTooLong = overLimitMessage(draft, LETTER_MAX_CHARS, 'letter');
  const editTooLong = overLimitMessage(editBody, LETTER_MAX_CHARS, 'letter');

  const handleSave = async () => {
    if (!draft.trim()) return;
    if (draftTooLong) {
      setError(draftTooLong);
      return;
    }
    if (hasLetterPlaceholders(draft)) {
      setError('Finish all template fields with your own facts before saving.');
      return;
    }
    setSaving(true);
    setError(null);
    const version = formRevision.current;
    try {
      const job = jobOptions.find((j) => j.id === jobId);
      await createCoverLetter({
        ...(jobId ? { jobId } : {}),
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
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (letter: CoverLetter) => {
    editRevision.current += 1;
    setEditingId(letter.id);
    setEditTitle(letter.title);
    setEditBody(letter.body);
    setEditTone(letter.tone);
  };

  const handleEditSave = async (id: string) => {
    if (savingEdit || !editBody.trim() || editTooLong) return;
    if (hasLetterPlaceholders(editBody)) {
      setActionError({
        title: 'Finish the letter first',
        message: 'Finish all template fields before saving.',
      });
      return;
    }
    setSavingEdit(true);
    setActionError(null);
    const version = editRevision.current;
    try {
      await updateCoverLetter(id, {
        title: editTitle.trim(),
        body: editBody.trim(),
        tone: editTone,
      });
      if (version === editRevision.current) setEditingId(null);
      toast('Cover letter updated.', 'good');
      await refresh();
    } catch (err) {
      if (version === editRevision.current)
        reportActionError('Could not save your changes', err, 'Update failed');
    } finally {
      setSavingEdit(false);
    }
  };

  const reportActionError = (title: string, err: unknown, fallback: string) =>
    setActionError({ title, message: err instanceof Error ? err.message : fallback });

  const handleDuplicate = async (letter: CoverLetter) => {
    if (duplicatingId) return;
    setDuplicatingId(letter.id);
    setActionError(null);
    try {
      const copy = await createCoverLetter({
        ...(letter.jobId ? { jobId: letter.jobId } : {}),
        ...(letter.jobTitle ? { jobTitle: letter.jobTitle } : {}),
        ...(letter.jobCompany ? { jobCompany: letter.jobCompany } : {}),
        title: `${letterTitle(letter)} (copy)`,
        body: letter.body,
        tone: letter.tone,
      });
      revealLetterId.current = copy.id;
      setLetters((prev) => [copy, ...prev.filter((l) => l.id !== copy.id)]);
      setOpenLetterId(copy.id);
      startEdit(copy);
      toast('Letter duplicated. Rename it and make your changes.', 'good');
      await refresh();
    } catch (err) {
      reportActionError('Could not duplicate the cover letter', err, 'Duplicate failed');
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeletingId(id);
    setActionError(null);
    try {
      await deleteCoverLetter(id);
      setLetters((prev) => prev.filter((l) => l.id !== id));
      setConfirmDeleteId(null);
      setOpenLetterId((current) => (current === id ? null : current));
      await refresh();
    } catch (err) {
      reportActionError('Could not delete the cover letter', err, 'Delete failed');
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  };

  const generateBlocker = aiLocked
    ? null
    : resumes.length === 0
      ? 'resume'
      : jobs.length === 0
        ? 'job'
        : !resumeId || !jobId
          ? 'pick'
          : null;

  if (loading) return <PanelLoading label="Loading cover letters" />;

  const openLetter = openLetterId ? letters.find((l) => l.id === openLetterId) : undefined;
  const editDirty =
    editingLetter !== undefined &&
    (editTitle !== editingLetter.title ||
      editBody !== editingLetter.body ||
      editTone !== editingLetter.tone);
  const closeLetter = async () => {
    if (
      editDirty &&
      !(await requestConfirm({
        title: 'Discard changes?',
        body: 'Discard your changes to this letter?',
        confirmLabel: 'Discard',
      }))
    )
      return;
    editRevision.current += 1;
    setEditingId(null);
    setConfirmDeleteId(null);
    setActionError(null);
    setOpenLetterId(null);
  };
  const copyLetter = (body: string) =>
    copyLetterText(body, (ok) =>
      toast(ok ? 'Cover letter copied.' : 'Clipboard copy unavailable.', ok ? 'good' : 'info'),
    );
  const draftFileTitle =
    (selectedJob &&
      letterJob({ jobCompany: selectedJob.companyName, jobTitle: selectedJob.title })) ||
    'cover-letter';
  const aiHint = hasPersonalAI ? (
    'Uses your active AI provider, or write your own below.'
  ) : aiAccess === 'unavailable' ? (
    <>
      <Link
        to={AI_KEYS_PATH}
        onClick={guardUnsavedLinkClick}
        className="font-medium text-accent hover:underline"
      >
        Connect an AI key
      </Link>{' '}
      to generate letters, or write one below.
    </>
  ) : aiAccess === 'upgrade' ? (
    <>
      <Link
        to={AI_KEYS_PATH}
        onClick={guardUnsavedLinkClick}
        className="font-medium text-accent hover:underline"
      >
        Connect an AI key
      </Link>{' '}
      or choose a plan with platform AI.{' '}
      <LearnLink href={pagePath('pricing')} className="font-medium text-accent hover:underline">
        See plans
      </LearnLink>
    </>
  ) : (
    'Uses your AI key, or platform AI when available. You can also write one below.'
  );

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)]">
      <ApplyCard
        title="New cover letter"
        icon={PenLine}
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowKit((v) => !v)}
              aria-expanded={showKit}
              className={APPLY_BTN_SOFT}
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden />
              {showKit ? 'Hide guided sections' : 'Guided sections'}
            </button>
            <StarterPicker
              label="Sample cover letters"
              libraryHref={templatesPath({ family: 'cover_letter' })}
              items={COVER_STARTER_ITEMS}
              categories={coverStarterCategories}
              onUse={(id) => {
                const starter = coverStarters.find((item) => item.id === id);
                if (!starter) return;
                const job = jobOptions.find((item) => item.id === jobId);
                const cached = getCachedCandidateEnrichment(auth?.profile?.id);
                const candidate = cached
                  ? {
                      fullName: cached.fullName,
                      location: cached.location,
                      ...(cached.metadata?.currentTitle
                        ? { currentTitle: cached.metadata.currentTitle }
                        : {}),
                      ...(cached.metadata?.topSkills
                        ? { topSkills: cached.metadata.topSkills }
                        : {}),
                    }
                  : undefined;
                replaceDraft(
                  fillCoverStarter(starter, job, candidate),
                  'Draft replaced with a sample letter.',
                  starter.tone,
                );
                setError(null);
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
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,8.5rem)_minmax(0,1.3fr)_minmax(0,1fr)]">
            <ApplyField label="Résumé">
              <select
                value={resumeId}
                onChange={(e) => {
                  formRevision.current += 1;
                  setResumeId(e.target.value);
                }}
                className={INPUT_CLASS}
              >
                {!resumeId ? <option value="">Select résumé…</option> : null}
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </ApplyField>
            <ApplyField label="Tone">
              <select
                value={tone}
                onChange={(e) => {
                  formRevision.current += 1;
                  setTone(e.target.value);
                }}
                className={INPUT_CLASS}
              >
                {COVER_LETTER_TONES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </ApplyField>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={jobSelectId} className={APPLY_LABEL}>
                Job
              </label>
              <select
                id={jobSelectId}
                value={jobId}
                onChange={(e) => {
                  formRevision.current += 1;
                  setJobId(e.target.value);
                  setSelectedJob(jobOptions.find((job) => job.id === e.target.value) ?? null);
                }}
                className={INPUT_CLASS}
              >
                <option value="">General letter (no tracked job)</option>
                {jobOptions.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} — {j.companyName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={jobSearchId} className={APPLY_LABEL}>
                Find tracked job
              </label>
              <span className="relative block">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                  aria-hidden
                />
                <input
                  id={jobSearchId}
                  value={jobSearch}
                  maxLength={120}
                  onChange={(e) => {
                    setJobSearch(e.target.value);
                    setMatchedJobs([]);
                    setJobSearchTotal(0);
                    setJobSearchOffset(0);
                    setJobSearchError(false);
                    setJobSearchLoadingMore(false);
                    jobSearchVersion.current += 1;
                    setJobSearchLoading(Boolean(e.target.value.trim()) && signedIn);
                  }}
                  placeholder="Any job you track"
                  className={cn(INPUT_CLASS, 'pl-8')}
                />
              </span>
              {jobSearch.trim() && (
                <span className="flex flex-wrap items-center gap-x-2 text-[length:var(--fs-2xs)] text-ink3">
                  <span role="status">
                    {jobSearchLoading
                      ? 'Searching tracked jobs…'
                      : jobSearchError
                        ? 'Search failed. Try again.'
                        : jobSearchOffset < jobSearchTotal
                          ? 'More matches available.'
                          : matchedJobs.length === 0
                            ? 'No matching tracked jobs.'
                            : `${matchedJobs.length} matching ${matchedJobs.length === 1 ? 'job' : 'jobs'} in the list`}
                  </span>
                  {jobSearchError || jobSearchOffset < jobSearchTotal ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (jobSearchOffset > 0) void loadMoreJobs();
                        else {
                          setJobSearchError(false);
                          setJobSearchLoading(true);
                          setJobSearchAttempt((attempt) => attempt + 1);
                        }
                      }}
                      disabled={jobSearchLoading || jobSearchLoadingMore}
                      className="rounded-sm font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:opacity-50"
                    >
                      {jobSearchLoadingMore
                        ? 'Loading more…'
                        : jobSearchError
                          ? 'Retry job search'
                          : 'Load more jobs'}
                    </button>
                  ) : null}
                </span>
              )}
            </div>
          </div>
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
                  {generateBlocker === 'resume' ? (
                    <>
                      Generate needs a résumé.{' '}
                      <Link
                        to={JOBS_PATHS.resumes}
                        onClick={guardUnsavedLinkClick}
                        className="font-medium text-accent hover:underline"
                      >
                        Add one in Résumé Studio
                      </Link>
                      .
                    </>
                  ) : generateBlocker === 'job' ? (
                    <>
                      Generate writes to a job in your tracker, and you haven’t saved one yet.{' '}
                      <Link
                        to={JOBS_PATHS.search}
                        onClick={guardUnsavedLinkClick}
                        className="font-medium text-accent hover:underline"
                      >
                        Find jobs
                      </Link>{' '}
                      to save one.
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
                  type="button"
                  onClick={() => void handleGenerate(true)}
                  disabled={generating || !resumeId || !jobId}
                  className={APPLY_BTN_SECONDARY}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
                  Generate hosted letter
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={generating || !resumeId || !jobId || aiLocked}
                {...(generateBlocker ? { 'aria-describedby': generateHintId } : {})}
                className={cn(APPLY_BTN_SECONDARY, 'relative')}
              >
                {generating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden />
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
                        onClick={guardUnsavedLinkClick}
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
                type="button"
                onClick={() => {
                  replaceDraft(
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
            placeholder="Paste or write a cover letter here — AI is optional."
            value={draft}
            onChange={(e) => changeDraft(e.target.value)}
          />
          <TemplateFieldGuide key={draftSourceVersion} value={draft} onChange={changeDraft} />
          {draft.trim() && !aiLocked && (
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-1">
                {QUICK_REFINE_PROMPTS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={refining}
                    onClick={() => {
                      formRevision.current += 1;
                      setRefineInstruction(preset.instruction);
                    }}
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
                  onChange={(e) => {
                    formRevision.current += 1;
                    setRefineInstruction(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleRefine();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleRefine()}
                  disabled={refining || !refineInstruction.trim()}
                  title="Rewrites the draft to apply your instruction. It keeps the letter instead of starting over."
                  className={APPLY_BTN_SECONDARY}
                >
                  {refining ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Refine
                </button>
              </div>
            </div>
          )}
          <PlaceholderWarning id={draftWarningId} text={draft} textareaRef={draftRef} />
          {draft.trim().length > 0
            ? (() => {
                const cliches = scanCoverLetterCliches(draft);
                return (
                  <div
                    data-testid="cover-letter-cliche-linter"
                    className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink3"
                  >
                    {cliches.length > 0 ? (
                      <>
                        <span className="font-semibold text-warn">
                          Cliché check ({cliches.length}):
                        </span>
                        <span>Consider replacing {cliches.join(', ')} with a concrete opener.</span>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-good">
                        <Check className="size-3.5" aria-hidden />
                        Cliché check clean — direct, specific phrasing
                      </span>
                    )}
                  </div>
                );
              })()
            : null}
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
                          icon={Download}
                          label="Download .txt"
                          hint="Plain text for any application form"
                          close={close}
                          onClick={() => downloadLetterTxt(draftFileTitle, draft)}
                        />
                        <MenuItem
                          icon={Download}
                          label="Download .md"
                          hint="Markdown document with title heading"
                          close={close}
                          onClick={() => downloadLetterMd(draftFileTitle, draft)}
                        />
                      </>
                    )}
                  </MoreMenu>
                  <button
                    type="button"
                    onClick={() => copyLetter(draft)}
                    className={APPLY_BTN_SECONDARY}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                    Copy
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={
                  saving || !draft.trim() || Boolean(draftTooLong) || hasLetterPlaceholders(draft)
                }
                {...(hasLetterPlaceholders(draft) ? { 'aria-describedby': draftWarningId } : {})}
                className={APPLY_BTN_PRIMARY}
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden />
                )}
                Save cover letter
              </button>
            </div>
          </div>
        </div>
      </ApplyCard>

      <section
        aria-labelledby={savedHeadingId}
        className="jobs-card flex min-w-0 flex-col overflow-hidden p-0 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-12rem)]"
      >
        <header className="flex min-h-11 flex-col gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Files className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <h2
              id={savedHeadingId}
              className="text-[length:var(--fs-xs)] font-semibold text-ink"
              title="Saved letters are reused by the application kit builder."
            >
              Saved letters
            </h2>
            <span className="text-[12px] tabular-nums text-ink3" aria-live="polite">
              {resultsCurrent
                ? `${letters.length}${hasMoreLetters ? '+' : ''}`
                : searching
                  ? 'Searching…'
                  : ''}
            </span>
          </div>
          {letters.length > 0 || savedSearch ? (
            <label className="relative block min-w-0">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                aria-hidden
              />
              <input
                type="search"
                aria-label="Search saved cover letters"
                className={cn(INPUT_CLASS, 'h-8 pl-8')}
                placeholder="Find a letter"
                value={savedSearch}
                maxLength={120}
                onChange={(event) => setSavedSearch(event.target.value)}
              />
            </label>
          ) : null}
        </header>
        {listError && (
          <div className="p-3">
            <ApplyErrorNotice
              title="Could not load cover letters"
              description={listError}
              onRetry={() => void refresh()}
            />
          </div>
        )}
        {!resultsCurrent ? null : letters.length === 0 && !savedSearch && !listError ? (
          <div className="flex flex-col gap-1 px-3 py-4">
            <p className="text-[length:var(--fs-xs)] font-medium text-ink">No saved letters yet</p>
            <p className="text-[12px] leading-relaxed text-ink3">
              Save a draft to keep it here and use it in your application kits.
            </p>
          </div>
        ) : letters.length === 0 ? (
          !listError ? (
            <p className="px-3 py-4 text-center text-[12px] text-ink3">
              No saved letters match your search.
            </p>
          ) : null
        ) : (
          <ul
            aria-label="Saved letters"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
          >
            {letters.map((letter) => (
              <li key={letter.id}>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setActionError(null);
                    setOpenLetterId(letter.id);
                  }}
                  aria-haspopup="dialog"
                  aria-current={openLetterId === letter.id ? 'true' : undefined}
                  className={cn(
                    'flex w-full min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                    openLetterId === letter.id
                      ? 'bg-[var(--jobs-muted-fill)]'
                      : 'hover:bg-[var(--jobs-muted-fill)]',
                  )}
                >
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--fs-xs)] font-medium text-ink">
                      {letterTitle(letter)}
                    </span>
                    <span className="block truncate text-[12px] text-ink3">
                      {letterMeta(letter)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {resultsCurrent && hasMoreLetters ? (
          <div className="border-t border-[var(--jobs-hairline)] p-2">
            <button
              type="button"
              className={cn(APPLY_BTN_SOFT, 'w-full justify-center')}
              disabled={loadingMore || searching}
              onClick={() => void loadMore()}
            >
              {loadingMore ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              Load more letters
            </button>
          </div>
        ) : null}
      </section>

      {openLetter ? (
        <SideSheet
          title={editingId === openLetter.id ? 'Edit letter' : letterTitle(openLetter)}
          subtitle={letterMeta(openLetter)}
          icon={FileText}
          onClose={closeLetter}
          footer={
            editingId === openLetter.id ? (
              <>
                <LetterStats text={editBody} className="mr-auto" />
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
                  onClick={() => void handleEditSave(openLetter.id)}
                  disabled={
                    savingEdit ||
                    !editBody.trim() ||
                    Boolean(editTooLong) ||
                    hasLetterPlaceholders(editBody)
                  }
                  {...(hasLetterPlaceholders(editBody)
                    ? { 'aria-describedby': editWarningId }
                    : {})}
                  className={APPLY_BTN_PRIMARY}
                >
                  {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                  Save
                </button>
              </>
            ) : confirmDeleteId === openLetter.id ? (
              <>
                <span className="mr-auto text-[length:var(--fs-xs)] font-medium text-bad">
                  Delete this letter? This can’t be undone.
                </span>
                <button
                  type="button"
                  disabled={deletingId === openLetter.id}
                  onClick={() => setConfirmDeleteId(null)}
                  className={APPLY_BTN_SECONDARY}
                >
                  Keep
                </button>
                <button
                  type="button"
                  disabled={deletingId === openLetter.id}
                  onClick={() => void handleDelete(openLetter.id)}
                  className={cn(APPLY_BTN_SECONDARY, 'border-bad/40 text-bad hover:text-bad')}
                >
                  {deletingId === openLetter.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Delete
                </button>
              </>
            ) : (
              <>
                <LetterStats text={openLetter.body} className="mr-auto" />
                <MoreMenu label="More letter actions" iconOnly>
                  {(close) => (
                    <>
                      <MenuItem
                        icon={CopyPlus}
                        label="Duplicate"
                        hint="Save a copy to start a variant"
                        disabled={duplicatingId !== null}
                        close={close}
                        onClick={() => void handleDuplicate(openLetter)}
                      />
                      <MenuItem
                        icon={Download}
                        label="Download .txt"
                        hint="Plain text for any application form"
                        close={close}
                        onClick={() => downloadLetterTxt(letterTitle(openLetter), openLetter.body)}
                      />
                      <MenuItem
                        icon={Trash2}
                        label="Delete"
                        hint="Remove this letter for good"
                        disabled={deletingId !== null}
                        close={close}
                        onClick={() => setConfirmDeleteId(openLetter.id)}
                      />
                    </>
                  )}
                </MoreMenu>
                <button
                  type="button"
                  onClick={() => copyLetter(openLetter.body)}
                  className={APPLY_BTN_SECONDARY}
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(openLetter)}
                  className={APPLY_BTN_PRIMARY}
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  Edit
                </button>
              </>
            )
          }
        >
          <div className="flex flex-col gap-3">
            {actionError && (
              <ApplyErrorNotice title={actionError.title} description={actionError.message} />
            )}
            {editingId === openLetter.id ? (
              <>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)]">
                  <input
                    ref={editTitleRef}
                    aria-label="Cover letter title"
                    className={INPUT_CLASS}
                    placeholder="Title"
                    value={editTitle}
                    onChange={(e) => {
                      editRevision.current += 1;
                      setEditTitle(e.target.value);
                    }}
                  />
                  <select
                    aria-label="Cover letter tone"
                    value={editTone}
                    onChange={(e) => {
                      editRevision.current += 1;
                      setEditTone(e.target.value);
                    }}
                    className={INPUT_CLASS}
                  >
                    {COVER_LETTER_TONES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  ref={editBodyRef}
                  aria-label="Cover letter body"
                  aria-describedby={idList(
                    hasLetterPlaceholders(editBody) && editWarningId,
                    editTooLong && `${editWarningId}-max`,
                  )}
                  aria-invalid={editTooLong ? true : undefined}
                  value={editBody}
                  onChange={(e) => {
                    editRevision.current += 1;
                    setEditBody(e.target.value);
                  }}
                  rows={18}
                  className={cn(APPLY_TEXTAREA, 'min-h-80 resize-y')}
                />
                <PlaceholderWarning id={editWarningId} text={editBody} textareaRef={editBodyRef} />
                {editTooLong ? (
                  <p id={`${editWarningId}-max`} className="text-[12px] font-medium text-bad">
                    {editTooLong}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink [overflow-wrap:anywhere]">
                {openLetter.body}
              </p>
            )}
          </div>
        </SideSheet>
      ) : null}
    </div>
  );
}
