import { isPlaceholderSource } from '../library/resumeSummary';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  AlertTriangleIcon,
  CheckIcon,
  CircleDashedIcon,
  Columns2Icon,
  DownloadIcon,
  FileTextIcon,
  FileUpIcon,
  Loader2Icon,
  RotateCcwIcon,
  ScanEyeIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  getResumeSourceLayout,
  type Resume,
  type ResumeMapping,
  type ResumeSourceLayout,
  type ResumeVectorStatus,
} from '../data/resumesApi';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import { buildImportSteps, hasDesignSource, type SourceLayoutState } from './sourceReport';
import { SourcePageXray } from './SourceXray';
import {
  ImportSteps,
  MeasuredStyle,
  PageTabs,
  RoleLegend,
  SourceCompareDialog,
} from './SourcePanelParts';
import './source.css';

/** Loads the stored original's layout once per résumé and parse. */
export function useSourceLayout(resume: Resume): {
  layout: ResumeSourceLayout | null;
  state: SourceLayoutState;
  retry: () => void;
} {
  const runtime = useAppRuntime();
  const key = `${resume.id}:${resume.parsedAt ?? ''}:${resume.fileSha256 ?? ''}`;
  const wanted = hasDesignSource(resume);
  const query = useQuery(
    {
      queryKey: ['resumes', 'source-layout', key],
      queryFn: async (): Promise<ResumeSourceLayout | null> => {
        const res = await getResumeSourceLayout(resume.id);
        if (res.ok && res.data) return res.data;
        if (res.ok || /not found|404|no layout/i.test(res.error)) return null;
        throw new Error(res.error);
      },
      enabled: wanted,
      staleTime: 'static',
      gcTime: 10 * 60_000,
      networkMode: 'always',
    },
    runtime.queryClient,
  );

  const retry = () => {
    void query.refetch();
  };
  if (!wanted) return { layout: null, state: 'none', retry };
  if (query.isError) return { layout: null, state: 'error', retry };
  if (query.data === undefined) return { layout: null, state: 'loading', retry };
  return { layout: query.data, state: query.data ? 'ready' : 'none', retry };
}

/**
 * The File panel: how the upload was read, step by step, the page as it was
 * read (every line tinted by what it became), the design that was measured,
 * and the one-click way back to that look.
 */
export function SourcePanel({
  resume,
  mapping,
  isGuest,
  readOnly,
  vector,
  parseNotice,
  onRestoreOriginal,
  onHoverSection,
  onSelectSection,
  onDownloadOriginal,
  onUpdateFromFile,
  updateFromFileBlocked,
}: {
  resume: Resume;
  mapping: ResumeMapping;
  isGuest: boolean;
  readOnly: boolean;
  vector?: ResumeVectorStatus | null | undefined;
  /** The draft-status notice (what to check, read again), shown above the steps. */
  parseNotice?: ReactNode;
  onRestoreOriginal?: ((layout: ResumeSourceLayout | null) => void) | undefined;
  onHoverSection?: ((section: string | null) => void) | undefined;
  onSelectSection?: ((section: string) => void) | undefined;
  onDownloadOriginal?: (() => void) | undefined;
  onUpdateFromFile?: (() => void) | undefined;
  /** Why Update from file is off (a tailored draft is on the page). */
  updateFromFileBlocked?: string | undefined;
}) {
  const { layout, state, retry } = useSourceLayout(resume);
  const [page, setPage] = useState(0);
  const [showRoles, setShowRoles] = useState(true);
  const [compareOpen, setCompareOpen] = useState(false);
  const [spot, setSpot] = useState<string | null>(null);
  const steps = useMemo(
    () => buildImportSteps({ resume, mapping, layout, layoutState: state, vector, isGuest }),
    [isGuest, layout, mapping, resume, state, vector],
  );
  const hover = (section: string | null) => {
    setSpot(section);
    onHoverSection?.(section);
  };
  useEffect(() => () => onHoverSection?.(null), [onHoverSection]);

  const fromFile = !isPlaceholderSource(resume);
  const usingOriginal = mapping.templateId === 'original';
  const canRestore = !readOnly && Boolean(onRestoreOriginal) && Boolean(layout?.style);
  const current = layout?.pages[Math.min(page, (layout?.pages.length ?? 1) - 1)];

  return (
    <div className="resume-studio-panel rsource">
      {fromFile ? (
        <div className="rsource-file">
          <FileTextIcon className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="rsource-file__name" title={resume.originalFilename}>
              {resume.originalFilename}
            </p>
            <p className="rsource-file__meta">{steps[0]?.summary}</p>
          </div>
          {onDownloadOriginal && !isGuest ? (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              data-icon-only
              onClick={onDownloadOriginal}
              aria-label="Download your original file"
              title="Download your original file"
            >
              <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
          {onUpdateFromFile && !readOnly ? (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              data-icon-only
              onClick={onUpdateFromFile}
              disabled={Boolean(updateFromFileBlocked)}
              aria-label="Update from a newer file"
              title={updateFromFileBlocked ?? 'Update from a newer file'}
            >
              <FileUpIcon className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      {parseNotice}

      <StudioCard title="How we read it">
        <ImportSteps steps={steps} />
      </StudioCard>

      {state === 'loading' ? (
        <p className="resume-panel__hint flex items-center gap-1.5" role="status">
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Measuring your file’s design…
        </p>
      ) : state === 'error' ? (
        <p className="resume-panel__hint flex items-center gap-1.5" role="alert">
          <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          Couldn’t read your file’s layout.
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft rstudio-mini ml-auto"
            onClick={retry}
          >
            <RotateCcwIcon className="h-3 w-3" aria-hidden />
            Try again
          </button>
        </p>
      ) : null}

      {layout && current ? (
        <StudioCard
          title="Your file, as read"
          aside={
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft rstudio-mini"
              onClick={() => setCompareOpen(true)}
            >
              <Columns2Icon className="h-3 w-3" aria-hidden />
              Side by side
            </button>
          }
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <label className="rsource-toggle">
              <input
                type="checkbox"
                checked={showRoles}
                onChange={(e) => setShowRoles(e.target.checked)}
              />
              <ScanEyeIcon className="h-3 w-3" aria-hidden />
              Tint by role
            </label>
            <PageTabs count={layout.pages.length} page={page} onChange={setPage} />
          </div>
          <div className="rsource-thumb">
            <SourcePageXray
              page={current}
              style={layout.style}
              index={page}
              showRoles={showRoles}
              activeSection={spot}
              onHoverSection={hover}
              onSelectSection={onSelectSection}
            />
          </div>
          {showRoles ? <RoleLegend layout={layout} /> : null}
          <p className="resume-panel__hint">
            Point at a line to light up its section on your page; choose it to edit there.
          </p>
        </StudioCard>
      ) : null}

      {layout ? (
        <StudioCard
          title="What we measured"
          aside={
            usingOriginal ? (
              <span className="resume-studio-card__count">
                <CheckIcon className="mr-0.5 inline h-3 w-3" aria-hidden />
                In use
              </span>
            ) : null
          }
        >
          <MeasuredStyle layout={layout} />
          {canRestore ? (
            <button
              tabIndex={0}
              type="button"
              className={cn(
                usingOriginal ? 'jobs-btn-soft' : 'jobs-btn-hue',
                'mt-2 w-full justify-center',
              )}
              onClick={() => onRestoreOriginal?.(layout)}
            >
              <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />
              {usingOriginal ? 'Undo my design changes' : 'Use original look'}
            </button>
          ) : null}
          {layout.notes.length > 0 ? (
            <ul className="rsource-notes">
              {layout.notes.map((note) => (
                <li key={note}>
                  <CircleDashedIcon className="h-3 w-3 shrink-0" aria-hidden />
                  {note}
                </li>
              ))}
            </ul>
          ) : null}
        </StudioCard>
      ) : null}

      {layout && compareOpen ? (
        <SourceCompareDialog
          open={compareOpen}
          onClose={() => setCompareOpen(false)}
          layout={layout}
          mapping={mapping}
          onRestore={canRestore ? () => onRestoreOriginal?.(layout) : undefined}
        />
      ) : null}
    </div>
  );
}
