import { useMemo, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  Columns2,
  FilePlus2,
  FileUp,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import {
  setHubActiveResume,
  useHubActiveResume,
} from '@jobs/shell/hub/resume-lab/hubActiveResumeStore';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { ActionMenu } from '../ActionMenu';
import type { Resume, ResumeSummary } from '../data/resumesApi';
import { PasteProfileImport } from '../PasteProfileImport';
import type { ResumeOpenTarget } from '../useResumeStudioRouting';
import { useResumeFormats } from '../useResumeFormats';
import type { ResumeAddMode, ResumeEditorTab } from '../workspace/resumeWorkspaceTypes';
import { ResumeCard } from './ResumeCard';
import { ResumeCompareDialog } from './ResumeCompareDialog';
import { ResumeIntake } from './ResumeIntake';
import { ROLE_BLUEPRINTS, type RoleBlueprint } from './roleBlueprints';
import type { ResumeCardInsight } from './useResumeCardInsights';

type SortMode = 'recent' | 'strength' | 'title';

export interface ResumeHubProps {
  resumes: readonly ResumeSummary[];
  insights: Readonly<Record<string, ResumeCardInsight | undefined>>;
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
  creatingBlank: boolean;
  opening: { id: string; target: ResumeOpenTarget } | null;
  duplicatingId: string | null;
  pasteOpen: boolean;
  onPasteOpenChange: (open: boolean) => void;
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
  ensureSignedIn: () => Promise<string | null>;
  onBrowseDirectory: () => void;
}

/**
 * Selection-first 4-Slot Studio Hub (`/jobs/resumes`):
 * Always lets the user see, compare, organize, update, or pick one of their
 * up-to-4 résumés before entering the focused Resume Editor.
 */
export function ResumeHub(props: ResumeHubProps) {
  const { resumes, insights, canCreate, useLocal, atLimit, pasteOpen, onPasteOpenChange } = props;

  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('recent');
  // The default résumé is the one Home, matches and AI Apply rank jobs against:
  // one shared choice, not a hub-only sort pin.
  const storedDefaultId = useHubActiveResume();
  const defaultId = resumes.some((r) => r.id === storedDefaultId) ? storedDefaultId : null;
  const [compareOpen, setCompareOpen] = useState(false);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [blueprintsOpen, setBlueprintsOpen] = useState(false);
  const { extensionSentence } = useResumeFormats();

  const intakeBlocked = !canCreate || atLimit || props.fetching;
  const openSlots = Math.max(0, MAX_SOURCE_RESUMES - resumes.length);
  const trimmedQuery = query.trim();

  const orderedResumes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = resumes.filter((r) => {
      if (!q) return true;
      const ins = insights[r.id];
      return [r.title, r.originalFilename, ins?.role ?? ''].join(' ').toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => {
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
  }, [defaultId, insights, query, resumes, sortBy]);

  const handleCardDrop = (summary: ResumeSummary, event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragTargetId(null);
    if (!canCreate) return;
    const file = event.dataTransfer.files?.[0];
    if (file) props.onUpdateFromFile(summary, file);
  };

  return (
    <>
      <div {...tourAnchor(TOUR_ANCHORS.jobsSection)} className="resume-landing__bar">
        <JobsCommandRow
          title="Résumé Studio"
          headingLevel={1}
          hue="indigo"
          subtitle={
            resumes.length > 0
              ? undefined
              : `Keep up to ${MAX_SOURCE_RESUMES} résumés, one for each kind of role you apply for`
          }
          actions={
            <>
              {resumes.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setCompareOpen(true)}
                  className="jobs-btn-soft"
                  title="Compare two résumés side by side"
                >
                  <Columns2 className="h-3.5 w-3.5" aria-hidden />
                  <span>Compare</span>
                </button>
              ) : null}
              {props.canBrowseDirectory ? (
                <button
                  type="button"
                  onClick={props.onBrowseDirectory}
                  className="jobs-btn-soft"
                  title="Browse public résumés"
                  aria-label="Browse public résumés"
                >
                  <Users className="h-3.5 w-3.5" aria-hidden />
                  <span className="hidden md:inline">Browse public résumés</span>
                </button>
              ) : null}
              {canCreate ? (
                <ActionMenu
                  label="New résumé"
                  icon={Plus}
                  size="sm"
                  labelClassName="sr-only sm:not-sr-only"
                  variant="primary"
                  className="jobs-btn-hue"
                  items={[
                    {
                      id: 'upload',
                      label: 'Upload a file',
                      description: extensionSentence,
                      icon: FileUp,
                      disabled: intakeBlocked,
                      onSelect: () => props.onAdd('upload'),
                    },
                    {
                      id: 'paste',
                      label: 'Paste profile text',
                      description: 'From LinkedIn or any résumé',
                      icon: ClipboardPaste,
                      disabled: intakeBlocked,
                      onSelect: () => onPasteOpenChange(true),
                    },
                    {
                      id: 'blueprint',
                      label: 'Role blueprint',
                      description: 'A starter layout for your track',
                      icon: Layers,
                      disabled: intakeBlocked || props.creatingBlank,
                      onSelect: () => setBlueprintsOpen((v) => !v),
                    },
                    {
                      id: 'blank',
                      label: 'Start blank',
                      description: 'Fill in every section yourself',
                      icon: FilePlus2,
                      disabled: intakeBlocked || props.creatingBlank,
                      onSelect: () => props.onStartBlank(),
                    },
                  ]}
                />
              ) : null}
            </>
          }
        />
      </div>

      <div className="resume-hub">
        {props.notices}

        {props.creatingBlank ? (
          <p role="status" className="resume-banner" data-tone="info">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Creating your résumé…
          </p>
        ) : null}

        {pasteOpen && canCreate && !atLimit ? (
          <PasteProfileImport
            onImported={(resume) => {
              onPasteOpenChange(false);
              props.onUploaded(resume);
            }}
            onOpenSettings={props.onOpenSettings}
            onClose={() => onPasteOpenChange(false)}
            ensureSignedIn={props.ensureSignedIn}
            useLocal={useLocal}
          />
        ) : null}

        {blueprintsOpen && canCreate && !atLimit ? (
          <section className="resume-hub__blueprints" aria-label="Role blueprints">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[length:var(--fs-sm)] font-semibold text-ink">
                  Start from a role blueprint
                </h2>
                <p className="text-[length:var(--fs-xs)] text-ink3">
                  A ready layout with sample bullets you edit in place.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBlueprintsOpen(false)}
                className="jobs-btn-soft"
              >
                Hide
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {ROLE_BLUEPRINTS.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  disabled={props.creatingBlank}
                  onClick={() => {
                    setBlueprintsOpen(false);
                    props.onStartBlank(bp);
                  }}
                  className="resume-hub__blueprint-tile"
                >
                  <strong className="text-[length:var(--fs-xs)] text-ink">{bp.label}</strong>
                  <span className="text-[length:var(--fs-2xs)] text-ink3">{bp.blurb}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {props.fetching ? (
          <div className="resume-landing__loading" role="status">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            Loading your résumés…
          </div>
        ) : props.listError ? (
          <div className="resume-banner" data-tone="bad" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">Couldn’t load your résumés</p>
              <p className="text-ink3">{props.listError}</p>
            </div>
            <button type="button" onClick={props.onRetry} className="jobs-btn-soft">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* Capacity + filter/sort */}
            <div className="resume-hub__toolbar">
              <div
                className="resume-hub__meter"
                aria-label={`${resumes.length} of ${MAX_SOURCE_RESUMES} résumé slots used`}
              >
                <div className="resume-hub__meter-dots" aria-hidden>
                  {Array.from({ length: MAX_SOURCE_RESUMES }).map((_, idx) => (
                    <span
                      key={idx}
                      className="resume-hub__meter-dot"
                      data-filled={idx < resumes.length || undefined}
                    />
                  ))}
                </div>
                <span className="text-[length:var(--fs-xs)] font-semibold text-ink">
                  {resumes.length} of {MAX_SOURCE_RESUMES} used
                </span>
                {useLocal ? <span className="resume-chip">Saved on this device</span> : null}
              </div>

              {resumes.length > 0 ? (
                <div className="resume-hub__filters">
                  <label className="resume-hub__search">
                    <Search className="h-3.5 w-3.5 text-ink3" aria-hidden />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter résumés…"
                      aria-label="Filter résumés"
                    />
                  </label>
                  <div className="flex items-center gap-1" role="group" aria-label="Sort résumés">
                    {(
                      [
                        ['recent', 'Recent'],
                        ['strength', 'Strength'],
                        ['title', 'A–Z'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={sortBy === id}
                        onClick={() => setSortBy(id)}
                        className="resume-hub__sort"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {resumes.length === 0 ? (
              <div className="resume-landing__hero">
                <section className="resume-landing__story">
                  <h2 className="resume-landing__title">
                    {canCreate ? 'Build your first tailored résumé' : 'Explore public résumés'}
                  </h2>
                  <p className="resume-landing__lede">
                    {canCreate
                      ? 'Keep up to 4 source résumés (for example: Backend, Staff, ML, or Product) and create focused tailored variants for each role.'
                      : 'Browse examples from the community, or upgrade to Starter when you are ready to save your own.'}
                  </p>
                  {canCreate ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {ROLE_BLUEPRINTS.map((bp) => (
                        <button
                          key={bp.id}
                          type="button"
                          disabled={props.creatingBlank}
                          onClick={() => props.onStartBlank(bp)}
                          className="resume-hub__blueprint-tile"
                        >
                          <strong className="text-[length:var(--fs-xs)] text-ink">
                            Starter: {bp.label}
                          </strong>
                          <span className="text-[length:var(--fs-2xs)] text-ink3">{bp.blurb}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={props.onBrowseDirectory}
                      className="jobs-btn-soft self-start"
                    >
                      <Users className="h-3.5 w-3.5" aria-hidden />
                      Browse public résumés
                    </button>
                  )}
                </section>
                <div className="resume-landing__drop">
                  <ResumeIntake
                    inputRef={props.uploadInputRef}
                    onUploaded={props.onUploaded}
                    onOpenSettings={props.onOpenSettings}
                    onPasteText={() => onPasteOpenChange(true)}
                    ensureSignedIn={props.ensureSignedIn}
                    useLocal={useLocal}
                    disabled={!canCreate}
                    atLimit={atLimit}
                  />
                </div>
              </div>
            ) : (
              <div className="resume-hub__grid" role="list" aria-label="Your résumés">
                {trimmedQuery && orderedResumes.length === 0 ? (
                  <div role="listitem" className="resume-hub__no-results">
                    <p role="status">No résumés match “{trimmedQuery}”.</p>
                    <button type="button" className="jobs-btn-soft" onClick={() => setQuery('')}>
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
                        if (!canCreate || !e.dataTransfer.types.includes('Files')) return;
                        e.preventDefault();
                        setDragTargetId(summary.id);
                      }}
                      onDragLeave={() => {
                        if (dragTargetId === summary.id) setDragTargetId(null);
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
                          canCreate && !atLimit ? () => props.onDuplicate(summary) : undefined
                        }
                        onDelete={() => props.onDelete(summary)}
                        foldActions
                        isDefault={isDefault}
                        onMakeDefault={() => setHubActiveResume(summary.id)}
                        onInsights={
                          canCreate ? () => props.onOpen(summary, 'editor', 'meaning') : undefined
                        }
                        onUpdateFile={canCreate ? () => props.onUpdateFromFile(summary) : undefined}
                      />

                      {isDragTarget ? (
                        <div className="resume-hub__drop-overlay" aria-hidden>
                          <Sparkles className="h-4 w-4" />
                          Drop file to merge updates into “{summary.title}”
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {!trimmedQuery && canCreate && openSlots > 0 ? (
                  <div role="listitem" className="resume-hub__add">
                    <ResumeIntake
                      compact
                      inputRef={props.uploadInputRef}
                      onUploaded={props.onUploaded}
                      onOpenSettings={props.onOpenSettings}
                      onPasteText={() => onPasteOpenChange(true)}
                      onStartBlank={props.creatingBlank ? undefined : () => props.onStartBlank()}
                      ensureSignedIn={props.ensureSignedIn}
                      useLocal={useLocal}
                      disabled={!canCreate}
                      atLimit={atLimit}
                    />
                  </div>
                ) : null}
              </div>
            )}
            {props.recentlyDeleted}
          </>
        )}
      </div>

      {resumes.length > 1 ? (
        <ResumeCompareDialog
          open={compareOpen}
          onClose={() => setCompareOpen(false)}
          resumes={resumes}
          load={props.onLoadResume}
        />
      ) : null}
    </>
  );
}
