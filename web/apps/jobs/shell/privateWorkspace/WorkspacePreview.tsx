import { useEffect, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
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
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: Infinity, gcTime: 0 },
        },
      }),
  );
  const name = file.path.split('/').pop() ?? file.path;
  const kind = previewKind(file);
  const [error, setError] = useState('');
  const page = Number(/^page=(\d{1,6})$/.exec(anchor ?? '')?.[1] ?? 1);
  const previewQuery = useQuery(
    {
      queryKey: ['private', 'preview', file.id, file.sha256, kind],
      enabled: Boolean(kind),
      queryFn: async ({ signal }): Promise<Blob | string> => {
        const blob = await readFile(file, signal);
        signal.throwIfAborted();
        if (kind === 'text' || kind === 'document') {
          return kind === 'document' ? await documentText(blob, name, signal) : await blob.text();
        }
        if (kind === 'pdf') return blob;
        return URL.createObjectURL(blob.slice(0, blob.size, kind!));
      },
    },
    queryClient,
  );
  const data = previewQuery.isFetching || previewQuery.isError ? undefined : previewQuery.data;
  const displayError =
    error ||
    (previewQuery.isError && !previewQuery.isFetching
      ? 'Unable to preview this file. Use Original to download it.'
      : '');
  useEffect(() => {
    const value = previewQuery.data;
    if (typeof value !== 'string' || !value.startsWith('blob:')) return;
    return () => {
      URL.revokeObjectURL(value);
    };
  }, [previewQuery.data]);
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
        ) : displayError ? (
          <div role="alert">
            {displayError}{' '}
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => {
                setError('');
                void previewQuery.refetch();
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
