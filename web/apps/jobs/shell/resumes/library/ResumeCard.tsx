import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangleIcon,
  BadgeCheckIcon,
  BriefcaseBusinessIcon,
  BrainIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileUpIcon,
  GlobeIcon,
  GraduationCapIcon,
  ListChecksIcon,
  Loader2Icon,
  PencilLineIcon,
  SparklesIcon,
  SquarePenIcon,
  StarIcon,
  Trash2Icon,
  Wand2Icon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { PinButton } from '@jobs/shell/studio/PinButton';
import type { ResumeSummary } from '../data/resumesApi';
import { confidencePercent } from '../parseDiagnostics';
import { StrengthRing } from '../ResumeStrength';
import { ResumeTemplate } from '../ResumeTemplate';
import type { ResumeOpenTarget } from '../useResumeStudioRouting';
import {
  displayResumeTitle,
  isPlaceholderSource,
  learnerParseNote,
  parseStatusLabel,
  parseStatusTone,
  placeholderSourceLabel,
} from './resumeSummary';
import { resumeCover } from './roleBlueprints';
import type { ResumeCardInsight } from './useResumeCardInsights';

function initials(text: string): string {
  const words = text
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words[1]![0]] : [words[0]?.[0]];
  return letters.filter(Boolean).join('').toUpperCase() || 'CV';
}

const STATUS_ICON = {
  warn: AlertTriangleIcon,
  bad: AlertTriangleIcon,
  neutral: BadgeCheckIcon,
} as const;

/**
 * One source résumé as a flat card: the page as its thumbnail, the strength
 * ring and tailored count as inline meta, and one clear primary move (Open). The
 * switcher stacks these; `current` marks the open one.
 */
export function ResumeCard({
  summary,
  insight,
  onOpen,
  onTailor,
  onPractice,
  onDownloadSource,
  onDelete,
  onRename,
  onDuplicate,
  canWrite,
  canDownloadSource,
  opening,
  duplicating = false,
  current = false,
  foldActions = false,
  isDefault = false,
  onMakeDefault,
  onInsights,
  onImprove,
  onMatches,
  onUpdateFile,
}: {
  summary: ResumeSummary;
  insight: ResumeCardInsight | undefined;
  onOpen: () => void;
  onTailor: () => void;
  onPractice?: (() => void) | undefined;
  onDownloadSource: () => void;
  onDelete: () => void;
  onRename?: ((nextTitle: string) => Promise<boolean>) | undefined;
  onDuplicate?: (() => void) | undefined;
  canWrite: boolean;
  canDownloadSource: boolean;
  opening: ResumeOpenTarget | null;
  duplicating?: boolean;
  /** This résumé is the one open in the editor. */
  current?: boolean;
  /**
   * Fold the secondary actions (practice, duplicate, download, delete and the
   * hub extras) behind one "⋯" menu. The switcher keeps its inline icons: it
   * is already a popover and a nested one would close it.
   */
  foldActions?: boolean;
  /** The default résumé for Home, Job Search and AI Apply. */
  isDefault?: boolean;
  onMakeDefault?: (() => void) | undefined;
  onImprove?: (() => void) | undefined;
  onMatches?: (() => void) | undefined;
  onInsights?: (() => void) | undefined;
  onUpdateFile?: (() => void) | undefined;
}) {
  const titleId = useId();
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(summary.title);
  const [savingRename, setSavingRename] = useState(false);
  const [renameError, setRenameError] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(false);
  // Any in-flight open/duplicate freezes the card's other actions.
  const busy = opening !== null || duplicating;

  useEffect(() => {
    if (!renaming) {
      // The rename form unmounts with focus inside it: hand focus back to the pencil.
      if (returnFocusRef.current) renameButtonRef.current?.focus();
      returnFocusRef.current = false;
      return;
    }
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renaming]);

  const closeRename = () => {
    returnFocusRef.current = true;
    setRenaming(false);
  };
  const cancelRename = () => {
    closeRename();
    setRenameError('');
  };
  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!onRename) return;
    const next = draftTitle.trim();
    if (!next) return;
    if (next === summary.title) {
      closeRename();
      return;
    }
    setSavingRename(true);
    setRenameError('');
    const ok = await onRename(next);
    setSavingRename(false);
    if (ok) closeRename();
    else setRenameError('Could not rename — please try again.');
  };

  const statusTone = parseStatusTone(summary);
  // 0 means "not recorded" (legacy or hand-edited), not a failed read.
  const parsedPercent =
    summary.parseConfidence && summary.parseConfidence > 0
      ? confidencePercent(summary.parseConfidence)
      : null;
  const parseNote = learnerParseNote(summary);
  // Only a file we could not read spells its note out; otherwise the chip says it.
  const noteShown = Boolean(parseNote) && summary.parseStatus === 'failed';
  const displayTitle = displayResumeTitle(summary.title) || 'Untitled résumé';
  const updated = relativeTime(summary.updatedAt);
  const mapping = insight?.mapping ?? null;
  const placeholderSource = isPlaceholderSource(summary);
  const subtitle =
    insight?.role ||
    (placeholderSource ? placeholderSourceLabel(summary) : summary.originalFilename);
  const canDownload = canDownloadSource && !placeholderSource;
  const hasTools =
    (onMakeDefault && !isDefault) || onImprove || onMatches || onInsights || onPractice;
  const hasFileActions = onUpdateFile || onDuplicate || canDownload || canWrite;
  const statusLabel = parseStatusLabel(summary);
  const monogram = initials(mapping?.contact?.name?.trim() || summary.title);
  const StatusIcon = STATUS_ICON[statusTone];

  return (
    <article
      className="resume-card"
      data-current={current || undefined}
      aria-labelledby={renaming ? undefined : titleId}
      aria-label={renaming ? displayTitle : undefined}
      aria-busy={busy || undefined}
    >
      {foldActions ? (
        <div className="resume-card__cover" aria-hidden>
          <img src={resumeCover(summary.id, mapping?.templateId)} alt="" draggable={false} />
        </div>
      ) : null}
      <div className="resume-card__hero">
        <div className="resume-card__thumb" aria-hidden="true" inert>
          {mapping ? (
            <div className="resume-card__page">
              <ResumeTemplate mapping={mapping} />
            </div>
          ) : (
            <span className="resume-card__monogram">{monogram}</span>
          )}
        </div>
        <div className="min-w-0 flex-1 resume-card__identity">
          {renaming ? (
            <form
              onSubmit={(event) => void submitRename(event)}
              className="flex items-center gap-1"
            >
              <input
                ref={renameInputRef}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                disabled={savingRename}
                maxLength={200}
                aria-label={`Rename ${displayTitle}`}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelRename();
                  }
                }}
                className="resume-card__rename"
              />
              <button
                tabIndex={0}
                type="submit"
                disabled={savingRename || !draftTitle.trim()}
                aria-label="Save name"
                className="jobs-btn-soft"
                data-icon-only
              >
                {savingRename ? (
                  <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <CheckIcon className="h-3.5 w-3.5" aria-hidden />
                )}
              </button>
              <button
                tabIndex={savingRename ? -1 : 0}
                type="button"
                onClick={cancelRename}
                disabled={savingRename}
                aria-label="Cancel rename"
                className="jobs-btn-soft"
                data-icon-only
              >
                <XIcon className="h-3.5 w-3.5" aria-hidden />
              </button>
            </form>
          ) : (
            <div className="flex items-start gap-1">
              <h3 id={titleId} className="resume-card__title" title={summary.title}>
                {displayTitle}
              </h3>
              {onRename ? (
                <button
                  tabIndex={busy ? -1 : 0}
                  ref={renameButtonRef}
                  type="button"
                  onClick={() => {
                    setDraftTitle(summary.title);
                    setRenameError('');
                    setRenaming(true);
                  }}
                  disabled={busy}
                  aria-label={`Rename ${displayTitle}`}
                  className="resume-card__icon"
                >
                  <PencilLineIcon className="h-3 w-3" aria-hidden />
                </button>
              ) : null}
            </div>
          )}
          {renameError ? (
            <p role="alert" className="text-[length:var(--fs-2xs)] text-bad">
              {renameError}
            </p>
          ) : null}
          {subtitle && subtitle !== displayTitle ? (
            <p className="resume-card__subtitle" title={subtitle}>
              {subtitle}
            </p>
          ) : null}
          {/* One status chip; what it means and the parse share ride along as its
              tooltip. Private is the default, so only a public résumé earns a badge. */}
          <div className="resume-card__chips">
            <span
              className={cn('resume-card__chip', `resume-card__chip--${statusTone}`)}
              title={
                [
                  parseNote && !noteShown ? parseNote : null,
                  parsedPercent !== null
                    ? `${parsedPercent}% of the file became résumé fields`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
              aria-hidden
            >
              <StatusIcon className="h-3 w-3" />
              {statusLabel}
            </span>
            {summary.hasParseProposal ? (
              <span
                className="resume-card__chip resume-card__chip--warn"
                title="A new reading of your file is ready — open the résumé to review it"
                aria-hidden
              >
                <ListChecksIcon className="h-3 w-3" />
                Review reading
              </span>
            ) : null}
            {summary.isPublic ? (
              <span className="resume-card__chip resume-card__chip--public" aria-hidden>
                <GlobeIcon className="h-3 w-3" />
                Public
              </span>
            ) : null}
            {isDefault ? (
              <span
                className="resume-card__chip resume-card__chip--default"
                title="Main résumé — synced to Job Companion, Job Search, Home and AI Apply"
              >
                <StarIcon className="h-3 w-3" fill="currentColor" aria-hidden />
                Main
              </span>
            ) : null}
            {current ? (
              <span className="resume-card__chip resume-card__chip--now">Editing</span>
            ) : null}
          </div>
          <p className="sr-only">
            {[
              `Status: ${statusLabel}`,
              parseNote && !noteShown ? parseNote : null,
              parsedPercent !== null ? `${parsedPercent}% of the file parsed` : null,
              summary.hasParseProposal ? 'A new reading of the file is ready to review' : null,
              summary.isPublic ? 'Public' : 'Private',
            ]
              .filter(Boolean)
              .join('. ')}
          </p>
        </div>
      </div>

      <div className="resume-card__body">
        {noteShown && parseNote ? (
          <p
            className={cn(
              'resume-card__parse-error',
              summary.parseStatus === 'failed' ? 'text-bad' : 'text-warn',
            )}
            title={parseNote}
          >
            {parseNote}
          </p>
        ) : null}
        <dl className="resume-card__stats">
          {typeof insight?.strength === 'number' ? (
            <div className="resume-card__stat">
              <dd>
                <StrengthRing score={insight.strength} size={foldActions ? 30 : 24} stroke={2.5} />
                <span className="sr-only">{insight.strength} out of 100</span>
              </dd>
              <dt>Strength</dt>
            </div>
          ) : null}
          {typeof insight?.variantCount === 'number' ? (
            <div className="resume-card__stat">
              <dd>{insight.variantCount}</dd>
              <dt>Tailored</dt>
            </div>
          ) : null}
          {updated ? (
            <div className="resume-card__stat resume-card__stat--meta">
              <dt>Updated {updated}</dt>
            </div>
          ) : null}
        </dl>

        <div className="resume-card__actions">
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            onClick={onOpen}
            disabled={busy}
            className="jobs-btn-hue resume-card__open"
            aria-describedby={renaming ? undefined : titleId}
            aria-current={current ? 'true' : undefined}
          >
            {opening === 'editor' ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <SquarePenIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            Open
          </button>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            onClick={onTailor}
            disabled={busy}
            className="jobs-btn-soft"
            aria-describedby={renaming ? undefined : titleId}
            title="Tailor a copy of this résumé to a job"
          >
            {opening === 'tailor' ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            Tailor
          </button>
          <span className="ml-auto flex items-center gap-0.5">
            <PinButton
              className="resume-card__pin"
              item={{
                id: `resume:${summary.id}`,
                kind: 'resume',
                label: displayTitle,
                subtitle: subtitle || 'Résumé draft',
                to: `${JOBS_PATHS.resumes}?resume=${encodeURIComponent(summary.id)}`,
                badge: parsedPercent !== null ? `${parsedPercent}%` : undefined,
              }}
            />
            {foldActions && (hasTools || hasFileActions) ? (
              <MoreMenu label={`More actions for ${displayTitle}`} iconOnly width={240}>
                {(close) => (
                  <>
                    {onMakeDefault && !isDefault ? (
                      <MenuItem
                        icon={StarIcon}
                        label="Set as main"
                        hint="Sync to Job Companion, Job Search, Home and AI Apply"
                        close={close}
                        disabled={busy}
                        onClick={onMakeDefault}
                      />
                    ) : null}
                    {onImprove ? (
                      <MenuItem
                        icon={Wand2Icon}
                        label="Improve"
                        hint="See your score and suggested edits"
                        close={close}
                        disabled={busy}
                        onClick={onImprove}
                      />
                    ) : null}
                    {onMatches ? (
                      <MenuItem
                        icon={BriefcaseBusinessIcon}
                        label="Matching jobs"
                        hint="Score fit against a job description"
                        close={close}
                        disabled={busy}
                        onClick={onMatches}
                      />
                    ) : null}
                    {onInsights ? (
                      <MenuItem
                        icon={BrainIcon}
                        label="Insights"
                        close={close}
                        disabled={busy}
                        onClick={onInsights}
                      />
                    ) : null}
                    {onPractice ? (
                      <MenuItem
                        icon={GraduationCapIcon}
                        label="Practice"
                        close={close}
                        disabled={busy}
                        onClick={onPractice}
                      />
                    ) : null}
                    {hasTools && hasFileActions ? <hr className="my-1 border-edge" /> : null}
                    {onUpdateFile ? (
                      <MenuItem
                        icon={FileUpIcon}
                        label="Update from a file"
                        close={close}
                        disabled={busy}
                        opensDialog
                        onClick={onUpdateFile}
                      />
                    ) : null}
                    {onDuplicate ? (
                      <MenuItem
                        icon={CopyIcon}
                        label="Duplicate"
                        close={close}
                        disabled={busy}
                        onClick={onDuplicate}
                      />
                    ) : null}
                    {canDownload ? (
                      <MenuItem
                        icon={DownloadIcon}
                        label="Download original"
                        close={close}
                        disabled={busy}
                        onClick={onDownloadSource}
                      />
                    ) : null}
                    {canWrite ? (
                      <MenuItem
                        icon={Trash2Icon}
                        label="Delete"
                        close={close}
                        disabled={busy}
                        opensDialog
                        onClick={onDelete}
                      />
                    ) : null}
                  </>
                )}
              </MoreMenu>
            ) : null}
            {!foldActions ? (
              <>
                {onPractice ? (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    onClick={onPractice}
                    disabled={busy}
                    className="resume-card__icon"
                    aria-label={`Practice with LinearBits: ${summary.title}`}
                    title="Practice with LinearBits"
                  >
                    <GraduationCapIcon className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
                {onDuplicate ? (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    onClick={onDuplicate}
                    disabled={busy}
                    className="resume-card__icon"
                    aria-label={`Duplicate ${summary.title}`}
                    title="Duplicate"
                  >
                    {duplicating ? (
                      <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <CopyIcon className="h-3.5 w-3.5" aria-hidden />
                    )}
                  </button>
                ) : null}
                {canDownload ? (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    onClick={onDownloadSource}
                    disabled={busy}
                    className="resume-card__icon"
                    aria-label={`Download original file for ${summary.title}`}
                    title="Download original file"
                  >
                    <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
                {canWrite ? (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    onClick={onDelete}
                    disabled={busy}
                    className="resume-card__icon resume-card__icon--danger"
                    aria-label={`Delete ${summary.title}`}
                    title="Delete"
                  >
                    <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
              </>
            ) : null}
          </span>
        </div>
      </div>
    </article>
  );
}
