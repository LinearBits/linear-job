import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useId, useMemo } from 'react';
import { BracesIcon, CopyIcon, FileCode2Icon, HistoryIcon, RotateCcwIcon } from 'lucide-react';
import type { ResumeMapping } from '../data/resumesApi';
import {
  downloadTextFile,
  jsonResume,
  resumeFileStem,
  resumeMarkdown,
} from '../export/resumeMarkdown';
import { scoreResume } from '../resumeScore';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { diffResumes, type ResumeSnapshot } from './resumeHistory';

/**
 * Full side-by-side visual comparison modal between any saved snapshot and the
 * live editor state, with strength delta, snapshot export, and 1-click restore
 * or branch-to-slot.
 */
export function ResumeSnapshotDiffDialog({
  open,
  onClose,
  snapshot,
  currentTitle,
  currentMapping,
  readOnly,
  restoreBlocked,
  canBranch,
  onRestore,
  onBranchToSlot,
}: {
  open: boolean;
  onClose: () => void;
  snapshot: ResumeSnapshot | null;
  currentTitle: string;
  currentMapping: ResumeMapping;
  readOnly: boolean;
  /** Why Restore is off (a tailored draft is on the page). */
  restoreBlocked?: string | undefined;
  canBranch: boolean;
  onRestore: (snapshot: ResumeSnapshot) => void;
  onBranchToSlot?: ((snapshot: ResumeSnapshot) => void) | undefined;
}) {
  const titleId = useId();

  const changes = useMemo(() => {
    if (!snapshot) return [];
    return diffResumes(snapshot, { title: currentTitle, mapping: currentMapping });
  }, [currentMapping, currentTitle, snapshot]);

  const snapScore = useMemo(
    () => (snapshot ? scoreResume(snapshot.mapping).overallScore : 0),
    [snapshot],
  );
  const currentScore = useMemo(() => scoreResume(currentMapping).overallScore, [currentMapping]);

  if (!snapshot) return null;

  const stem = resumeFileStem(`${snapshot.title}-${snapshot.label}`);
  const scoreDelta = currentScore - snapScore;

  return (
    <ResumeDialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="rstudio-diff-dialog max-w-4xl"
    >
      <JobsDialogHeader
        titleId={titleId}
        title={`Compare snapshot: “${snapshot.label}”`}
        description={`Saved ${new Date(snapshot.createdAt).toLocaleString()} · strength ${snapScore} vs ${currentScore} now (${scoreDelta >= 0 ? `+${scoreDelta}` : scoreDelta})`}
        icon={HistoryIcon}
        hue="indigo"
        onClose={onClose}
        closeLabel="Close diff dialog"
      />

      <div className="jobs-dialog__body grid gap-3">
        {snapshot.note ? (
          <p className="rounded-lg border border-edge bg-surface px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
            Note: {snapshot.note}
          </p>
        ) : null}

        <div className="rounded-xl border border-edge bg-surface p-3">
          <p className="mb-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
            Section changes ({changes.length})
          </p>
          {changes.length === 0 ? (
            <p className="text-[length:var(--fs-xs)] text-ink3">
              Snapshot matches the current editor state.
            </p>
          ) : (
            <ul className="grid gap-1 text-[length:var(--fs-xs)] text-ink2">
              {changes.map((c) => (
                <li key={c.section}>
                  <strong>{c.label}:</strong> {c.detail}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-edge bg-panel p-3">
            <p className="mb-2 text-[length:var(--fs-xs)] font-semibold text-ink3">
              Snapshot ({snapshot.label})
            </p>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink2">
              {resumeMarkdown(snapshot.mapping)}
            </pre>
          </div>
          <div className="rounded-xl border border-edge bg-panel p-3">
            <p className="mb-2 text-[length:var(--fs-xs)] font-semibold text-ink3">
              Current editor ({currentTitle})
            </p>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink">
              {resumeMarkdown(currentMapping)}
            </pre>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              tabIndex={0}
              type="button"
              onClick={() =>
                downloadTextFile(`${stem}.md`, resumeMarkdown(snapshot.mapping), 'text/markdown')
              }
              className="jobs-btn-soft"
            >
              <FileCode2Icon className="h-3.5 w-3.5" aria-hidden />
              Export MD
            </button>
            <button
              tabIndex={0}
              type="button"
              onClick={() =>
                downloadTextFile(
                  `${stem}.resume.json`,
                  `${JSON.stringify(jsonResume(snapshot.mapping), null, 2)}\n`,
                  'application/json',
                )
              }
              className="jobs-btn-soft"
            >
              <BracesIcon className="h-3.5 w-3.5" aria-hidden />
              Export JSON
            </button>
            {canBranch && onBranchToSlot ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => {
                  onBranchToSlot(snapshot);
                  onClose();
                }}
                className="jobs-btn-soft"
              >
                <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                Branch to new slot
              </button>
            ) : null}
          </div>

          {!readOnly ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => {
                onRestore(snapshot);
                onClose();
              }}
              disabled={Boolean(restoreBlocked)}
              title={restoreBlocked}
              className="jobs-btn-hue"
            >
              <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />
              Restore this version
            </button>
          ) : null}
        </div>
      </div>
    </ResumeDialog>
  );
}
