import { useCallback, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangleIcon, ListChecksIcon, Loader2Icon, XIcon } from 'lucide-react';
import {
  acceptParseProposal,
  dismissParseProposal,
  getResumeResult,
  type Resume,
  type ResumeMapping,
  type ResumeParseProposal,
} from '../data/resumesApi';
import type { ResumeEditorState } from '../useResumeEditorState';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import {
  compareReading,
  readingBannerText,
  removeProposalPaths,
  sectionChangeLine,
  ungroundedLines,
  type ReadingRow,
} from './parseProposal';

type Toast = (message: string, tone: 'good' | 'bad' | 'info') => void;

/**
 * A finished reading of the file, waiting under the command row: what it
 * found, and the way to review it. It uses the draft-status strip's look.
 */
export function ParseProposalBanner({
  proposal,
  onReview,
}: {
  proposal: ResumeParseProposal;
  onReview: () => void;
}) {
  const flagged = ungroundedLines(proposal).length;
  const reason = proposal.reviewReason?.trim();
  return (
    <section
      className="resume-parse-strip"
      data-tone={flagged > 0 || reason ? 'warn' : 'info'}
      data-variant="inline"
      aria-label="New reading of your file"
    >
      <span className="resume-parse-strip__badge">
        <span className="resume-parse-strip__dot" aria-hidden />
        Reading ready
      </span>
      <p className="resume-parse-strip__text">
        {readingBannerText(proposal)}
        {reason ? ` ${reason}` : ''}
      </p>
      <div className="resume-parse-strip__actions">
        <button
          tabIndex={0}
          type="button"
          className="resume-parse-strip__button"
          onClick={onReview}
        >
          <ListChecksIcon className="h-3.5 w-3.5" aria-hidden />
          Review
        </button>
      </div>
    </section>
  );
}

const KIND_TAG: Partial<Record<ReadingRow['kind'], string>> = {
  added: 'New',
  removed: 'Dropped',
  changed: 'Changed',
};

function RowItem({
  row,
  flagged,
  removed,
  onToggle,
}: {
  row: ReadingRow;
  flagged: boolean;
  removed: boolean;
  onToggle: () => void;
}) {
  if (row.kind === 'context') {
    return (
      <li className="rreading__row" data-kind="context">
        <span className="rreading__context">{row.text}</span>
      </li>
    );
  }
  const tag = KIND_TAG[row.kind];
  return (
    <li
      className="rreading__row"
      data-kind={row.kind}
      data-indent={row.indent ? '' : undefined}
      data-flagged={flagged ? '' : undefined}
      data-removed={removed ? '' : undefined}
    >
      <span className="rreading__tag">{tag ?? ''}</span>
      <div className="rreading__text">
        <span className="rreading__label">{row.label}</span>
        {row.kind === 'changed' ? (
          <>
            <del>{row.before}</del>
            <span aria-hidden> → </span>
            <span className="sr-only"> becomes </span>
            <ins>{row.text}</ins>
          </>
        ) : row.kind === 'removed' ? (
          <del>{row.text}</del>
        ) : (
          <span>{row.text}</span>
        )}
        {flagged ? <span className="rreading__flag">Not in your file</span> : null}
      </div>
      {flagged ? (
        <label className="rreading__remove">
          <input type="checkbox" checked={removed} onChange={onToggle} />
          Remove
          <span className="sr-only">
            {' '}
            {row.label}: {row.text}
          </span>
        </label>
      ) : null}
    </li>
  );
}

/**
 * The reading next to the résumé as it is now, section by section. Lines the
 * exact-text check could not find in the file stay in — marked, since a
 * two-column PDF can scramble text that is really there — until removed here.
 */
export function ParseProposalDialog({
  open,
  onClose,
  proposal,
  current,
  filename,
  busy,
  blockedReason,
  unsavedEdits = false,
  onAccept,
  onDismiss,
}: {
  open: boolean;
  onClose: () => void;
  proposal: ResumeParseProposal;
  current: ResumeMapping;
  filename: string;
  busy: 'accept' | 'dismiss' | null;
  /** Why "Use this reading" is off (a tailored draft is on the page). */
  blockedReason?: string | undefined;
  /** The editor holds edits not saved yet: they are saved before the reading replaces them. */
  unsavedEdits?: boolean;
  onAccept: (mapping: ResumeMapping) => void;
  onDismiss: () => void;
}) {
  const titleId = useId();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const flaggedLines = useMemo(() => ungroundedLines(proposal), [proposal]);
  const flagged = useMemo(() => new Set(flaggedLines.map((line) => line.path)), [flaggedLines]);
  const sections = useMemo(
    () => compareReading(current, proposal.mapping, flaggedLines),
    [current, flaggedLines, proposal.mapping],
  );
  const allRemoved = flagged.size > 0 && [...flagged].every((path) => removed.has(path));
  const reason = proposal.reviewReason?.trim();

  const toggle = (path: string) =>
    setRemoved((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const host =
    typeof document === 'undefined'
      ? null
      : (document.querySelector<HTMLElement>('.jobs-app') ?? document.body);
  const dialog = (
    <ResumeDialog open={open} onClose={onClose} labelledBy={titleId} className="rreading max-w-3xl">
      <header className="resume-add-dialog__head">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[length:var(--fs-sm)] font-semibold text-ink">
            Review the new reading
          </h2>
          <p className="text-[length:var(--fs-xs)] text-ink3">
            What we read from {filename.trim() || 'your file'}, next to your current version.
            Nothing changes until you choose.
          </p>
        </div>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          data-icon-only
          onClick={onClose}
          aria-label="Close"
        >
          <XIcon className="h-3.5 w-3.5" aria-hidden />
        </button>
      </header>

      <div className="rreading__body">
        {reason ? <p className="rreading__note">{reason}</p> : null}
        {flagged.size > 0 ? (
          <div className="rreading__flagged" role="note">
            <AlertTriangleIcon className="h-4 w-4 shrink-0" aria-hidden />
            <p>
              <strong>
                {flagged.size} {flagged.size === 1 ? 'line wasn’t' : 'lines weren’t'} found
                word-for-word in your file.
              </strong>{' '}
              They stay in unless you remove them. Some may be fine — two-column PDFs can mix up the
              text.
            </p>
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => setRemoved(allRemoved ? new Set() : new Set(flagged))}
            >
              {allRemoved ? 'Keep all flagged' : 'Remove all flagged'}
            </button>
          </div>
        ) : null}

        {sections.length === 0 ? (
          <p className="rreading__note">The reading matches your current version.</p>
        ) : (
          sections.map((section) => (
            <section
              key={section.id}
              className="rreading__section"
              aria-labelledby={`${titleId}-${section.id}`}
            >
              <h3 id={`${titleId}-${section.id}`} className="rreading__heading">
                {section.label}
                <span>
                  {sectionChangeLine(section)}
                  {section.flagged ? ` · ${section.flagged} not in your file` : ''}
                </span>
              </h3>
              <ul className="rreading__rows">
                {section.rows.map((row) => (
                  <RowItem
                    key={row.key}
                    row={row}
                    flagged={Boolean(row.path && flagged.has(row.path))}
                    removed={Boolean(row.path && removed.has(row.path))}
                    onToggle={() => row.path && toggle(row.path)}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <footer className="rreading__foot">
        <p className="rreading__foot-note">
          {blockedReason ??
            (unsavedEdits
              ? 'Your unsaved edits are saved first. Your current version stays in History.'
              : 'Your current version stays in History.')}
        </p>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          onClick={onDismiss}
          disabled={busy !== null}
        >
          {busy === 'dismiss' ? (
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : null}
          Keep my current version
        </button>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-hue"
          onClick={() => onAccept(removeProposalPaths(proposal.mapping, removed))}
          disabled={busy !== null || Boolean(blockedReason)}
          title={blockedReason}
        >
          {busy === 'accept' ? (
            <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : null}
          Use this reading
        </button>
      </footer>
    </ResumeDialog>
  );
  return host ? createPortal(dialog, host) : dialog;
}

/**
 * The studio's side of a waiting reading: whether to offer it, the dialog's
 * state, and accept / keep-mine. Accepting saves pending edits first (so the
 * server keeps them in History) and sends the version that save produced; the
 * answer replaces the editor's résumé as the saved baseline, so no autosave
 * follows. A stale version (409) refetches and asks for a fresh review.
 */
export function useParseProposalReview({
  resume,
  state,
  toast,
}: {
  resume: Resume;
  state: ResumeEditorState;
  toast: Toast;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'accept' | 'dismiss' | null>(null);
  const proposal =
    !state.readOnly && !state.isGuest && resume.parseStatus !== 'processing' && resume.parseProposal
      ? resume.parseProposal
      : null;

  const { adoptServerMeta, adoptServerResume, isDirty, save, serverVersion } = state;
  const stateBusy = state.busy;

  const conflict = useCallback(async () => {
    setOpen(false);
    toast('Your résumé changed — reload and review again.', 'info');
    const fresh = await getResumeResult(resume.id);
    if (!fresh.ok) return;
    if (isDirty) adoptServerMeta(fresh.data);
    else adoptServerResume(fresh.data);
  }, [adoptServerMeta, adoptServerResume, isDirty, resume.id, toast]);

  const accept = useCallback(
    async (mapping: ResumeMapping) => {
      if (busy || !proposal) return;
      if (stateBusy) {
        toast('Saving your edits — try again in a moment.', 'info');
        return;
      }
      setBusy('accept');
      try {
        if (isDirty && !(await save())) {
          toast('Couldn’t save your edits, so the reading wasn’t used. Try again.', 'bad');
          return;
        }
        const res = await acceptParseProposal(
          resume.id,
          mapping,
          serverVersion() ?? proposal.basedOnVersion,
          proposal.createdAt,
        );
        if (!res.ok) {
          if (res.status === 409) await conflict();
          else toast(res.error || 'Couldn’t use this reading — try again.', 'bad');
          return;
        }
        adoptServerResume(res.data);
        setOpen(false);
        toast('Using the new reading. Your previous version is in History.', 'good');
      } finally {
        setBusy(null);
      }
    },
    [
      adoptServerResume,
      busy,
      conflict,
      isDirty,
      proposal,
      resume.id,
      save,
      serverVersion,
      stateBusy,
      toast,
    ],
  );

  const dismiss = useCallback(async () => {
    if (busy || !proposal) return;
    setBusy('dismiss');
    try {
      const res = await dismissParseProposal(resume.id, proposal.createdAt);
      if (!res.ok) {
        if (res.status === 409) await conflict();
        else toast(res.error || 'Couldn’t close the reading — try again.', 'bad');
        return;
      }
      adoptServerMeta(res.data);
      setOpen(false);
      toast('Kept your current version.', 'good');
    } finally {
      setBusy(null);
    }
  }, [adoptServerMeta, busy, conflict, proposal, resume.id, toast]);

  return { proposal, open, setOpen, busy, accept, dismiss };
}
