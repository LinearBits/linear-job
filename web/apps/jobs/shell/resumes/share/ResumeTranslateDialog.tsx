import { useId, useState } from 'react';
import { DownloadIcon, LanguagesIcon, Loader2Icon } from 'lucide-react';
import { DialogShortcutHint } from '@linearbits/design/ui/DialogStudio';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { downloadResumeVariantExport, type ResumeVariant } from '../data/resumesApi';
import { notifyResumeVariantSaved } from '../data/resumeVariantSaved';
import { TRANSLATE_LANGUAGES, translateResume } from './resumeShareApi';

/**
 * Translates the résumé with AI into a saved tailored copy, so the original
 * stays as it is. Names, employers, dates and links keep their spelling.
 */
import { isOpenAIKeyError } from '../formatResumeAiError';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';

export function ResumeTranslateDialog({
  resumeId,
  resumeTitle,
  onClose,
}: {
  resumeId: string;
  resumeTitle: string;
  onClose: () => void;
}) {
  const selectId = useId();
  const connectAi = useJobsConnectAIOptional();
  const [language, setLanguage] = useState<string>('es');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ variant: ResumeVariant; language: string } | null>(null);
  const [downloading, setDownloading] = useState<'pdf' | 'docx' | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const translated = await translateResume(resumeId, language);
      notifyResumeVariantSaved(resumeId, translated.variant);
      setDone(translated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Translation failed';
      setError(msg);
      if (connectAi && isOpenAIKeyError(msg)) {
        connectAi.openConnectAi({
          reason: 'Connect your LLM provider to translate this résumé.',
          onConnected: () => void run(),
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const download = async (format: 'pdf' | 'docx') => {
    if (!done) return;
    setDownloading(format);
    setError(null);
    const name =
      resumeTitle
        .replace(/[^\p{L}\p{N} ()-]+/gu, '')
        .replace(/\s+/g, ' ')
        .trim() || 'Resume';
    try {
      const res = await downloadResumeVariantExport(
        resumeId,
        done.variant.id,
        format,
        `${name} (${done.language})`,
      );
      if (!res.ok) setError(res.error);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <PipelineDialog
      title="Translate résumé"
      description="Makes a translated copy with AI. Your résumé stays as it is."
      icon={LanguagesIcon}
      onClose={onClose}
      onSubmitShortcut={!done && !busy ? () => void run() : undefined}
    >
      <div className="jobs-dialog__body grid gap-3">
        {done ? (
          <>
            <p className="text-[length:var(--fs-sm)] text-ink">
              Saved as a tailored copy named “{done.language} translation”. Read it through before
              sending: names and dates keep their spelling, but job titles may need a local
              equivalent.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              {(['pdf', 'docx'] as const).map((format) => (
                <button
                  tabIndex={0}
                  key={format}
                  type="button"
                  className="jobs-btn-soft"
                  disabled={downloading !== null}
                  onClick={() => void download(format)}
                >
                  {downloading === format ? (
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <DownloadIcon className="size-3.5" aria-hidden />
                  )}
                  {format === 'pdf' ? 'Download PDF' : 'Download Word'}
                </button>
              ))}
              <button tabIndex={0} type="button" className="jobs-btn-hue" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <label htmlFor={selectId} className="text-[length:var(--fs-2xs)] font-medium text-ink2">
              Language
            </label>
            <select
              id={selectId}
              disabled={busy}
              className="h-9 rounded-lg border border-edge bg-panel px-3 text-[length:var(--fs-xs)] text-ink"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {TRANSLATE_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2">
              <DialogShortcutHint label="to translate" className="me-auto" />
              <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onClose}>
                Cancel
              </button>
              <button
                tabIndex={busy ? -1 : 0}
                type="button"
                className="jobs-btn-hue"
                disabled={busy}
                onClick={() => void run()}
              >
                {busy ? (
                  <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <LanguagesIcon className="size-3.5" aria-hidden />
                )}
                {busy ? 'Translating…' : 'Translate'}
              </button>
            </div>
          </>
        )}
        {error ? (
          <div role="alert" className="space-y-1">
            <p className="text-[length:var(--fs-xs)] text-bad">{error}</p>
            {connectAi && isOpenAIKeyError(error) ? (
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                onClick={() =>
                  connectAi.openConnectAi({
                    reason: 'Connect your LLM provider to translate this résumé.',
                    onConnected: () => void run(),
                  })
                }
              >
                Connect LLM provider
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </PipelineDialog>
  );
}
