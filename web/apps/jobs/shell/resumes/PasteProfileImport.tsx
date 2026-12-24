import { useEffect, useId, useRef, useState } from 'react';
import { ClipboardPasteIcon, KeyRoundIcon, Loader2Icon } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { uploadResume, type Resume } from './data/resumesApi';
import { showProviderSettings } from './data/resumeIntakeErrors';
import { formatResumeAiError, isOpenAIKeyError } from './formatResumeAiError';
import { ResumeImportGate, useResumeImportGate } from './library/ResumeImportGate';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';

const MIN_LEN = 40;
const TITLE_MAX = 60;

/**
 * A pasted profile usually opens with the person's name, which makes a far
 * better card title than a generic label; anything that is not a short plain
 * line (an email, a link, a paragraph) falls back to "Pasted profile".
 */
export function pastedProfileTitle(text: string): string {
  const first = text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  if (!first || first.length > TITLE_MAX || /@|https?:|www\./i.test(first)) {
    return 'Pasted profile';
  }
  return first;
}

/**
 * Import a résumé from pasted LinkedIn / profile text. The text is wrapped as a
 * .txt upload and run through the same parse pipeline as a file upload.
 */
export function PasteProfileImport({
  onImported,
  onOpenSettings,
  onClose,
  disabled = false,
  onBusyChange,
}: {
  onImported: (resume: Resume) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const headingId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string | undefined } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useUnsavedGuard(Boolean(text.trim()) && !busy);

  const access = useResumeImportGate();
  const connectAi = useJobsConnectAIOptional();
  const openConnect = () => {
    if (connectAi) {
      connectAi.openConnectAi({
        reason:
          'Connect your LLM (Claude, ChatGPT, Gemini, Ollama, or custom) to parse pasted résumé text.',
        onConnected: () => access.refresh(),
      });
      return;
    }
    onOpenSettings();
  };
  useEffect(() => {
    if (access.status === 'ready') textareaRef.current?.focus();
  }, [access.status]);

  if (access.status !== 'ready')
    return <ResumeImportGate access={access} onOpenSettings={openConnect} />;

  const trimmedLength = text.trim().length;
  const canImport = trimmedLength >= MIN_LEN && !busy && !disabled;

  const doImport = async () => {
    const t = text.trim();
    if (t.length < MIN_LEN || busy || disabled) return;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const file = new File([t], 'linkedin-profile.txt', { type: 'text/plain' });
      const title = pastedProfileTitle(t);
      const res = await uploadResume(file, { title });
      if (!res.ok) {
        if (showProviderSettings(res.code) || isOpenAIKeyError(res.error)) {
          openConnect();
        }
        setError({
          message: res.code ? res.error : formatResumeAiError(res.error),
          code: res.code,
        });
        return;
      }
      onImported(res.resume);
      track('jobs_resume_upload', { signed_in: 'yes' });
    } catch {
      setError({ message: 'Could not import this profile. Please try again.' });
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  return (
    <section className="paste-import" aria-labelledby={headingId}>
      <h2 id={headingId} className="paste-import__title">
        <ClipboardPasteIcon className="h-4 w-4" aria-hidden />
        Paste profile text
      </h2>
      <p id={hintId} className="paste-import__hint">
        Your AI provider reads the pasted text. You can edit the imported sections before applying.
      </p>
      <label className="sr-only" htmlFor={`${headingId}-text`}>
        Profile text to import
      </label>
      <textarea
        ref={textareaRef}
        id={`${headingId}-text`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={7}
        disabled={disabled || busy}
        aria-describedby={hintId}
        placeholder="Paste your profile or résumé text…"
        className="paste-import__text"
      />
      <div className="paste-import__footer">
        <p className="paste-import__count" aria-live="polite">
          {trimmedLength >= MIN_LEN
            ? 'Ready to import'
            : `${MIN_LEN - trimmedLength} more characters needed`}
        </p>
        <button
          tabIndex={busy ? -1 : 0}
          type="button"
          onClick={onClose}
          disabled={busy}
          className="paste-import__cancel"
        >
          Cancel
        </button>
        <button
          tabIndex={!canImport ? -1 : 0}
          type="button"
          onClick={() => void doImport()}
          disabled={!canImport}
          className="paste-import__run"
        >
          {busy ? (
            <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ClipboardPasteIcon className="h-4 w-4" aria-hidden />
          )}
          {busy ? 'Importing…' : 'Import'}
        </button>
      </div>
      {error ? (
        <div className="mt-2 space-y-1" role="alert">
          <p className="text-sm text-bad">{error.message}</p>
          {showProviderSettings(error.code) || isOpenAIKeyError(error.message) ? (
            <button
              tabIndex={0}
              type="button"
              onClick={openConnect}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink underline underline-offset-2"
            >
              <KeyRoundIcon className="h-3.5 w-3.5" aria-hidden />
              Connect LLM provider
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
