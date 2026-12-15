import { useEffect, useId, useRef, useState } from 'react';
import { ClipboardPaste, KeyRound, Loader2 } from 'lucide-react';
import { track } from '@/lib/analytics/track';
import { uploadResume, type Resume } from './data/resumesApi';
import { formatResumeAiError, isOpenAIKeyError } from './formatResumeAiError';
import { createGuestResumeFromFile } from './guestUpload';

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
 * .txt upload and run through the same parse pipeline as a file upload. Guest
 * drafts use the anonymous preview endpoint and keep the text on this device.
 */
export function PasteProfileImport({
  onImported,
  onOpenSettings,
  onClose,
  ensureSignedIn,
  useLocal = false,
  disabled = false,
}: {
  onImported: (resume: Resume) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  ensureSignedIn?: () => Promise<string | null>;
  useLocal?: boolean;
  disabled?: boolean;
}) {
  const headingId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const trimmedLength = text.trim().length;
  const canImport = trimmedLength >= MIN_LEN && !busy && !disabled;

  const doImport = async () => {
    const t = text.trim();
    if (t.length < MIN_LEN || busy || disabled) return;
    setBusy(true);
    setError('');
    try {
      const file = new File([t], 'linkedin-profile.txt', { type: 'text/plain' });
      const title = pastedProfileTitle(t);
      if (useLocal) {
        // The guest preview parser runs server-side and needs a session cookie;
        // mint an anonymous one first so the mapping isn't silently left empty.
        await ensureSignedIn?.();
        onImported(await createGuestResumeFromFile(file, { title }));
        track('jobs_resume_upload', { signed_in: 'no' });
        return;
      }
      const res = await uploadResume(file, { title });
      if (!res.ok) {
        setError(formatResumeAiError(res.error));
        return;
      }
      onImported(res.resume);
      track('jobs_resume_upload', { signed_in: 'yes' });
    } catch {
      setError('Could not import this profile — please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="paste-import" aria-labelledby={headingId}>
      <h2 id={headingId} className="paste-import__title">
        <ClipboardPaste className="h-4 w-4" aria-hidden />
        Paste profile text
      </h2>
      <p id={hintId} className="paste-import__hint">
        Copy your LinkedIn headline, About, and Experience — or any résumé text — and paste it
        below. You can review every field afterwards.
      </p>
      <p className="paste-import__hint">
        Faster with LinkedIn: open your profile, choose More › Save to PDF, then upload that file
        instead.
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
        <button type="button" onClick={onClose} disabled={busy} className="paste-import__cancel">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void doImport()}
          disabled={!canImport}
          className="paste-import__run"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ClipboardPaste className="h-4 w-4" aria-hidden />
          )}
          {busy ? 'Importing…' : 'Import'}
        </button>
      </div>
      {error ? (
        <div className="mt-2 space-y-1" role="alert">
          <p className="text-sm text-bad">{error}</p>
          {isOpenAIKeyError(error) ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink underline underline-offset-2"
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
