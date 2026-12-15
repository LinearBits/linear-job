import { type DragEvent, type RefObject, useId, useRef, useState } from 'react';
import { ClipboardPaste, FilePlus2, FileUp, KeyRound, Loader2 } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { JobsIllustration } from '@jobs/design/components/JobsIllustration';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { uploadResume, type Resume } from '../data/resumesApi';
import { findFileFormat } from '../data/resumeFormats';
import { extractionErrorCopy } from '../data/resumeIntakeErrors';
import { parseJsonResumeImport, parseMarkdownResumeImport } from '../export/resumePortableImport';
import { formatResumeAiError, isOpenAIKeyError } from '../formatResumeAiError';
import { createGuestResumeFromFile } from '../guestUpload';
import { createOwnedResume } from './createOwnedResume';
import { useResumeFormats } from '../useResumeFormats';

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
  ensureSignedIn,
  useLocal,
  disabled,
  atLimit,
  compact = false,
  onStartBlank,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onUploaded: (resume: Resume) => void;
  onOpenSettings: () => void;
  onPasteText: () => void;
  ensureSignedIn: () => Promise<string | null>;
  useLocal: boolean;
  disabled: boolean;
  atLimit: boolean;
  /** One-line drop row (the hub's "add" tile) instead of the illustrated zone. */
  compact?: boolean;
  /** Compact row only: a third "Blank" move. */
  onStartBlank?: (() => void) | undefined;
}) {
  const headingId = useId();
  const hintId = useId();
  const busyRef = useRef(false);
  // Drag events fire for every child element, so a boolean flickers off as soon
  // as the pointer crosses an inner node. Counting enter/leave pairs keeps the
  // drop state stable across the whole zone.
  const dragDepthRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setErrorState] = useState<{ title?: string; message: string } | null>(null);
  const setError = (message: string, title?: string) =>
    setErrorState(message ? { message, ...(title ? { title } : {}) } : null);
  const [dragOver, setDragOver] = useState(false);
  const { accept, catalog, extensionList, maxSizeLabel, validate } = useResumeFormats();
  const blocked = disabled || atLimit;

  const handleFile = async (file: File) => {
    if (blocked || busyRef.current) return;
    const lowerName = file.name.toLowerCase();
    // The empty-file and size checks apply to JSON and Markdown imports too.
    const validationError = validate(file);
    if (validationError) {
      setError(validationError.message);
      return;
    }

    busyRef.current = true;
    setBusy(true);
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
        if (useLocal) await ensureSignedIn();
        const res = await createOwnedResume(
          {
            title: parsed.title,
            originalFilename: file.name,
            contentType: 'application/json',
            mapping: parsed.mapping,
          },
          useLocal,
          'Could not import this JSON résumé — please try again.',
        );
        if (!res.ok) setError(res.error);
        else onUploaded(res.resume);
        return;
      }
      if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
        const text = await file.text();
        const parsed = parseMarkdownResumeImport(text, file.name.replace(/\.(md|markdown)$/i, ''));
        if (useLocal) await ensureSignedIn();
        const res = await createOwnedResume(
          {
            title: parsed.title,
            originalFilename: file.name,
            contentType: 'text/markdown',
            mapping: parsed.mapping,
          },
          useLocal,
          'Could not import this Markdown résumé — please try again.',
        );
        if (!res.ok) setError(res.error);
        else onUploaded(res.resume);
        return;
      }
      if (useLocal) {
        // Preview parse needs a session cookie (anonymous guests are fine).
        await ensureSignedIn();
        onUploaded(await createGuestResumeFromFile(file));
        track('jobs_resume_upload', { signed_in: 'no' });
        return;
      }
      const res = await uploadResume(file);
      if (!res.ok) {
        // Prefer the server's machine-readable code; fall back to the AI-error
        // mapper for the upgrade/API-key families it already handles.
        if (res.code) {
          const copy = extractionErrorCopy(
            res.code,
            res.error,
            findFileFormat(file, catalog.formats)?.id,
          );
          setError(copy.message, copy.title);
        } else {
          setError(formatResumeAiError(res.error));
        }
        return;
      }
      onUploaded(res.resume);
      track('jobs_resume_upload', { signed_in: 'yes' });
    } catch {
      setError(
        useLocal
          ? 'Could not save this file on your device — please try again.'
          : 'Could not upload this résumé — please try again.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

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

  const formats = `${extensionList} · up to ${maxSizeLabel} · ${
    useLocal ? 'saved on this device' : 'private by default'
  }`;

  const fileInput = (
    <input
      ref={inputRef}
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
      {isOpenAIKeyError(error.message) ? (
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 font-medium text-ink underline underline-offset-2"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Open AI provider settings
        </button>
      ) : null}
    </div>
  ) : null;

  if (compact) {
    return (
      <section
        aria-labelledby={headingId}
        aria-busy={busy || undefined}
        data-drag={dragOver || undefined}
        data-blocked={blocked || undefined}
        className="resume-intake resume-intake--compact"
        {...dropHandlers}
      >
        {fileInput}
        <div className="resume-intake__row">
          <span className="resume-intake__icon" aria-hidden>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1" {...(busy ? { role: 'status' as const } : {})}>
            <h2 id={headingId} className="resume-intake__title">
              {busy ? 'Uploading your résumé…' : dragOver ? 'Drop to add it' : 'Add a résumé'}
            </h2>
            <p id={hintId} className="resume-intake__hint">
              {busy ? 'Reading the text and sections — you review every field next.' : formats}
            </p>
          </div>
          {busy ? null : (
            <div className="resume-intake__actions">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={blocked}
                className="jobs-btn-soft"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden />
                Upload
              </button>
              <button
                type="button"
                onClick={onPasteText}
                disabled={blocked}
                className="jobs-btn-soft"
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden />
                Paste
              </button>
              {onStartBlank ? (
                <button
                  type="button"
                  onClick={onStartBlank}
                  disabled={blocked}
                  className="jobs-btn-soft"
                >
                  <FilePlus2 className="h-3.5 w-3.5" aria-hidden />
                  Blank
                </button>
              ) : null}
            </div>
          )}
        </div>
        {errorBlock}
      </section>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy || undefined}
      data-drag={dragOver || undefined}
      data-blocked={blocked || undefined}
      className="resume-intake"
      onDragEnter={(event) => {
        if (blocked || !event.dataTransfer.types.includes('Files')) return;
        dragDepthRef.current += 1;
        setDragOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (blocked) return;
        event.dataTransfer.dropEffect = 'copy';
        setDragOver(true);
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <input
        ref={inputRef}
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
      {busy ? (
        <span className="resume-intake__icon" aria-hidden>
          <Loader2 className="h-5 w-5 animate-spin" />
        </span>
      ) : (
        <JobsIllustration
          art={atLimit || disabled ? 'lock' : 'resume'}
          className="resume-intake__art"
        />
      )}
      {busy ? (
        <div role="status">
          <h2 id={headingId} className="resume-intake__title">
            Uploading your résumé…
          </h2>
          <p className="resume-intake__hint">
            Pulling out the text and sections — you can review every field next.
          </p>
        </div>
      ) : atLimit ? (
        <div>
          <h2 id={headingId} className="resume-intake__title">
            {MAX_SOURCE_RESUMES} of {MAX_SOURCE_RESUMES} résumés saved
          </h2>
          <p id={hintId} className="resume-intake__hint">
            Delete one to add another. Tailored versions don’t count toward the limit.
          </p>
        </div>
      ) : disabled ? (
        <div>
          <h2 id={headingId} className="resume-intake__title">
            Uploads are unavailable
          </h2>
          <p id={hintId} className="resume-intake__hint">
            Browse public résumés, or sign in and upgrade to save your own.
          </p>
        </div>
      ) : (
        <div>
          <h2 id={headingId} className="resume-intake__title">
            Drop your résumé here
          </h2>
          <p id={hintId} className="resume-intake__hint">
            {formats}
          </p>
          <div className="resume-intake__actions">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="resume-intake__choose"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden />
              Choose a file
            </button>
            <button type="button" onClick={onPasteText} className="resume-intake__paste">
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden />
              Paste text instead
            </button>
          </div>
        </div>
      )}
      {error ? (
        <div className="resume-intake__error" role="alert">
          <p>
            {error.title ? <strong className="font-semibold">{error.title}. </strong> : null}
            {error.message}
          </p>
          {isOpenAIKeyError(error.message) ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 font-medium text-ink underline underline-offset-2"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden />
              Open AI provider settings
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
