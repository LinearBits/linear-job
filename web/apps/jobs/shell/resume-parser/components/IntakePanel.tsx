import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { Check, CircleAlert, FileText, Loader2, RefreshCw, Upload, X } from 'lucide-react';
import {
  Btn,
  chromeText,
  cn,
  countOf,
  focusRing,
  RADIUS_CTRL,
  rescueFocus,
  TextArea,
} from '@linearbits/sdk/ui';
import { countWords, MAX_INPUT_CHARACTERS } from '../lib/resumeUtils';

export type IntakeStage = 'idle' | 'extracting' | 'analyzing';

function Step({
  label,
  state,
}: {
  readonly label: string;
  readonly state: 'done' | 'active' | 'todo';
}) {
  return (
    <span
      className={cn(
        chromeText.xs,
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold',
        state === 'done' && 'bg-goodbg text-good',
        state === 'active' && 'bg-[var(--eh-soft-2)] text-[var(--eh-ink)]',
        state === 'todo' && 'bg-panel2 text-ink3',
      )}
    >
      {state === 'done' && <Check aria-hidden="true" className="size-3" />}
      {label}
    </span>
  );
}

/**
 * The upload-first entry: drop or choose one résumé, paste its text, or try
 * the sample. While a file is read and analyzed it shows the three steps.
 * `takeFocus` puts focus on "Choose résumé" when the panel replaces a result
 * the viewer just put away; a failure that took the focused control with it
 * hands focus to Retry analysis (or Choose résumé).
 */
export function IntakePanel({
  takeFocus = false,
  stage,
  fileName,
  modelName,
  accept,
  formatsLine,
  error,
  canRetry,
  onFile,
  onFileCountError,
  onText,
  onSample,
  onRetry,
  onDismissError,
}: {
  readonly takeFocus?: boolean | undefined;
  readonly stage: IntakeStage;
  readonly fileName: string;
  readonly modelName: string;
  readonly accept: string;
  readonly formatsLine: string;
  readonly error: string | null;
  readonly canRetry: boolean;
  readonly onFile: (file: File) => void;
  readonly onFileCountError: () => void;
  readonly onText: (text: string) => void;
  readonly onSample: () => void;
  readonly onRetry: () => void;
  readonly onDismissError: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const pasteId = useId();
  const chooseRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const busy = stage !== 'idle';

  useEffect(() => {
    if (takeFocus) chooseRef.current?.focus();
  }, [takeFocus]);

  useEffect(() => {
    if (error && !busy) rescueFocus(canRetry ? retryRef : chooseRef);
  }, [error, busy, canRetry]);

  const takeFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (files.length > 1) onFileCountError();
    else if (files[0]) onFile(files[0]);
  };
  const onDragEnter = (event: DragEvent) => {
    event.preventDefault();
    if (!event.dataTransfer.types.includes('Files')) return;
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragLeave = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const submitPaste = () => {
    if (!pasteDraft.trim()) {
      setPasteError('Paste résumé text before continuing.');
      pasteRef.current?.focus();
      return;
    }
    setPasteError(null);
    onText(pasteDraft.trim());
  };

  return (
    <section
      aria-label="Add a résumé"
      onDragEnter={onDragEnter}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      }}
      onDragLeave={onDragLeave}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (!busy) takeFiles(event.dataTransfer.files);
      }}
      className={cn(
        'flex flex-col items-center gap-3 rounded-[var(--radius)] border-2 border-dashed px-4 py-8 text-center transition-colors motion-reduce:transition-none',
        dragging
          ? 'border-[var(--eh)] bg-[var(--eh-soft-2)]'
          : 'border-[var(--eh-line)] bg-[var(--eh-soft)]',
      )}
    >
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        accept={accept}
        aria-label="Choose a résumé file"
        disabled={busy}
        tabIndex={-1}
        onChange={(event) => {
          takeFiles(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />

      {busy ? (
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-2">
          <span aria-hidden="true" className="erp-chip erp-chip--solid size-12">
            <Loader2 className="size-6 animate-spin motion-reduce:animate-none" />
          </span>
          <span
            className={cn(
              chromeText.tight,
              'font-semibold tracking-wide text-[var(--eh-ink)] uppercase',
            )}
          >
            {stage === 'extracting' ? 'Reading document' : 'Building the profile'}
          </span>
          <strong className={cn(chromeText.title, 'text-ink')}>{fileName}</strong>
          <p className={cn(chromeText.sm, 'text-ink2')}>
            {stage === 'extracting'
              ? 'Extracting text and preserving the document structure.'
              : `Analyzing with ${modelName}.`}
          </p>
          <div aria-hidden="true" className="flex items-center gap-1.5">
            <Step label="Add résumé" state="done" />
            <Step label="Read" state={stage === 'extracting' ? 'active' : 'done'} />
            <Step label="Analyze" state={stage === 'analyzing' ? 'active' : 'todo'} />
          </div>
        </div>
      ) : (
        <>
          <span aria-hidden="true" className="erp-chip erp-chip--solid size-12">
            {dragging ? <FileText className="size-6" /> : <Upload className="size-6" />}
          </span>
          <div>
            <h2 className={cn(chromeText.title, 'text-ink')}>
              {dragging ? 'Drop it here' : 'Drop a résumé here'}
            </h2>
            <p className={cn(chromeText.xs, 'mt-0.5 text-ink3')}>
              {dragging ? 'Release to start analyzing.' : formatsLine}
            </p>
          </div>
          <Btn
            ref={chooseRef}
            variant="primary"
            icon={<Upload className="size-4" />}
            onClick={() => inputRef.current?.click()}
          >
            Choose résumé
          </Btn>
          <div className={cn(chromeText.xs, 'flex items-center gap-2 text-ink3')}>
            <span className="h-px w-10 bg-edge" />
            or
            <span className="h-px w-10 bg-edge" />
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            <Btn
              aria-expanded={pasteOpen}
              aria-controls={pasteOpen ? pasteId : undefined}
              onClick={() => {
                setPasteOpen((open) => !open);
                setPasteError(null);
                onDismissError();
              }}
            >
              Paste résumé text
            </Btn>
            <Btn variant="quiet" onClick={onSample}>
              Try a sample
            </Btn>
          </div>
        </>
      )}

      {pasteOpen && !busy && (
        <div id={pasteId} className="flex w-full max-w-2xl flex-col gap-1.5 text-start">
          <label
            htmlFor={`${pasteId}-text`}
            className={cn(chromeText.xs, 'font-semibold text-ink2')}
          >
            Résumé text
          </label>
          <TextArea
            ref={pasteRef}
            id={`${pasteId}-text`}
            rows={9}
            value={pasteDraft}
            maxLength={MAX_INPUT_CHARACTERS}
            placeholder="Paste the full text of the résumé…"
            aria-invalid={pasteError ? true : undefined}
            aria-describedby={pasteError ? `${pasteId}-error` : undefined}
            onChange={(event) => {
              setPasteDraft(event.currentTarget.value);
              if (pasteError) setPasteError(null);
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className={cn(chromeText.xs, 'text-ink3 tabular-nums')}>
              {countOf(countWords(pasteDraft), 'word')}
            </span>
            <Btn variant="primary" onClick={submitPaste}>
              Analyze résumé
            </Btn>
          </div>
          {pasteError && (
            <p id={`${pasteId}-error`} role="alert" className={cn(chromeText.xs, 'text-bad')}>
              {pasteError}
            </p>
          )}
        </div>
      )}

      {error && !busy && (
        <div
          role="alert"
          className={cn(
            chromeText.sm,
            RADIUS_CTRL,
            'flex w-full max-w-2xl items-start gap-2 border border-bad/40 bg-badbg px-3 py-2 text-start text-bad',
          )}
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="flex-1">{error}</span>
          {canRetry && (
            <Btn
              ref={retryRef}
              size="xs"
              icon={<RefreshCw className="size-3.5" />}
              onClick={onRetry}
            >
              Retry analysis
            </Btn>
          )}
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => {
              chooseRef.current?.focus();
              onDismissError();
            }}
            className={cn(
              focusRing,
              RADIUS_CTRL,
              '-my-1 grid size-8 shrink-0 place-items-center hover:bg-bad/10',
            )}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
