import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkIcon,
  CameraIcon,
  ChevronDownIcon,
  CloudIcon,
  Columns2Icon,
  HardDriveIcon,
  HistoryIcon,
  Loader2Icon,
  RotateCcwIcon,
  Trash2Icon,
} from 'lucide-react';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import type { ResumeMapping } from '../data/resumesApi';
import {
  diffResumes,
  MAX_SNAPSHOTS,
  stableMappingJson,
  type ResumeSnapshot,
  type ResumeSnapshotKind,
} from './resumeHistory';
import { ResumeSnapshotDiffDialog } from './ResumeSnapshotDiffDialog';
import type { ResumeHistoryState } from './useResumeHistory';
import '../workspace/resume-workspace.css';

const KIND_BADGES: Record<ResumeSnapshotKind, string> = {
  manual: 'Pinned',
  save: 'Saved',
  restore: 'Pre-restore',
  ai: 'Before AI',
  import: 'Before import',
};

function SnapshotItem({
  snapshot,
  isCurrent,
  current,
  currentJson,
  readOnly,
  restoreBlocked,
  onRestore,
  onDelete,
  onPin,
  onOpenDiff,
}: {
  snapshot: ResumeSnapshot;
  /**
   * The newest version identical to the editor. Older identical versions (a
   * save repeated with no edits between) are not "Current" too.
   */
  isCurrent: boolean;
  current: { title: string; mapping: ResumeMapping };
  /** `current.mapping` serialized once for the whole list. */
  currentJson: string;
  readOnly: boolean;
  /** Why Restore is off (a tailored draft is on the page). */
  restoreBlocked?: string | undefined;
  onRestore: () => void;
  onDelete: () => void;
  onPin: () => void;
  onOpenDiff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<'restore' | 'delete' | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const changes = useMemo(
    () => (open ? diffResumes(snapshot, current) : null),
    [current, open, snapshot],
  );
  const snapshotJson = useMemo(() => stableMappingJson(snapshot.mapping), [snapshot.mapping]);
  const same = snapshot.title === current.title && snapshotJson === currentJson;
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  const cancelConfirm = () => {
    const back = confirming === 'delete' ? deleteRef : restoreRef;
    setConfirming(null);
    window.requestAnimationFrame(() => back.current?.focus());
  };
  return (
    <li className="resume-history__item" data-kind={snapshot.kind}>
      <div className="resume-history__row">
        <span className="resume-history__label" title={snapshot.label}>
          {snapshot.label}
        </span>
        {/* "Saved" labelled "Saved" says it once. */}
        {KIND_BADGES[snapshot.kind] !== snapshot.label ? (
          <span className="resume-chip">{KIND_BADGES[snapshot.kind]}</span>
        ) : null}
        {isCurrent ? (
          <span className="resume-chip" data-tone="good">
            Current
          </span>
        ) : same ? (
          <span className="resume-chip" title="Same content as the editor">
            Same
          </span>
        ) : null}
        <time
          className="resume-history__time"
          dateTime={snapshot.createdAt}
          title={new Date(snapshot.createdAt).toLocaleString()}
        >
          {relativeTime(snapshot.createdAt)}
        </time>
      </div>
      {snapshot.note ? (
        <p className="mt-1 text-[length:var(--fs-2xs)] text-ink3">{snapshot.note}</p>
      ) : null}
      {changes ? (
        changes.length === 0 ? (
          <p className="resume-panel__hint mt-1.5">Identical to what’s in the editor.</p>
        ) : (
          <ul className="resume-history__changes" aria-label="Differences from the editor">
            {changes.map((change) => (
              <li key={change.section}>
                <b>{change.label}:</b> {change.detail}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {confirming ? (
        <div
          className="resume-history__actions"
          role="group"
          aria-label={confirming === 'delete' ? 'Confirm delete' : 'Confirm restore'}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            cancelConfirm();
          }}
        >
          <p className="w-full text-[length:var(--fs-2xs)] text-ink2">
            {confirming === 'delete'
              ? `Delete “${snapshot.label}”? This can’t be undone.`
              : 'Put this version in the editor? What’s there now is kept as “Before restore”.'}
          </p>
          <button
            tabIndex={0}
            ref={confirmRef}
            type="button"
            className="resume-chip"
            aria-pressed="true"
            onClick={() => {
              setConfirming(null);
              if (confirming === 'delete') onDelete();
              else onRestore();
            }}
          >
            {confirming === 'delete' ? (
              <Trash2Icon className="h-3 w-3" aria-hidden />
            ) : (
              <RotateCcwIcon className="h-3 w-3" aria-hidden />
            )}
            {confirming === 'delete' ? 'Delete' : 'Restore this version'}
          </button>
          <button tabIndex={0} type="button" className="resume-chip" onClick={cancelConfirm}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="resume-history__actions">
          <button
            tabIndex={0}
            type="button"
            className="resume-chip"
            aria-expanded={open}
            aria-label={`${open ? 'Hide summary of' : 'Summary of'} ${snapshot.label}`}
            title={open ? 'Hide what changed' : 'What changed since this version'}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronDownIcon className={open ? 'h-3 w-3 rotate-180' : 'h-3 w-3'} aria-hidden />
            Changes
          </button>
          <button
            tabIndex={0}
            type="button"
            className="resume-chip"
            onClick={onOpenDiff}
            aria-label={`Compare ${snapshot.label} side by side`}
            title="Compare side by side"
          >
            <Columns2Icon className="h-3 w-3" aria-hidden />
          </button>
          {!readOnly && !same ? (
            <button
              tabIndex={0}
              ref={restoreRef}
              type="button"
              className="resume-chip"
              onClick={() => setConfirming('restore')}
              disabled={Boolean(restoreBlocked)}
              title={restoreBlocked}
              aria-label={`Restore ${snapshot.label}`}
            >
              <RotateCcwIcon className="h-3 w-3" aria-hidden />
              Restore
            </button>
          ) : null}
          {snapshot.kind !== 'manual' ? (
            <button
              tabIndex={0}
              type="button"
              className="resume-chip"
              onClick={onPin}
              aria-label={`Pin ${snapshot.label}`}
              title="Pin this version so auto-saves never roll it off"
            >
              <BookmarkIcon className="h-3 w-3" aria-hidden />
            </button>
          ) : null}
          <button
            tabIndex={0}
            ref={deleteRef}
            type="button"
            className="resume-chip"
            data-tone="muted"
            onClick={() => setConfirming('delete')}
            aria-label={`Delete snapshot ${snapshot.label}`}
            title="Delete"
          >
            <Trash2Icon className="h-3 w-3" aria-hidden />
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * The History tab: cloud-synced (for signed-in accounts) + on-device snapshots
 * with kind filtering, notes, side-by-side visual diffs, restore, and branching.
 */
export function ResumeHistoryPanel({
  history,
  title,
  mapping,
  readOnly,
  restoreBlocked,
  canBranch = false,
  onBranchToSlot,
}: {
  history: ResumeHistoryState;
  title: string;
  mapping: ResumeMapping;
  readOnly: boolean;
  /** Why Restore is off: it would change the résumé under a tailored draft. */
  restoreBlocked?: string | undefined;
  canBranch?: boolean | undefined;
  onBranchToSlot?: ((snapshot: ResumeSnapshot) => void) | undefined;
}) {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'manual' | 'ai' | 'save'>('all');
  const [diffSnapshot, setDiffSnapshot] = useState<ResumeSnapshot | null>(null);
  const current = useMemo(() => ({ title, mapping }), [mapping, title]);
  const currentJson = useMemo(() => stableMappingJson(mapping), [mapping]);

  const groups = useMemo(() => {
    const all = history.snapshots;
    return {
      all,
      manual: all.filter((s) => s.kind === 'manual'),
      ai: all.filter((s) => s.kind === 'ai' || s.kind === 'import'),
      save: all.filter((s) => s.kind === 'save' || s.kind === 'restore'),
    };
  }, [history.snapshots]);
  const filtered = groups[kindFilter];
  // Snapshots are newest first: the first identical one is the current version.
  const currentSnapshotId = useMemo(
    () =>
      history.snapshots.find(
        (snap) => snap.title === title && stableMappingJson(snap.mapping) === currentJson,
      )?.id ?? null,
    [currentJson, history.snapshots, title],
  );

  return (
    <section className="resume-panel" aria-label="Résumé history">
      <div className="resume-panel__section">
        <div className="flex items-center justify-between gap-2">
          <h3 className="resume-panel__heading">
            <CameraIcon className="h-3.5 w-3.5" aria-hidden />
            Take a checkpoint
          </h3>
          <span
            className="inline-flex items-center gap-1 text-[length:var(--fs-2xs)] text-ink3"
            title={
              history.isCloud
                ? 'Synced to your account across devices. Saves, AI edits, and file imports are captured automatically.'
                : `Snapshots stay on this device. Saves are captured automatically; the ${MAX_SNAPSHOTS} most recent versions are kept.`
            }
          >
            {history.syncing ? (
              <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
            ) : history.isCloud ? (
              <CloudIcon className="h-3 w-3 text-good" aria-hidden />
            ) : (
              <HardDriveIcon className="h-3 w-3" aria-hidden />
            )}
            {history.isCloud ? 'Cloud + device' : 'On this device'}
          </span>
        </div>
        <form
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            history.takeSnapshot(label.trim() || 'Snapshot', 'manual', note.trim());
            setLabel('');
            setNote('');
          }}
        >
          <div className="resume-history__new">
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              maxLength={60}
              placeholder="Name a checkpoint, e.g. “Before Stripe”"
              aria-label="Snapshot name"
            />
            <button tabIndex={0} type="submit" className="resume-editor-bar__button">
              Save snapshot
            </button>
          </div>
          {/* The note is for a named checkpoint; it appears once a name is typed. */}
          {label || note ? (
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={180}
              placeholder="Optional note (e.g. target role or experiment)"
              aria-label="Snapshot note"
              className="h-7 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-2xs)] text-ink"
            />
          ) : null}
        </form>
      </div>

      <div className="resume-panel__section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="resume-panel__heading">
            <HistoryIcon className="h-3.5 w-3.5" aria-hidden />
            Versions
            <span className="resume-panel__heading-aside">{filtered.length}</span>
          </h3>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter snapshots">
            {(
              [
                ['all', 'All'],
                ['manual', 'Pinned'],
                ['ai', 'AI / Import'],
                ['save', 'Auto'],
              ] as const
            ).map(([id, text]) => (
              <button
                tabIndex={0}
                key={id}
                type="button"
                aria-pressed={kindFilter === id}
                onClick={() => setKindFilter(id)}
                className="resume-focus-chip"
              >
                {text} <span className="ml-0.5 tabular-nums opacity-70">{groups[id].length}</span>
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          history.snapshots.length === 0 ? (
            <p className="resume-panel__hint">
              {history.syncing
                ? 'Loading versions…'
                : readOnly
                  ? 'No saved versions of this résumé yet.'
                  : 'No versions yet. Save, or take a checkpoint above, to start your history.'}
            </p>
          ) : (
            <p className="resume-panel__hint">
              No versions match this filter.{' '}
              <button
                tabIndex={0}
                type="button"
                className="font-medium text-ink underline underline-offset-2"
                onClick={() => setKindFilter('all')}
              >
                Show all {history.snapshots.length}
              </button>
            </p>
          )
        ) : (
          <ol className="resume-history__list">
            {filtered.map((snapshot) => (
              <SnapshotItem
                key={snapshot.id}
                snapshot={snapshot}
                isCurrent={snapshot.id === currentSnapshotId}
                current={current}
                currentJson={currentJson}
                readOnly={readOnly}
                restoreBlocked={restoreBlocked}
                onRestore={() => history.restore(snapshot)}
                onDelete={() => history.remove(snapshot.id)}
                onPin={() =>
                  history.rename(
                    snapshot.id,
                    snapshot.label === 'Saved'
                      ? `Saved ${new Date(snapshot.createdAt).toLocaleDateString()}`
                      : snapshot.label,
                    snapshot.note,
                    'manual',
                  )
                }
                onOpenDiff={() => setDiffSnapshot(snapshot)}
              />
            ))}
          </ol>
        )}
      </div>

      <ResumeSnapshotDiffDialog
        open={diffSnapshot !== null}
        onClose={() => setDiffSnapshot(null)}
        snapshot={diffSnapshot}
        currentTitle={title}
        currentMapping={mapping}
        readOnly={readOnly}
        restoreBlocked={restoreBlocked}
        canBranch={canBranch}
        onRestore={(snap) => history.restore(snap)}
        onBranchToSlot={onBranchToSlot}
      />
    </section>
  );
}
