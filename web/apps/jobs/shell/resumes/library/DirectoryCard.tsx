import { EyeIcon, Loader2Icon, SparklesIcon } from 'lucide-react';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { Avatar } from '@jobs/shell/components/Avatar';
import type { ResumeDirectoryEntry } from '../data/resumesApi';
import { isPlaceholderSource, resumeLabel } from './resumeSummary';
import { resumeCover } from './roleBlueprints';

export function DirectoryCard({
  entry,
  opening,
  peeking,
  onView,
  onCustomize,
  onPeek,
}: {
  entry: ResumeDirectoryEntry;
  opening: { id: string; customize: boolean } | null;
  peeking: boolean;
  onView: () => void;
  onCustomize: () => void;
  onPeek: () => void;
}) {
  const isOpening = opening?.id === entry.id;
  const cardBusy = isOpening || peeking;
  const updated = relativeTime(entry.updatedAt);

  return (
    <div className="resume-directory-card jobs-card jobs-card--interactive flex min-w-0 flex-col gap-2.5 overflow-hidden p-3.5">
      <button
        tabIndex={cardBusy ? -1 : 0}
        type="button"
        onClick={onPeek}
        disabled={cardBusy}
        aria-label={`Quick peek ${resumeLabel(entry)}`}
        title="Quick peek summary & skills"
        className="resume-directory-cover"
      >
        <img src={resumeCover(entry.id)} alt="" loading="lazy" />
        <span>
          {peeking ? (
            <Loader2Icon size={14} className="animate-spin" aria-hidden />
          ) : (
            <EyeIcon size={14} aria-hidden />
          )}
          Preview
        </span>
      </button>
      <div className="flex items-center gap-2.5">
        <Avatar
          seed={entry.ownerAvatarSeed}
          name={entry.ownerDisplayName}
          size={36}
          className="resume-directory-card__avatar shrink-0"
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13.5px] font-semibold leading-tight text-ink">
            {resumeLabel(entry)}
          </h3>
          <p className="truncate text-[length:var(--fs-2xs)] text-ink3">{entry.ownerDisplayName}</p>
        </div>
      </div>
      <div className="resume-directory-card__meta">
        {updated ? <span>Updated {updated}</span> : null}
        {!isPlaceholderSource(entry) ? (
          <span className="resume-directory-card__file truncate" title={entry.originalFilename}>
            {entry.originalFilename}
          </span>
        ) : null}
      </div>
      <div className="resume-directory-card__actions mt-auto flex gap-1.5">
        <button
          tabIndex={cardBusy ? -1 : 0}
          type="button"
          onClick={onView}
          disabled={cardBusy}
          aria-label={
            isOpening && !opening.customize
              ? `Opening ${resumeLabel(entry)}`
              : `View ${resumeLabel(entry)}`
          }
          className="resume-directory-card__secondary h-8 flex-1 rounded-lg border border-edge bg-panel px-3 text-xs font-medium text-ink2 transition-[border-color,background-color,color,transform] duration-150 hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink active:scale-[0.97] disabled:opacity-50"
        >
          {isOpening && !opening.customize ? (
            <Loader2Icon className="h-3 w-3 animate-spin mx-auto" aria-hidden />
          ) : (
            'View'
          )}
        </button>
        <button
          tabIndex={cardBusy ? -1 : 0}
          type="button"
          onClick={onCustomize}
          disabled={cardBusy}
          aria-label={
            isOpening && opening.customize
              ? `Opening ${resumeLabel(entry)} to tailor`
              : `Tailor ${resumeLabel(entry)}`
          }
          className="resume-directory-card__primary inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-[var(--accent-contrast)] transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97] disabled:opacity-50"
        >
          {isOpening && opening.customize ? (
            <Loader2Icon className="mx-auto h-3 w-3 animate-spin" aria-hidden />
          ) : (
            <>
              <SparklesIcon className="h-3 w-3" aria-hidden />
              Tailor
            </>
          )}
        </button>
      </div>
    </div>
  );
}
