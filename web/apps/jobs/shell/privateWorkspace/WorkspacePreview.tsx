import { useEffect, useState } from 'react';
import { DownloadIcon, FileTextIcon } from 'lucide-react';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { PdfPages } from '@jobs/shell/resumes/source/PdfPages';
import { formatFileSize } from '@jobs/shell/resumes/data/resumeFormats';
import { downloadUrl, readFile } from './workspaceApi';
import type { WorkspaceFile } from './workspaceTypes';

export function OriginalDownload({ file }: { file: WorkspaceFile }) {
  return (
    <a
      className="jobs-btn-soft"
      href={downloadUrl(file)}
      download
      rel="noreferrer"
      aria-label="Download original"
      title="Download original"
    >
      <DownloadIcon aria-hidden className="size-4" />
      <span className="hidden sm:inline">Original</span>
    </a>
  );
}

function previewKind(file: WorkspaceFile) {
  if (/\.pdf$/i.test(file.path)) return 'pdf';
  if (/\.(png|jpe?g)$/i.test(file.path))
    return /\.png$/i.test(file.path) ? 'image/png' : 'image/jpeg';
  if (/\.heic$/i.test(file.path)) return 'image/heic';
  if (/\.tiff?$/i.test(file.path)) return 'image/tiff';
  if (/\.(docx|odt|rtf)$/i.test(file.path) && file.size <= 25 * 1024 * 1024) return 'document';
  if (/\.(txt|md|csv|eml)$/i.test(file.path) && file.size <= 4 * 1024 * 1024) return 'text';
  return null;
}

// Use only the in-tab document reader. No résumé intake, AI or file upload.
async function documentText(blob: Blob, name: string, signal: AbortSignal) {
  const [{ extractResumeFile }, { findFileFormat, SUPPORTED_FORMATS }] = await Promise.all([
    import('@jobs/shell/resume-parser/extract'),
    import('@jobs/shell/resume-parser/lib/fileIntake'),
  ]);
  const format = findFileFormat({ name }, SUPPORTED_FORMATS);
  if (!format || blob.size > format.maxBytes) throw new Error('Unsupported document');
  signal.throwIfAborted();
  const result = await extractResumeFile(new File([blob], name), format, signal);
  return result.text;
}

export function WorkspacePreview({
  file,
  anchor,
  close,
}: {
  file: WorkspaceFile;
  anchor?: string;
  close: () => void;
}) {
  const name = file.path.split('/').pop() ?? file.path;
  const kind = previewKind(file);
  const [data, setData] = useState<Blob | string>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const page = Number(/^page=(\d{1,6})$/.exec(anchor ?? '')?.[1] ?? 1);
  useEffect(() => {
    if (!kind) return;
    const request = new AbortController();
    let url: string | undefined;
    void readFile(file, request.signal)
      .then(async (blob) => {
        if (request.signal.aborted) return;
        if (kind === 'text' || kind === 'document') {
          const text =
            kind === 'document'
              ? await documentText(blob, name, request.signal)
              : await blob.text();
          if (!request.signal.aborted) setData(text);
        } else if (kind === 'pdf') {
          setData(blob);
        } else {
          url = URL.createObjectURL(blob.slice(0, blob.size, kind));
          setData(url);
        }
      })
      .catch(() => {
        if (!request.signal.aborted)
          setError('Unable to preview this file. Use Original to download it.');
      });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, kind, name, attempt]);
  return (
    <SideSheet
      title={name}
      icon={FileTextIcon}
      subtitle={formatFileSize(file.size)}
      size="lg"
      onClose={close}
      actions={<OriginalDownload file={file} />}
    >
      <div className="jw-preview">
        {!kind ? (
          <p>Download the original to open this file on your device.</p>
        ) : error ? (
          <div role="alert">
            {error}{' '}
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => {
                setData(undefined);
                setError('');
                setAttempt((n) => n + 1);
              }}
            >
              Retry
            </button>
          </div>
        ) : data === undefined ? (
          <p role="status">Opening file…</p>
        ) : typeof data !== 'string' ? (
          <PdfPages
            data={data}
            filename={name}
            initialPage={page}
            onFailure={(reason) =>
              setError(
                reason === 'password'
                  ? 'Download the original to enter its password.'
                  : 'PDF preview unavailable.',
              )
            }
          />
        ) : kind === 'text' || kind === 'document' ? (
          <>
            {kind === 'document' && (
              <p className="mb-3 text-xs text-ink3">
                Text preview · Download the original for formatting and images.
              </p>
            )}
            <pre>{data}</pre>
          </>
        ) : (
          <img
            src={data}
            alt={name}
            onError={() =>
              setError('This browser can’t display the image. Use Original to download it.')
            }
          />
        )}
      </div>
    </SideSheet>
  );
}
