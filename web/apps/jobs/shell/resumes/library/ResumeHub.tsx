import { useMemo, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import {
  AlertTriangleIcon,
  ArrowDownAZIcon,
  ArrowUpDownIcon,
  ChartNoAxesColumnIncreasingIcon,
  CheckIcon,
  ClipboardPasteIcon,
  Clock3Icon,
  Columns2Icon,
  FilePlus2Icon,
  FileUpIcon,
  Layers3Icon,
  LayoutGridIcon,
  Loader2Icon,
  MonitorIcon,
  PlusIcon,
  RefreshCwIcon,
  Rows3Icon,
  SearchIcon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react';
import { JobsCommandRow, JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import {
  setHubActiveResume,
  useHubActiveResume,
} from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { ActionMenu } from '../ActionMenu';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import type { Resume, ResumeSummary } from '../data/resumesApi';
import type { ResumeOpenTarget } from '../useResumeStudioRouting';
import { useResumeFormats } from '../useResumeFormats';
import type { ResumeAddMode, ResumeEditorTab } from '../workspace/resumeWorkspaceTypes';
import { preloadResumeEditor } from '../ResumeEditorPanel';
import { ResumeCard } from './ResumeCard';
import { ResumeCompareDialog } from './ResumeCompareDialog';
import { ResumeIntake } from './ResumeIntake';
import { RolePreview, RoleStarters } from './RoleStarters';
import type { RoleBlueprint } from './roleBlueprints';
import type { ResumeCardInsight } from './useResumeCardInsights';
import './resumeHub.css';

const sorts = [
  { id: 'recent', label: 'Recent', icon: Clock3Icon },
  { id: 'strength', label: 'Strength', icon: ChartNoAxesColumnIncreasingIcon },
  { id: 'title', label: 'A–Z', icon: ArrowDownAZIcon },
] as const;
export interface LibraryView {
  query: string;
  sortBy: (typeof sorts)[number]['id'];
  layout: 'cards' | 'list';
}

export interface ResumeHubProps {
  resumes: readonly ResumeSummary[];
  insights: Readonly<Record<string, ResumeCardInsight | undefined>>;
  views?: ReactNode;
  notices?: ReactNode;
  /** The account's recently deleted résumés, under the slots. */
  recentlyDeleted?: ReactNode;
  fetching: boolean;
  listError: string;
  onRetry: () => void;
  uploadInputRef: RefObject<HTMLInputElement | null>;
  canCreate: boolean;
  canDownloadSource: boolean;
  canBrowseDirectory: boolean;
  useLocal: boolean;
  atLimit: boolean;
  sourceLimit?: number;
  creatingBlank: boolean;
  opening: { id: string; target: ResumeOpenTarget } | null;
  duplicatingId: string | null;
  library: LibraryView;
  onLibraryChange: (view: LibraryView) => void;
  onUploaded: (resume: Resume) => void;
  onStartBlank: (blueprint?: RoleBlueprint) => void;
  onAdd: (mode: ResumeAddMode) => void;
  onOpen: (summary: ResumeSummary, target: ResumeOpenTarget, panel?: ResumeEditorTab) => void;
  onRename: (summary: ResumeSummary, nextTitle: string) => Promise<boolean>;
  onDuplicate: (summary: ResumeSummary) => void;
  onDelete: (summary: ResumeSummary) => void;
  onDownloadSource: (summary: ResumeSummary) => void;
  onUpdateFromFile: (summary: ResumeSummary, file?: File) => void;
  onLoadResume: (id: string) => Promise<Resume | null>;
  onOpenSettings: () => void;
  onBrowseDirectory: () => void;
}

/** One library for both on-device and account résumés. */
export function ResumeHub(props: ResumeHubProps) {
  const sourceLimit = props.sourceLimit ?? MAX_SOURCE_RESUMES;
  const { resumes, insights, canCreate, useLocal, atLimit, library, fetching, listError } = props;
  const { query, sortBy, layout } = library;
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const hasResumes = resumes.length > 0;
  const canStart = canCreate && !atLimit && !listError && !fetching;
  const adding = props.creatingBlank || uploading || !!props.duplicatingId;
  const changeView = (patch: Partial<LibraryView>) =>
    props.onLibraryChange({ ...library, ...patch });
  // Home, Job Search and AI Apply share the default résumé.
  const storedDefaultId = useHubActiveResume();
  const defaultId = resumes.some((r) => r.id === storedDefaultId) ? storedDefaultId : null;
  const [compareOpen, setCompareOpen] = useState(false);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const { extensionSentence } = useResumeFormats();
  const trimmedQuery = query.trim();
  const multiple = resumes.length > 1;
  const compact = layout === 'list';
  const orderedResumes = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const filtered = resumes.filter((r) => {
      if (!q) return true;
      const ins = insights[r.id];
      return [r.title, r.originalFilename, ins?.role ?? ''].join(' ').toLowerCase().includes(q);
    });
    return filtered.sort((a, b) => {
      const aPin = a.id === defaultId ? 1 : 0;
      const bPin = b.id === defaultId ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (sortBy === 'strength') {
        return (insights[b.id]?.strength ?? -1) - (insights[a.id]?.strength ?? -1);
      }
      if (sortBy === 'title') {
        return a.title.localeCompare(b.title);
      }
      return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
    });
  }, [defaultId, insights, trimmedQuery, resumes, sortBy]);

  const handleCardDrop = (summary: ResumeSummary, event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragTargetId(null);
    if (!canCreate || adding) return;
    const file = event.dataTransfer.files?.[0];
    if (file) props.onUpdateFromFile(summary, file);
  };

  const start = (role?: RoleBlueprint) => {
    if (!canStart || adding) return;
    setPreview(null);
    props.onStartBlank(role);
  };

  const intake = (
    <ResumeIntake
      compact={hasResumes}
      inputRef={props.uploadInputRef}
      onUploaded={props.onUploaded}
      onOpenSettings={props.onOpenSettings}
      onPasteText={() => props.onAdd('paste')}
      disabled={adding && !uploading}
      atLimit={atLimit}
      sourceLimit={sourceLimit}
      onBusyChange={setUploading}
    />
  );

  const viewSwitch = (
    <JobsSegmented
      label="Résumé layout"
      size="sm"
      className="resume-hub__layout"
      value={layout}
      onChange={(value) => changeView({ layout: value })}
      options={[
        { id: 'cards', label: 'Cards', icon: LayoutGridIcon },
        { id: 'list', label: 'List', icon: Rows3Icon },
      ]}
    />
  );

  return (
    <>
      <div className="resume-hub" data-saved={hasResumes || undefined}>
        <JobsCommandRow
          title="Résumé Studio"
          headingLevel={1}
          hue="indigo"
          className="resume-hub__bar"
          views={props.views}
          status={
            (!fetching && !listError) || hasResumes ? (
              <span
                className="resume-hub__meter"
                title={`${resumes.length} of ${sourceLimit} résumé slots used`}
              >
                <span>
                  {resumes.length} of {sourceLimit} used
                </span>
              </span>
            ) : undefined
          }
          actions={
            <>
              {hasResumes && fetching ? (
                <Loader2Icon className="size-4 animate-spin" aria-label="Refreshing résumés" />
              ) : null}
              {hasResumes ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() =>
                    openJobsTool('resume-fit-matrix', { resumeId: defaultId ?? resumes[0]?.id })
                  }
                  className="jobs-btn-soft"
                  title="Compare résumé fit and audit bullet impact"
                >
                  <SparklesIcon size={15} aria-hidden />
                  <span>Fit &amp; Audit</span>
                </button>
              ) : null}
              {props.canBrowseDirectory ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={props.onBrowseDirectory}
                  className="jobs-btn-soft resume-hub__directory"
                  title="Browse public résumés"
                  aria-label="Browse public résumés"
                >
                  <UsersIcon size={15} aria-hidden />
                  <span>Public résumés</span>
                </button>
              ) : null}
              {canStart && !hasResumes ? (
                <button
                  tabIndex={adding ? -1 : 0}
                  type="button"
                  onClick={() => start()}
                  disabled={adding}
                  className="jobs-btn-soft"
                >
                  <FilePlus2Icon size={15} aria-hidden />
                  Start blank
                </button>
              ) : canStart ? (
                <ActionMenu
                  label="New résumé"
                  icon={PlusIcon}
                  size="sm"
                  variant="primary"
                  className="jobs-btn-hue"
                  disabled={adding}
                  items={[
                    {
                      id: 'upload',
                      label: 'Upload a file',
                      description: extensionSentence,
                      icon: FileUpIcon,
                      onSelect: () => {
                        if (props.uploadInputRef.current) props.uploadInputRef.current.click();
                        else props.onAdd('upload');
                      },
                    },
                    {
                      id: 'paste',
                      label: 'Paste profile text',
                      description: 'From LinkedIn or a résumé',
                      icon: ClipboardPasteIcon,
                      onSelect: () => props.onAdd('paste'),
                    },
                    {
                      id: 'blueprint',
                      label: 'Browse role starters',
                      description: 'Preview editable examples',
                      icon: Layers3Icon,
                      onSelect: () => setPreview(0),
                    },
                    {
                      id: 'blank',
                      label: 'Start blank',
                      icon: FilePlus2Icon,
                      onSelect: () => start(),
                    },
                  ]}
                />
              ) : null}
            </>
          }
        />
        {props.notices}
        {props.creatingBlank ? (
          <p role="status" className="resume-banner" data-tone="info">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            Creating your résumé…
          </p>
        ) : null}
        {fetching && !hasResumes ? (
          <div className="resume-landing__loading" role="status">
            <Loader2Icon className="size-5 animate-spin" aria-hidden />
            Loading your résumés…
          </div>
        ) : listError ? (
          <div className="resume-banner" data-tone="bad" role="alert">
            <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">Couldn’t load your résumés</p>
              <p className="text-ink3">{listError}</p>
            </div>
            <button tabIndex={0} type="button" onClick={props.onRetry} className="jobs-btn-soft">
              <RefreshCwIcon className="size-3.5" aria-hidden />
              Retry
            </button>
          </div>
        ) : null}
        {hasResumes ? (
          <section className="resume-hub__section" aria-label="Résumé library">
            <div className="resume-hub__toolbar">
              <h2>
                Your résumés{' '}
                <span className="resume-hub__usage">
                  {resumes.length} / {sourceLimit}
                </span>
              </h2>
              <div className="resume-hub__controls">
                {multiple || trimmedQuery ? (
                  <label className="resume-hub__search">
                    <SearchIcon size={15} aria-hidden />
                    <input
                      id="resume-library-filter"
                      name="resume-filter"
                      type="search"
                      disabled={uploading}
                      value={query}
                      onChange={(e) => changeView({ query: e.target.value })}
                      placeholder="Filter résumés"
                      aria-label="Filter résumés"
                    />
                  </label>
                ) : null}
                {multiple ? (
                  <>
                    <ActionMenu
                      label={sorts.find((entry) => entry.id === sortBy)!.label}
                      icon={ArrowUpDownIcon}
                      size="sm"
                      className="jobs-btn-soft resume-hub__sort"
                      ariaLabel="Sort résumés"
                      items={sorts.map(({ id, label, icon }) => ({
                        id,
                        label,
                        icon: sortBy === id ? CheckIcon : icon,
                        selected: sortBy === id,
                        onSelect: () => changeView({ sortBy: id }),
                      }))}
                    />
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => setCompareOpen(true)}
                      className="jobs-btn-soft resume-hub__compare"
                      aria-label="Compare"
                      title="Compare two résumés side by side"
                    >
                      <Columns2Icon size={15} aria-hidden />
                      <span>Compare</span>
                    </button>
                  </>
                ) : null}
                {viewSwitch}
              </div>
            </div>
            <div
              className="resume-hub__grid"
              role="list"
              aria-label="Your résumés"
              data-slots={resumes.length + (canStart ? 1 : 0)}
              data-compact={compact || undefined}
              onPointerOver={preloadResumeEditor}
              onFocus={preloadResumeEditor}
            >
              {trimmedQuery && orderedResumes.length === 0 ? (
                <div role="listitem" className="resume-hub__no-results">
                  <p role="status">No résumés match “{trimmedQuery}”.</p>
                  <button
                    tabIndex={0}
                    type="button"
                    className="jobs-btn-soft"
                    onClick={() => changeView({ query: '' })}
                  >
                    Clear filter
                  </button>
                </div>
              ) : null}
              {orderedResumes.map((summary) => {
                const isDefault = defaultId === summary.id;
                const isDragTarget = dragTargetId === summary.id;
                return (
                  <div
                    key={summary.id}
                    role="listitem"
                    className="resume-hub__slot"
                    data-drag={isDragTarget || undefined}
                    onDragOver={(e) => {
                      if (!canCreate || adding || !e.dataTransfer.types.includes('Files')) return;
                      e.preventDefault();
                      setDragTargetId(summary.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                        setDragTargetId(null);
                    }}
                    onDrop={(e) => handleCardDrop(summary, e)}
                  >
                    <ResumeCard
                      summary={summary}
                      insight={insights[summary.id]}
                      current={false}
                      canWrite={canCreate}
                      canDownloadSource={props.canDownloadSource}
                      opening={props.opening?.id === summary.id ? props.opening.target : null}
                      duplicating={props.duplicatingId === summary.id}
                      onOpen={() => props.onOpen(summary, 'editor')}
                      onTailor={() => props.onOpen(summary, 'tailor')}
                      onPractice={
                        canCreate ? () => props.onOpen(summary, 'editor', 'prepare') : undefined
                      }
                      onDownloadSource={() => props.onDownloadSource(summary)}
                      onRename={canCreate ? (next) => props.onRename(summary, next) : undefined}
                      onDuplicate={
                        canStart && !adding ? () => props.onDuplicate(summary) : undefined
                      }
                      onDelete={() => props.onDelete(summary)}
                      foldActions
                      isDefault={isDefault}
                      onMakeDefault={() => {
                        const previousDefaultId = defaultId;
                        setHubActiveResume(summary.id);
                        if (!props.useLocal) {
                          void platformFetchResult('/api/jobs/resumes/active', {
                            method: 'PUT',
                            body: JSON.stringify({ resumeId: summary.id }),
                          })
                            .then((res) => {
                              if (!res.ok) {
                                setHubActiveResume(previousDefaultId);
                                console.warn('Could not save default résumé:', res.error);
                              }
                            })
                            .catch((err) => {
                              setHubActiveResume(previousDefaultId);
                              console.warn('Could not save default résumé:', err);
                            });
                        }
                      }}
                      onInsights={
                        canCreate ? () => props.onOpen(summary, 'editor', 'meaning') : undefined
                      }
                      onImprove={
                        canCreate ? () => props.onOpen(summary, 'editor', 'review') : undefined
                      }
                      onMatches={
                        canCreate ? () => props.onOpen(summary, 'editor', 'matches') : undefined
                      }
                      onUpdateFile={canCreate ? () => props.onUpdateFromFile(summary) : undefined}
                    />

                    {isDragTarget ? (
                      <div className="resume-hub__drop-overlay" aria-hidden>
                        <SparklesIcon className="h-4 w-4" />
                        Drop file to merge updates into “{summary.title}”
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {!trimmedQuery && canStart ? (
                <div role="listitem" className="resume-hub__add">
                  {intake}
                </div>
              ) : null}
            </div>
            {atLimit && canCreate ? (
              <p className="resume-hub__limit">
                All {sourceLimit} slots are full. You can still tailor a copy for each job.
              </p>
            ) : null}
          </section>
        ) : canStart ? (
          <section aria-label="Build your first tailored résumé">{intake}</section>
        ) : !fetching && !listError && !canCreate ? (
          <div className="resume-hub__no-results">
            <UsersIcon size={24} aria-hidden />
            <h2>Explore public résumés</h2>
            <p>Browse examples from the community. Upgrade to Starter to save your own.</p>
          </div>
        ) : null}
        {canStart && (!hasResumes || !trimmedQuery) ? (
          <section aria-label="Role starters" className="resume-hub__section">
            <div className="resume-hub__toolbar">
              <h2>
                <Layers3Icon size={18} aria-hidden />
                Role starters
              </h2>
              {!hasResumes ? viewSwitch : null}
            </div>
            <RoleStarters
              compact={compact}
              shortcuts={hasResumes}
              onPreview={setPreview}
              onStart={start}
              disabled={adding}
            />
          </section>
        ) : null}
        {props.recentlyDeleted}
        {useLocal ? (
          <p className="resume-hub__device">
            <MonitorIcon size={14} aria-hidden />
            Saved on this device
          </p>
        ) : null}
      </div>
      {canStart && preview !== null ? (
        <RolePreview
          index={preview}
          onChange={setPreview}
          onClose={() => setPreview(null)}
          onStart={start}
          disabled={adding}
        />
      ) : null}
      {compareOpen && resumes.length > 1 ? (
        <ResumeCompareDialog
          open
          onClose={() => setCompareOpen(false)}
          resumes={
            trimmedQuery
              ? [...orderedResumes, ...resumes.filter((entry) => !orderedResumes.includes(entry))]
              : orderedResumes
          }
          load={props.onLoadResume}
        />
      ) : null}
    </>
  );
}
