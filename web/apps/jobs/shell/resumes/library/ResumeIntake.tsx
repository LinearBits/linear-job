import { type DragEvent, type RefObject, useId, useRef, useState } from 'react';
import { ClipboardPaste, FilePlus2, FileUp, KeyRound, Loader2 } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { UploadGlyph } from './UploadGlyph';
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
  onBusyChange,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onUploaded: (resume: Resume) => void;
  onOpenSettings: () => void;
  onPasteText: () => void;
  ensureSignedIn: () => Promise<string | null>;
  useLocal: boolean;
  disabled: boolean;
  atLimit: boolean;
  /** Compact add tile alongside existing résumés. */
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onStartBlank?: (() => void) | undefined;
}) {
  const headingId = useId();
  const inputId = useId();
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
      onBusyChange?.(false);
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

  const formats = `${extensionList} · up to ${maxSizeLabel}${useLocal ? '' : ' · private by default'}`;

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
            ? `${MAX_SOURCE_RESUMES} of ${MAX_SOURCE_RESUMES} résumés saved`
            : busy
              ? 'Uploading your résumé…'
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
              ? 'Reading the file. You can review each section next.'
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
          {onStartBlank ? (
            <button type="button" onClick={onStartBlank} className="jobs-btn-soft">
              <FilePlus2 size={15} aria-hidden />
              Start blank
            </button>
          ) : null}
        </div>
      ) : null}
      {errorBlock}
    </section>
  );
}
