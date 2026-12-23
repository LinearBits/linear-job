import { useId, useState } from 'react';
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  Loader2Icon,
  RotateCcwIcon,
  Trash2Icon,
} from 'lucide-react';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import type { DeletedResumeSummary } from '../data/resumesApi';

const untilFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function restorableUntil(item: DeletedResumeSummary): string {
  const until = new Date(item.restorableUntil);
  return Number.isNaN(until.getTime()) ? '' : untilFormat.format(until);
}

/**
 * The hub's "Recently deleted": résumés deleted from the account, each with a
 * Restore, until the server removes them for good. Hidden when there are none.
 */
export function RecentlyDeleted({
  items,
  retentionDays,
  atLimit,
  sourceLimit = MAX_SOURCE_RESUMES,
  restoringId,
  error,
  onRestore,
}: {
  items: readonly DeletedResumeSummary[];
  retentionDays: number;
  atLimit: boolean;
  sourceLimit?: number;
  restoringId: string | null;
  /** Why the last Restore failed, in plain words; empty when it did not. */
  error: string;
  onRestore: (item: DeletedResumeSummary) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (items.length === 0) return null;

  return (
    <section className="resume-hub__trash" aria-label="Recently deleted résumés">
      <button
        tabIndex={0}
        type="button"
        className="resume-hub__trash-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
        <span>Recently deleted</span>
        <span className="resume-chip">{items.length}</span>
        <ChevronDownIcon className="resume-hub__trash-chevron h-3.5 w-3.5" aria-hidden />
      </button>
      {open ? (
        <div id={listId} className="resume-hub__trash-body">
          <p className="resume-hub__trash-note">
            {atLimit
              ? `All ${sourceLimit} slots are in use. Delete a résumé to restore one of these.`
              : `Kept for ${retentionDays} days with their edits and tailored versions, then removed for good.`}
          </p>
          <ul className="resume-hub__trash-list">
            {items.map((item) => {
              const until = restorableUntil(item);
              const restoring = restoringId === item.id;
              return (
                <li key={item.id} className="resume-hub__trash-row">
                  <div className="min-w-0 flex-1">
                    <p className="resume-hub__trash-title">{item.title}</p>
                    {until ? (
                      <p className="resume-hub__trash-meta">Restorable until {until}</p>
                    ) : null}
                  </div>
                  <button
                    tabIndex={0}
                    type="button"
                    className="jobs-btn-soft"
                    disabled={restoringId !== null}
                    aria-label={`Restore ${item.title}`}
                    onClick={() => onRestore(item)}
                  >
                    {restoring ? (
                      <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {restoring ? 'Restoring…' : 'Restore'}
                  </button>
                </li>
              );
            })}
          </ul>
          {error ? (
            <p className="resume-hub__trash-error" role="alert">
              <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
