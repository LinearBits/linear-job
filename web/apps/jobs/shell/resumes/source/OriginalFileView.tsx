import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  AlertTriangleIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  Loader2Icon,
  RotateCcwIcon,
} from 'lucide-react';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { fetchResumeSource, type Resume, type ResumeMapping } from '../data/resumesApi';
import { ResumeEntityPopoverLayer } from '../intel/InteractiveResumePreview';
import { isPlaceholderSource } from '../library/resumeSummary';
import { PdfPages, type PdfOpenFailure } from './PdfPages';
import { hasDesignSource } from './sourceReport';
import { useSourceLayout } from './SourcePanel';
import { SourcePageXray } from './SourceXray';
import './source.css';

/** What the studio's page area shows: the uploaded file, or the editable version built from it. */
export type ResumePageView = 'file' | 'edit';

const VIEW_KEY = 'jobs.resume.view.v1.';

/** The view last chosen for this résumé; the uploaded file until one is chosen. */
function readResumePageView(resumeId: string): ResumePageView {
  try {
    return window.localStorage.getItem(VIEW_KEY + resumeId) === 'edit' ? 'edit' : 'file';
  } catch {
    return 'file';
  }
}

/** The page view per résumé, remembered across visits. */
export function useResumePageView(
  resumeId: string,
): [ResumePageView, (view: ResumePageView) => void] {
  const [view, setViewState] = useState(() => readResumePageView(resumeId));
  const setView = useCallback(
    (next: ResumePageView) => {
      setViewState(next);
      try {
        window.localStorage.setItem(VIEW_KEY + resumeId, next);
      } catch {
        // This visit only.
      }
    },
    [resumeId],
  );
  return [view, setView];
}

/**
 * The résumé has an uploaded file of its own to show: a signed-in owner's
 * upload, not a guest draft or a blank/copied résumé minted from a stub.
 */
export function hasOriginalFile(
  resume: Pick<Resume, 'id' | 'fileSizeBytes' | 'originalFilename'>,
  { isGuest, owner }: { isGuest: boolean; owner: boolean },
): boolean {
  return (
    owner &&
    !isGuest &&
    !isLocalId(resume.id) &&
    (resume.fileSizeBytes ?? 0) > 0 &&
    !isPlaceholderSource(resume)
  );
}

function isPdf(resume: Pick<Resume, 'contentType' | 'originalFilename'>): boolean {
  return (
    resume.contentType.toLowerCase().includes('pdf') ||
    resume.originalFilename.toLowerCase().endsWith('.pdf')
  );
}

function isText(resume: Pick<Resume, 'contentType' | 'originalFilename'>): boolean {
  const name = resume.originalFilename.toLowerCase();
  return (
    resume.contentType.toLowerCase().startsWith('text/') ||
    name.endsWith('.txt') ||
    name.endsWith('.md') ||
    name.endsWith('.markdown')
  );
}

/** Android Chrome and a few others render no PDF in a frame (`pdfViewerEnabled` is false there). */
function pdfViewerOff(): boolean {
  return typeof navigator !== 'undefined' && navigator.pdfViewerEnabled === false;
}

type SourceBytes =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; url: string | null; blob: Blob | null; text: string | null };

/**
 * The uploaded bytes, cached per runtime in TanStack Query and exposed as an
 * object URL (made per view and revoked when it goes) or as text.
 */
function useSourceBytes(
  resume: Resume,
  as: 'pdf' | 'text',
): {
  bytes: SourceBytes;
  retry: () => void;
} {
  const runtime = useAppRuntime();
  const key = `${resume.id}:${resume.fileSha256 ?? ''}`;
  const query = useQuery(
    {
      queryKey: ['resumes', 'source-blob', key],
      queryFn: async ({ signal }) => {
        const res = await fetchResumeSource(resume.id, signal);
        if (!res.ok) throw new Error(res.error);
        return res.data;
      },
      staleTime: 'static',
      gcTime: 10 * 60_000,
      networkMode: 'always',
    },
    runtime.queryClient,
  );
  const textQuery = useQuery(
    {
      queryKey: ['resumes', 'source-text', key],
      queryFn: () => query.data!.text().catch(() => ''),
      enabled: as === 'text' && query.data !== undefined,
      staleTime: 'static',
      networkMode: 'always',
    },
    runtime.queryClient,
  );
  const [pdfView, setPdfView] = useState<{ blob: Blob; url: string | null } | null>(null);

  useEffect(() => {
    if (as !== 'pdf' || !query.data) {
      setPdfView(null);
      return;
    }
    const data = query.data;
    const blob =
      data.type === 'application/pdf' ? data : new Blob([data], { type: 'application/pdf' });
    const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
    setPdfView({ blob, url });
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [as, query.data]);

  const bytes: SourceBytes = query.isError
    ? {
        status: 'error',
        error: query.error instanceof Error ? query.error.message : 'Download failed',
      }
    : query.data === undefined
      ? { status: 'loading' }
      : as === 'text'
        ? textQuery.data === undefined
          ? { status: 'loading' }
          : { status: 'ready', url: null, blob: null, text: textQuery.data }
        : pdfView === null
          ? { status: 'loading' }
          : { status: 'ready', url: pdfView.url, blob: pdfView.blob, text: null };

  const retry = useCallback(() => {
    void query.refetch();
  }, [query]);

  return { bytes, retry };
}

/**
 * Your uploaded file ⇄ the editable version, as a small segmented control in
 * the command bar. The tooltips say what each is; the file never changes.
 */
export function ResumeViewSwitch({
  view,
  onChange,
  readOnly,
}: {
  view: ResumePageView;
  onChange: (view: ResumePageView) => void;
  readOnly: boolean;
}) {
  return (
    <div className="rstudio-viewswitch" role="group" aria-label="Page view">
      <button
        tabIndex={0}
        type="button"
        className="rstudio-viewswitch__btn"
        aria-pressed={view === 'file'}
        onClick={() => onChange('file')}
        title="Exactly as you uploaded it"
      >
        Your file
      </button>
      <button
        tabIndex={0}
        type="button"
        className="rstudio-viewswitch__btn"
        aria-pressed={view === 'edit'}
        onClick={() => onChange('edit')}
        aria-label={readOnly ? 'Rebuilt version' : 'Editable version'}
        title={
          readOnly
            ? 'Rebuilt from the file'
            : 'Built from your file — search, matching and tailoring use this version'
        }
      >
        {readOnly ? 'Rebuilt' : 'Editable'}
      </button>
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <p className="rstudio-file__status" role="status">
      <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
      {label}
    </p>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="rstudio-file__status" role="alert">
      <AlertTriangleIcon className="h-4 w-4 shrink-0" aria-hidden />
      Couldn’t load your file.
      <button tabIndex={0} type="button" className="jobs-btn-soft rstudio-mini" onClick={onRetry}>
        <RotateCcwIcon className="h-3 w-3" aria-hidden />
        Try again
      </button>
    </p>
  );
}

function FileCard({
  filename,
  message,
  openUrl,
  onDownload,
}: {
  filename: string;
  message: string;
  openUrl?: string | null | undefined;
  onDownload?: (() => void) | undefined;
}) {
  return (
    <div className="rstudio-file__card">
      <FileTextIcon className="h-6 w-6 text-ink3" aria-hidden />
      <p className="rstudio-file__name">{filename}</p>
      <p className="rstudio-file__message">{message}</p>
      <div className="rstudio-file__actions">
        {openUrl ? (
          <a className="jobs-btn-hue" href={openUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLinkIcon className="h-3.5 w-3.5" aria-hidden />
            Open file
          </a>
        ) : null}
        {onDownload ? (
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onDownload}>
            <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
            Download
          </button>
        ) : null}
      </div>
    </div>
  );
}

function PdfFile({
  resume,
  onDownload,
}: {
  resume: Resume;
  onDownload?: (() => void) | undefined;
}) {
  const { bytes, retry } = useSourceBytes(resume, 'pdf');
  const [failure, setFailure] = useState<{ blob: Blob; reason: PdfOpenFailure } | null>(null);
  const filename = resume.originalFilename;
  if (bytes.status === 'loading') return <Loading label="Loading your file…" />;
  if (bytes.status === 'error') return <Failed onRetry={retry} />;
  const failed = failure && failure.blob === bytes.blob ? failure.reason : null;
  if (failed === 'password') {
    return (
      <FileCard
        filename={filename}
        message="This PDF is password-protected, so it can’t be shown here. Download it to open it."
        onDownload={onDownload}
      />
    );
  }
  // pdf.js could not open it: the browser's own viewer may still manage.
  if (!bytes.blob || failed === 'unreadable') {
    if (pdfViewerOff() || !bytes.url) {
      return (
        <FileCard
          filename={filename}
          message="We can’t draw this PDF here. Open or download it to see it as uploaded."
          openUrl={bytes.url}
          onDownload={onDownload}
        />
      );
    }
    return (
      <iframe
        className="rstudio-file__frame"
        src={`${bytes.url}#view=FitH`}
        title={`Your file: ${filename}`}
      />
    );
  }
  const blob = bytes.blob;
  return (
    <>
      <PdfPages
        data={blob}
        filename={filename}
        onFailure={(reason) => setFailure({ blob, reason })}
      />
      {bytes.url ? (
        <p className="rstudio-file__note rstudio-file__note--end">
          <a href={bytes.url} target="_blank" rel="noopener noreferrer">
            <ExternalLinkIcon className="h-3 w-3" aria-hidden />
            Open in a new tab
          </a>{' '}
          to search or print it.
        </p>
      ) : null}
    </>
  );
}

function TextFile({ resume }: { resume: Resume }) {
  const { bytes, retry } = useSourceBytes(resume, 'text');
  if (bytes.status === 'loading') return <Loading label="Loading your file…" />;
  if (bytes.status === 'error') return <Failed onRetry={retry} />;
  return (
    <pre
      className="rstudio-file__text"
      tabIndex={0}
      aria-label={`Your file: ${resume.originalFilename}`}
    >
      {bytes.text}
    </pre>
  );
}

/** A Word file: its own lines, as measured off it, page by page. */
function WordFile({
  resume,
  onDownload,
}: {
  resume: Resume;
  onDownload?: (() => void) | undefined;
}) {
  const { layout, state, retry } = useSourceLayout(resume);
  if (state === 'loading') return <Loading label="Loading your file…" />;
  if (state === 'error') return <Failed onRetry={retry} />;
  if (!layout || layout.pages.length === 0) {
    return (
      <FileCard
        filename={resume.originalFilename}
        message="We can’t show this file in the browser. Download it to see it as uploaded."
        onDownload={onDownload}
      />
    );
  }
  return (
    <>
      <p className="rstudio-file__note">
        A preview of your Word file — its lines as written. Word may space them a little
        differently; download it to see it exactly.
      </p>
      <div className="rstudio-file__pages">
        {layout.pages.map((page, index) => (
          <SourcePageXray
            key={index}
            page={page}
            style={layout.style}
            index={index}
            showRoles={false}
            className="rstudio-file__page"
          />
        ))}
      </div>
    </>
  );
}

/**
 * The uploaded file itself, in the studio's page area: a PDF drawn page by
 * page with pdf.js, a Word file as its measured lines, text as text. It never
 * changes — the editable version is what edits, matching and tailoring use.
 */
export function OriginalFileView({
  resume,
  mapping,
  onAddSkill,
  onDownload,
}: {
  resume: Resume;
  /** What was read from the file: its terms explain themselves on hover. */
  mapping: ResumeMapping;
  onAddSkill?: ((skillName: string) => void) | undefined;
  onDownload?: (() => void) | undefined;
}) {
  const kind = isPdf(resume)
    ? 'pdf'
    : hasDesignSource(resume)
      ? 'word'
      : isText(resume)
        ? 'text'
        : 'other';
  return (
    <section
      className="rstudio-stage rstudio-file"
      aria-label="Your uploaded file"
      data-kind={kind}
    >
      <ResumeEntityPopoverLayer
        mapping={mapping}
        className="rstudio-file__body"
        allowClickThrough
        onAddSkill={onAddSkill}
      >
        {kind === 'pdf' ? (
          <PdfFile resume={resume} onDownload={onDownload} />
        ) : kind === 'word' ? (
          <WordFile resume={resume} onDownload={onDownload} />
        ) : kind === 'text' ? (
          <TextFile resume={resume} />
        ) : (
          <FileCard
            filename={resume.originalFilename}
            message="We can’t show this kind of file in the browser. Download it to see it as uploaded."
            onDownload={onDownload}
          />
        )}
      </ResumeEntityPopoverLayer>
    </section>
  );
}
