import {
  type DragEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { ClipboardPaste, FileUp, KeyRound, Loader2 } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { UploadGlyph } from './UploadGlyph';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { uploadResume, type Resume } from '../data/resumesApi';
import { findFileFormat } from '../data/resumeFormats';
import { extractionErrorCopy, showProviderSettings } from '../data/resumeIntakeErrors';
import { parseJsonResumeImport, parseMarkdownResumeImport } from '../export/resumePortableImport';
import { formatResumeAiError, isOpenAIKeyError } from '../formatResumeAiError';
import { ResumeImportGate, useResumeImportGate } from './ResumeImportGate';
import { createOwnedResume } from './createOwnedResume';
import { useResumeFormats } from '../useResumeFormats';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';

/**
 * The one place a source résumé comes in: drop or choose a file the reader
 * takes (PDF, DOCX, TXT, and more while the full reader is up) or a Markdown
 * or JSON Resume file imported in the browser, with pasted text as the
 * secondary path.
 */
export function ResumeIntake({
  inputRef,
  onUploaded,
  onOpenSettings,
  onPasteText,
  disabled,
  atLimit,
  sourceLimit = MAX_SOURCE_RESUMES,
  compact = false,
  onBusyChange,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onUploaded: (resume: Resume) => void;
  onOpenSettings: () => void;
  onPasteText: () => void;
  disabled: boolean;
  atLimit: boolean;
  sourceLimit?: number;
  /** Compact add tile alongside existing résumés. */
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const headingId = useId();
  const inputId = useId();
  const hintId = useId();
  const busyRef = useRef(false);
  const pendingFileRef = useRef<File | null>(null);
  // Drag events fire for every child element, so a boolean flickers off as soon
  // as the pointer crosses an inner node. Counting enter/leave pairs keeps the
  // drop state stable across the whole zone.
  const dragDepthRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setErrorState] = useState<{
    title?: string;
    message: string;
    code?: string | undefined;
  } | null>(null);
  const setError = useCallback(
    (message: string, title?: string, code?: string) =>
      setErrorState(message ? { message, code, ...(title ? { title } : {}) } : null),
    [],
  );
  const [dragOver, setDragOver] = useState(false);
  const { accept, catalog, extensionList, maxSizeLabel, validate } = useResumeFormats();
  const access = useResumeImportGate(!atLimit);
  const connectAi = useJobsConnectAIOptional();
  const openConnect = useCallback(() => {
    if (connectAi) {
      connectAi.openConnectAi({
        reason:
          'Connect your LLM (Claude, ChatGPT, Gemini, Ollama, or custom) to parse uploaded résumés.',
        onConnected: () => access.refresh(),
      });
      return;
    }
    onOpenSettings();
  }, [access, connectAi, onOpenSettings]);
  const blocked = disabled || atLimit;
  const aiReady = access.status === 'ready';
  const showConnectBanner = !atLimit && !aiReady;

  const handleFile = useCallback(
    async (file: File) => {
      if (blocked || busyRef.current) return;
      const lowerName = file.name.toLowerCase();
      // The empty-file and size checks apply to JSON and Markdown imports too.
      const validationError = validate(file);
      if (validationError) {
        pendingFileRef.current = null;
        setError(validationError.message);
        return;
      }

      const isStructured =
        lowerName.endsWith('.json') || lowerName.endsWith('.md') || lowerName.endsWith('.markdown');
      if (!isStructured && access.status === 'checking') {
        pendingFileRef.current = file;
        setError('');
        setBusy(true);
        onBusyChange?.(true);
        return;
      }
      pendingFileRef.current = null;

      busyRef.current = true;
      setBusy(true);
      onBusyChange?.(true);
      setError('');
      try {
        if (lowerName.endsWith('.json')) {
          const text = await file.text();
          const parsed = parseJsonResumeImport(text);
          if (!parsed) {
            setError(
              'Export it again from the tool that made it, or upload the PDF or Word version instead.',
              'No JSON Resume fields found',
            );
            return;
          }
          const res = await createOwnedResume(
            {
              title: parsed.title,
              originalFilename: file.name,
              contentType: 'application/json',
              mapping: parsed.mapping,
            },
            false,
            'Could not import this JSON résumé — please try again.',
          );
          if (!res.ok) setError(res.error);
          else onUploaded(res.resume);
          return;
        }
        if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
          const text = await file.text();
          const parsed = parseMarkdownResumeImport(
            text,
            file.name.replace(/\.(md|markdown)$/i, ''),
          );
          const res = await createOwnedResume(
            {
              title: parsed.title,
              originalFilename: file.name,
              contentType: 'text/markdown',
              mapping: parsed.mapping,
            },
            false,
            'Could not import this Markdown résumé — please try again.',
          );
          if (!res.ok) setError(res.error);
          else onUploaded(res.resume);
          return;
        }
        if (!aiReady) {
          if (access.status === 'missing') {
            openConnect();
          } else {
            setError(
              'Sign in and connect an LLM provider to parse PDF, Word, or text résumés. JSON and Markdown files import directly.',
            );
          }
          return;
        }
        const res = await uploadResume(file);
        if (!res.ok) {
          if (showProviderSettings(res.code) || isOpenAIKeyError(res.error)) {
            openConnect();
          }
          if (res.code) {
            const copy = extractionErrorCopy(
              res.code,
              res.error,
              findFileFormat(file, catalog.formats)?.id,
            );
            setError(copy.message, copy.title, res.code);
          } else {
            setError(formatResumeAiError(res.error));
          }
          return;
        }
        onUploaded(res.resume);
        track('jobs_resume_upload', { signed_in: 'yes' });
      } catch {
        setError('Could not upload this résumé. Please try again.');
      } finally {
        busyRef.current = false;
        setBusy(false);
        onBusyChange?.(false);
      }
    },
    [
      access,
      aiReady,
      blocked,
      catalog.formats,
      onBusyChange,
      onUploaded,
      openConnect,
      setError,
      validate,
    ],
  );

  useEffect(() => {
    if (access.status === 'checking' || !pendingFileRef.current) return;
    const queued = pendingFileRef.current;
    pendingFileRef.current = null;
    setBusy(false);
    onBusyChange?.(false);
    void handleFile(queued);
  }, [access.status, handleFile, onBusyChange]);

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (blocked) return;
    const { files } = event.dataTransfer;
    if (files.length > 1) {
      setError('Choose one résumé at a time.');
      return;
    }
    const file = files[0];
    if (file) void handleFile(file);
  };

  const formats = `${extensionList} · up to ${maxSizeLabel} · private by default · parsed with your AI provider`;

  const fileInput = (
    <input
      ref={inputRef}
      id={inputId}
      type="file"
      accept={accept}
      aria-label="Upload résumé file"
      aria-describedby={hintId}
      className="hidden"
      disabled={blocked}
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void handleFile(file);
      }}
    />
  );
  const dropHandlers = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (blocked || !event.dataTransfer.types.includes('Files')) return;
      dragDepthRef.current += 1;
      setDragOver(true);
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      if (blocked) return;
      event.dataTransfer.dropEffect = 'copy';
      setDragOver(true);
    },
    onDragLeave: () => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragOver(false);
    },
    onDrop,
  };
  const errorBlock = error ? (
    <div className="resume-intake__error" role="alert">
      <p>
        {error.title ? <strong className="font-semibold">{error.title}. </strong> : null}
        {error.message}
      </p>
      {showProviderSettings(error.code) || isOpenAIKeyError(error.message) ? (
        <button
          type="button"
          onClick={openConnect}
          className="inline-flex items-center gap-1.5 font-medium text-ink underline underline-offset-2"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Connect LLM provider
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy || undefined}
      data-drag={dragOver || undefined}
      data-blocked={blocked || undefined}
      className={compact ? 'resume-intake resume-intake--compact' : 'resume-intake'}
      {...dropHandlers}
    >
      {fileInput}
      {!busy && !blocked ? (
        <label htmlFor={inputId} aria-hidden className="resume-intake__target" />
      ) : null}
      {busy ? <Loader2 className="size-7 animate-spin text-accent" aria-hidden /> : <UploadGlyph />}
      <div className="resume-intake__copy" role={busy ? 'status' : undefined}>
        <h2 id={headingId} className="resume-intake__title">
          {atLimit
            ? `${sourceLimit} of ${sourceLimit} résumés saved`
            : busy
              ? 'Reading your résumé…'
              : disabled
                ? 'Upload paused'
                : dragOver
                  ? 'Drop to add your résumé'
                  : compact
                    ? 'Add a résumé'
                    : 'Drop your résumé here'}
        </h2>
        <p id={hintId} className="resume-intake__hint">
          {atLimit
            ? 'Delete one to add another. Tailored versions don’t count toward the limit.'
            : busy
              ? 'Waiting for your AI provider to identify the sections.'
              : disabled
                ? 'Finish the current action to add a file.'
                : formats}
        </p>
      </div>
      {!busy && !blocked ? (
        <div className="resume-intake__actions">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className={compact ? 'jobs-btn-soft' : 'jobs-btn-hue'}
          >
            <FileUp size={15} aria-hidden />
            {compact ? 'Upload' : 'Choose a file'}
          </button>
          <button
            type="button"
            onClick={onPasteText}
            className="jobs-btn-soft"
            aria-label={compact ? 'Paste text' : 'Paste text instead'}
          >
            <ClipboardPaste size={15} aria-hidden />
            Paste text
          </button>
        </div>
      ) : null}
      {showConnectBanner ? (
        <ResumeImportGate access={access} onOpenSettings={openConnect} compact />
      ) : null}
      {errorBlock}
    </section>
  );
}
