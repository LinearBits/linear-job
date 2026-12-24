import {
  BracesIcon,
  CheckIcon,
  ClipboardCopyIcon,
  CloudUploadIcon,
  FileCode2Icon,
  GlobeIcon,
  Loader2Icon,
  PrinterIcon,
} from 'lucide-react';
import type { ResumeMapping } from '../data/resumesApi';
import { downloadTextFile, jsonResume, resumeLatex, resumeMarkdown } from './resumeMarkdown';
import { resumeStandaloneHtml } from './resumePortableImport';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';

export function ResumeExportMoreFormats({
  stem,
  title,
  mapping,
  exportMapping,
  plainText,
  redactContact,
  copiedId,
  isGuest,
  readOnly,
  storageFormat,
  storageExporting,
  savingAndExporting,
  serverExportBlocked,
  onCopyText,
  onSetStorageFormat,
  onExportStorage,
}: {
  stem: string;
  title: string;
  mapping: ResumeMapping;
  exportMapping: ResumeMapping;
  plainText: string;
  redactContact: boolean;
  copiedId: string | null;
  isGuest: boolean;
  readOnly: boolean;
  storageFormat: 'docx' | 'pdf';
  storageExporting: boolean;
  savingAndExporting: boolean;
  serverExportBlocked?: string | undefined;
  onCopyText: (id: string, value: string, label: string) => void;
  onSetStorageFormat: (fmt: 'docx' | 'pdf') => void;
  onExportStorage: () => void;
}) {
  return (
    <div className="grid gap-1">
      <p className="text-[length:var(--fs-2xs)] font-medium text-ink3">More formats</p>
      <div className="rstudio-export-rows" role="group" aria-label="More formats">
        <button
          tabIndex={0}
          type="button"
          onClick={() =>
            downloadTextFile(`${stem}.tex`, resumeLatex(exportMapping), 'application/x-tex')
          }
          className="rstudio-export-tile rstudio-export-tile--row"
        >
          <FileCode2Icon className="h-4 w-4" aria-hidden />
          <span>
            <strong>LaTeX (.tex)</strong>
            <small>{redactContact ? 'Redacted Overleaf source' : 'For Overleaf or TeX'}</small>
          </span>
        </button>

        <button
          tabIndex={0}
          type="button"
          onClick={() =>
            downloadTextFile(`${stem}.md`, resumeMarkdown(exportMapping), 'text/markdown')
          }
          className="rstudio-export-tile rstudio-export-tile--row"
        >
          <FileCode2Icon className="h-4 w-4" aria-hidden />
          <span>
            <strong>Markdown</strong>
            <small>{redactContact ? 'Redacted plain text file' : 'Plain text with headings'}</small>
          </span>
        </button>

        <button
          tabIndex={0}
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
          <BracesIcon className="h-4 w-4" aria-hidden />
          <span>
            <strong>JSON Resume</strong>
            <small>{redactContact ? 'Redacted open format' : 'Open résumé format'}</small>
          </span>
        </button>

        <button
          tabIndex={0}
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
          <GlobeIcon className="h-4 w-4" aria-hidden />
          <span>
            <strong>HTML page</strong>
            <small>{redactContact ? 'Redacted single web page' : 'One printable web page'}</small>
          </span>
        </button>

        <button
          tabIndex={0}
          type="button"
          onClick={() => onCopyText('plain', plainText, 'Plain text résumé')}
          className="rstudio-export-tile rstudio-export-tile--row"
        >
          {copiedId === 'plain' ? (
            <CheckIcon className="h-4 w-4 text-good" aria-hidden />
          ) : (
            <ClipboardCopyIcon className="h-4 w-4" aria-hidden />
          )}
          <span>
            <strong>Copy plain text</strong>
            <small>For paste-only job forms</small>
          </span>
        </button>

        <button
          tabIndex={0}
          type="button"
          onClick={() => window.print()}
          className="rstudio-export-tile rstudio-export-tile--row"
        >
          <PrinterIcon className="h-4 w-4" aria-hidden />
          <span>
            <strong>Print</strong>
            <small>Your browser’s print dialog</small>
          </span>
        </button>

        {!isGuest && !readOnly ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              tabIndex={0}
              type="button"
              disabled={storageExporting || savingAndExporting || Boolean(serverExportBlocked)}
              title={serverExportBlocked}
              onClick={onExportStorage}
              className="rstudio-export-tile rstudio-export-tile--row flex-1"
            >
              {storageExporting ? (
                <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <CloudUploadIcon className="h-4 w-4" aria-hidden />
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
            <JobsSegmented
              label="Storage format"
              size="sm"
              value={storageFormat}
              options={[
                { id: 'docx', label: 'DOCX' },
                { id: 'pdf', label: 'PDF' },
              ]}
              onChange={onSetStorageFormat}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
