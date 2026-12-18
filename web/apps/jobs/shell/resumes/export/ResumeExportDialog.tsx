import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Braces,
  Check,
  ClipboardCopy,
  CloudUpload,
  EyeOff,
  FileCode2,
  FileText,
  FileType2,
  Globe,
  Languages,
  Loader2,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { countLabel } from '@/lib/utils/plural';
import type { ResumeMapping } from '../data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { listResumePlaceholders } from '../ai/resumeAiDiff';
import { dateReport } from '../studio/resumeFixers';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import {
  downloadTextFile,
  jsonResume,
  resumeFileStem,
  resumeLatex,
  resumeMarkdown,
} from './resumeMarkdown';
import { resumePlainText } from './resumePlainText';
import { resumeStandaloneHtml } from './resumePortableImport';

interface PreflightCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export function ResumeExportDialog({
  open,
  onClose,
  title,
  mapping,
  pages,
  pageTarget,
  isDirty,
  isGuest,
  readOnly,
  exporting,
  exportingDocx,
  storageExporting,
  onSave,
  onExportPdf,
  onExportDocx,
  onExportStorage,
  onOpenShare,
  onOpenTranslate,
  serverExportBlocked,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  mapping: ResumeMapping;
  pages: number;
  pageTarget: number;
  isDirty: boolean;
  isGuest: boolean;
  readOnly: boolean;
  exporting: boolean;
  exportingDocx: boolean;
  storageExporting: boolean;
  onSave: () => Promise<unknown>;
  /** Given the export filename (no extension) and optional redaction flag. */
  onExportPdf: (fileStem: string, options?: { redactContact?: boolean }) => Promise<void> | void;
  onExportDocx: (fileStem: string, options?: { redactContact?: boolean }) => Promise<void> | void;
  onExportStorage: (
    format: 'docx' | 'pdf',
    options?: { redactContact?: boolean },
  ) => Promise<void> | void;
  onOpenShare?: (() => void) | undefined;
  onOpenTranslate?: (() => void) | undefined;
  /**
   * Why PDF, Word and storage are off: they render the saved résumé, and a
   * tailored draft on the page is not saved (see draftExportFor).
   */
  serverExportBlocked?: string | undefined;
}) {
  const titleId = useId();
  const stemId = useId();
  const { push: toast } = useToast();
  const [customStem, setCustomStem] = useState(() => resumeFileStem(title));
  const [redactContact, setRedactContact] = useState(false);
  const [storageFormat, setStorageFormat] = useState<'docx' | 'pdf'>('docx');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingAndExporting, setSavingAndExporting] = useState(false);
  const [redactedPdfBusy, setRedactedPdfBusy] = useState(false);

  useEffect(() => {
    if (open) setCustomStem(resumeFileStem(title));
  }, [open, title]);

  const stem = resumeFileStem(customStem || title);
  const exportMapping = useMemo<ResumeMapping>(
    () =>
      redactContact
        ? {
            ...mapping,
            contact: {
              name: mapping.contact?.name || 'Candidate',
              headline: mapping.contact?.headline ?? '',
              email: '',
              phone: '',
              location: '',
              links: [],
            },
          }
        : mapping,
    [mapping, redactContact],
  );
  // The dialog stays mounted under the editor: closed, it skips these scans on every keystroke.
  const placeholders = useMemo(
    () => (open ? listResumePlaceholders(mapping) : []),
    [open, mapping],
  );
  const datesMixed = useMemo(() => open && dateReport(mapping).mixed, [open, mapping]);
  const plainText = useMemo(
    () => (open ? resumePlainText(exportMapping) : ''),
    [open, exportMapping],
  );

  const checks: PreflightCheck[] = useMemo(
    () => [
      {
        id: 'contact',
        label: 'Contact header',
        ok: Boolean(mapping.contact?.name?.trim() && mapping.contact?.email?.trim()),
        detail:
          mapping.contact?.name?.trim() && mapping.contact?.email?.trim()
            ? 'Name and email present'
            : 'Add name and email so recruiters can reach you',
      },
      {
        id: 'placeholders',
        label: 'Unfilled placeholders',
        ok: placeholders.length === 0,
        detail:
          placeholders.length === 0
            ? 'Zero bracket placeholders'
            : `${placeholders.length} placeholder${placeholders.length === 1 ? '' : 's'} remaining`,
      },
      {
        id: 'pagefit',
        label: 'Page budget',
        ok: pages <= pageTarget + 0.05,
        detail: `${pages.toFixed(1)} pg (target ${pageTarget} pg)`,
      },
      {
        id: 'dates',
        label: 'Date formatting',
        ok: !datesMixed,
        detail: datesMixed ? 'Mixed date styles detected' : 'Consistent date style',
      },
      {
        id: 'ats',
        label: 'ATS plain-text yield',
        ok: plainText.length >= 250,
        detail: `${plainText.length} readable characters`,
      },
    ],
    [
      datesMixed,
      mapping.contact?.email,
      mapping.contact?.name,
      pageTarget,
      pages,
      placeholders.length,
      plainText.length,
    ],
  );

  const passedCount = checks.filter((c) => c.ok).length;
  const failedChecks = checks.filter((c) => !c.ok);

  const ensureSavedThen = async (run: () => Promise<void> | void) => {
    if (isDirty && !isGuest && !readOnly) {
      setSavingAndExporting(true);
      let saved: unknown = false;
      try {
        saved = await onSave();
      } catch {
        saved = false;
      } finally {
        setSavingAndExporting(false);
      }
      if (saved === false) {
        toast('Could not save your edits, so nothing was exported. Try again.', 'bad');
        return;
      }
    }
    await run();
  };

  const copiedTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);
  const copyText = (id: string, value: string, label: string) => {
    const failed = () => toast('Copy was blocked — use Markdown or HTML instead.', 'info');
    if (!navigator.clipboard?.writeText) {
      failed();
      return;
    }
    navigator.clipboard.writeText(value).then(() => {
      setCopiedId(id);
      toast(`${label} copied.`, 'good');
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1600);
    }, failed);
  };

  return (
    <ResumeDialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="rstudio-export-dialog max-w-5xl"
    >
      <JobsDialogHeader
        titleId={titleId}
        title="Preview and export"
        description="Check the page, then download it in the format you need."
        icon={FileText}
        hue="indigo"
        onClose={onClose}
        closeLabel="Close preview and export"
      />

      <div className="jobs-dialog__body rstudio-export-dialog__grid">
        {/* Left: Live paper preview */}
        <div className="rstudio-export-dialog__preview-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-2">
            <span
              className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] font-medium text-ink2"
              title={checks.map((c) => `${c.ok ? '✓' : '!'} ${c.label}: ${c.detail}`).join('\n')}
            >
              {passedCount === checks.length ? (
                <ShieldCheck className="h-3.5 w-3.5 text-good" aria-hidden />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-warn" aria-hidden />
              )}
              ATS check: {passedCount}/{countLabel(checks.length, 'check')} passed
            </span>
            <button
              type="button"
              aria-pressed={redactContact}
              onClick={() => setRedactContact((v) => !v)}
              className="resume-focus-chip inline-flex items-center gap-1"
              title="Preview or export with email, phone, location, and links hidden"
            >
              <EyeOff className="h-3 w-3" aria-hidden />
              {redactContact ? 'Contact details hidden' : 'Hide contact details'}
            </button>
          </div>
          <div className="rstudio-export-dialog__paper-wrap">
            <div className="rstudio-export-dialog__paper-scale">
              <ResumeTemplate mapping={mapping} redactContact={redactContact} />
            </div>
          </div>
        </div>

        {/* Right: Controls, preflight, formats */}
        <div className="rstudio-export-dialog__controls">
          <div>
            <label
              htmlFor={stemId}
              className="mb-1 block text-[length:var(--fs-xs)] font-medium text-ink3"
            >
              Export filename
            </label>
            <input
              id={stemId}
              value={customStem}
              onChange={(e) => setCustomStem(e.target.value)}
              placeholder={resumeFileStem(title)}
              maxLength={80}
              aria-describedby={`${stemId}-hint`}
              className="h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink"
            />
            <p id={`${stemId}-hint`} className="mt-1 text-[length:var(--fs-2xs)] text-ink3">
              Saves as {stem}.pdf / .docx
            </p>
          </div>

          {/* Passing checks fold into the summary above; only what needs fixing is listed. */}
          {failedChecks.length > 0 ? (
            <ul
              className="grid divide-y divide-[var(--jobs-hairline)] rounded-lg border border-[var(--jobs-hairline)]"
              aria-label="ATS checks to fix"
            >
              {failedChecks.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-2.5 py-1.5 text-[length:var(--fs-xs)]"
                >
                  <span className="flex items-center gap-1.5 font-medium text-ink">
                    <AlertTriangle className="h-3.5 w-3.5 text-warn" aria-hidden />
                    {c.label}
                  </span>
                  <span className="text-[length:var(--fs-2xs)] text-ink3">{c.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {serverExportBlocked ? (
            <p
              role="note"
              className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink2"
            >
              {serverExportBlocked}
            </p>
          ) : isDirty && !isGuest && !readOnly ? (
            <p className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[length:var(--fs-xs)] text-ink2">
              Unsaved edits are saved before a PDF or Word export.
            </p>
          ) : null}

          <div className="rstudio-export-formats" role="group" aria-label="Download formats">
            <button
              type="button"
              disabled={exporting || savingAndExporting || Boolean(serverExportBlocked)}
              title={serverExportBlocked}
              onClick={() => void ensureSavedThen(() => onExportPdf(stem, { redactContact }))}
              className="rstudio-export-tile rstudio-export-tile--primary"
            >
              {exporting || savingAndExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <FileText className="h-4 w-4" aria-hidden />
              )}
              <span>
                <strong>Selectable PDF</strong>
                <small>
                  {redactContact ? 'Redacts your contact details' : 'Print-ready, ATS-parseable'}
                </small>
              </span>
            </button>

            {!isGuest ? (
              <button
                type="button"
                disabled={exportingDocx || savingAndExporting || Boolean(serverExportBlocked)}
                title={serverExportBlocked}
                onClick={() => void ensureSavedThen(() => onExportDocx(stem, { redactContact }))}
                className="rstudio-export-tile"
              >
                {exportingDocx ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <FileType2 className="h-4 w-4" aria-hidden />
                )}
                <span>
                  <strong>Word (DOCX)</strong>
                  <small>
                    {redactContact ? 'Redacts your contact details' : 'Best for recruiter edits'}
                  </small>
                </span>
              </button>
            ) : null}

            {isGuest && redactContact ? (
              <button
                type="button"
                disabled={redactedPdfBusy}
                onClick={() => {
                  setRedactedPdfBusy(true);
                  void import('./selectableResumePdf')
                    .then(({ downloadSelectableResumePdf }) =>
                      downloadSelectableResumePdf(exportMapping, `${stem}-redacted`),
                    )
                    .then(() => toast('Downloaded anonymized redacted PDF.', 'good'))
                    .catch(() => toast('Could not build redacted PDF.', 'bad'))
                    .finally(() => setRedactedPdfBusy(false));
                }}
                className="rstudio-export-tile"
              >
                {redactedPdfBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <EyeOff className="h-4 w-4" aria-hidden />
                )}
                <span>
                  <strong>Redacted PDF</strong>
                  <small>No contact details</small>
                </span>
              </button>
            ) : null}
          </div>

          {/* The everyday two lead; the rest are one-line rows (their notes are tooltips). */}
          <div className="grid gap-1">
            <p className="text-[length:var(--fs-2xs)] font-medium text-ink3">More formats</p>
            <div className="rstudio-export-rows" role="group" aria-label="More formats">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(`${stem}.tex`, resumeLatex(exportMapping), 'application/x-tex')
                }
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                <FileCode2 className="h-4 w-4" aria-hidden />
                <span>
                  <strong>LaTeX (.tex)</strong>
                  <small>
                    {redactContact ? 'Redacted Overleaf source' : 'For Overleaf or TeX'}
                  </small>
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadTextFile(`${stem}.md`, resumeMarkdown(exportMapping), 'text/markdown')
                }
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                <FileCode2 className="h-4 w-4" aria-hidden />
                <span>
                  <strong>Markdown</strong>
                  <small>
                    {redactContact ? 'Redacted plain text file' : 'Plain text with headings'}
                  </small>
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${stem}.resume.json`,
                    `${JSON.stringify(jsonResume(exportMapping), null, 2)}\n`,
                    'application/json',
                  )
                }
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                <Braces className="h-4 w-4" aria-hidden />
                <span>
                  <strong>JSON Resume</strong>
                  <small>{redactContact ? 'Redacted open format' : 'Open résumé format'}</small>
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${stem}.html`,
                    resumeStandaloneHtml(mapping, title, { redactContact }),
                    'text/html',
                  )
                }
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                <Globe className="h-4 w-4" aria-hidden />
                <span>
                  <strong>HTML page</strong>
                  <small>
                    {redactContact ? 'Redacted single web page' : 'One printable web page'}
                  </small>
                </span>
              </button>

              <button
                type="button"
                onClick={() => copyText('plain', plainText, 'Plain text résumé')}
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                {copiedId === 'plain' ? (
                  <Check className="h-4 w-4 text-good" aria-hidden />
                ) : (
                  <ClipboardCopy className="h-4 w-4" aria-hidden />
                )}
                <span>
                  <strong>Copy plain text</strong>
                  <small>For paste-only job forms</small>
                </span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="rstudio-export-tile rstudio-export-tile--row"
              >
                <Printer className="h-4 w-4" aria-hidden />
                <span>
                  <strong>Print</strong>
                  <small>Your browser’s print dialog</small>
                </span>
              </button>

              {!isGuest && !readOnly ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={
                      storageExporting || savingAndExporting || Boolean(serverExportBlocked)
                    }
                    title={serverExportBlocked}
                    onClick={() =>
                      void ensureSavedThen(() => onExportStorage(storageFormat, { redactContact }))
                    }
                    className="rstudio-export-tile rstudio-export-tile--row flex-1"
                  >
                    {storageExporting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <CloudUpload className="h-4 w-4" aria-hidden />
                    )}
                    <span>
                      <strong>Save to storage ({storageFormat.toUpperCase()})</strong>
                      <small>
                        {redactContact
                          ? `Redacted ${storageFormat.toUpperCase()} to connected storage`
                          : `${storageFormat.toUpperCase()} copy to your connected storage`}
                      </small>
                    </span>
                  </button>
                  <div
                    className="inline-flex rounded-lg border border-edge bg-panel p-0.5 text-[11px]"
                    role="group"
                    aria-label="Storage format"
                  >
                    {(['docx', 'pdf'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        aria-pressed={storageFormat === fmt}
                        onClick={() => setStorageFormat(fmt)}
                        className={
                          storageFormat === fmt
                            ? 'rounded-md bg-[var(--accent)] px-2 py-1 font-medium text-white'
                            : 'rounded-md px-2 py-1 text-ink3 hover:text-ink'
                        }
                      >
                        {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {onOpenShare || onOpenTranslate ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-edge pt-3">
              {onOpenShare ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShare();
                  }}
                  className="jobs-btn-soft"
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden />
                  Share public link
                </button>
              ) : null}
              {onOpenTranslate ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTranslate();
                  }}
                  className="jobs-btn-soft"
                >
                  <Languages className="h-3.5 w-3.5" aria-hidden />
                  Translate résumé
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </ResumeDialog>
  );
}
