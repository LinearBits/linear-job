import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BotIcon,
  ChevronsUpDownIcon,
  ClipboardPasteIcon,
  Columns2Icon,
  FilePlus2Icon,
  FileUpIcon,
  LibraryIcon,
  Loader2Icon,
  UsersIcon,
} from 'lucide-react';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { MAX_SOURCE_RESUMES } from '@jobs/lib/resumeLimits';
import type { Resume, ResumeSummary } from '../data/resumesApi';
import type { ResumeOpenTarget } from '../useResumeStudioRouting';
import { ResumePopover } from '../workspace/ResumePopover';
import type { ResumeAddMode } from '../workspace/resumeWorkspaceTypes';
import { ResumeCard } from './ResumeCard';
import { ResumeCompareDialog } from './ResumeCompareDialog';
import type { ResumeCardInsight } from './useResumeCardInsights';

export interface ResumeSwitcherProps {
  resumes: readonly ResumeSummary[];
  insights: Readonly<Record<string, ResumeCardInsight | undefined>>;
  /** Called the first time the switcher opens, so card stats load on demand. */
  onRequestInsights: () => void;
  currentId: string | null;
  opening: { id: string; target: ResumeOpenTarget } | null;
  duplicatingId: string | null;
  canCreate: boolean;
  canDownloadSource: boolean;
  canBrowseDirectory: boolean;
  canAutoApply: boolean;
  aiApplyProLocked?: boolean;
  atLimit: boolean;
  sourceLimit?: number;
  creatingBlank: boolean;
  onOpen: (summary: ResumeSummary, target: ResumeOpenTarget) => void;
  onPractice: (summary: ResumeSummary) => void;
  onRename: (summary: ResumeSummary, title: string) => Promise<boolean>;
  onDuplicate: (summary: ResumeSummary) => void;
  onDelete: (summary: ResumeSummary) => void;
  onDownloadSource: (summary: ResumeSummary) => void;
  onAdd: (mode: ResumeAddMode) => void;
  onStartBlank: () => void;
  onBrowseDirectory: () => void;
  /** Loads a full résumé; given, two or more résumés can be compared side by side. */
  onLoadResume?: ((id: string) => Promise<Resume | null>) | undefined;
}

/**
 * The résumé library, folded into the command row: a popover of cards
 * (strength, tailored copies, every per-résumé action) with the ways
 * to add one more at the foot. It replaced the Library tab.
 */
export function ResumeSwitcher(props: ResumeSwitcherProps) {
  const sourceLimit = props.sourceLimit ?? MAX_SOURCE_RESUMES;
  const { resumes, currentId, opening, atLimit, canCreate } = props;
  const [compareOpen, setCompareOpen] = useState(false);
  const intakeBlocked = !canCreate || atLimit;
  const limitTitle = atLimit
    ? `You have ${sourceLimit} résumés — delete one to add another`
    : undefined;
  const limitNoteId = useId();

  return (
    <>
      <ResumePopover
        label="Your résumés"
        width={404}
        align="left"
        onOpenChange={(open) => {
          if (open) props.onRequestInsights();
        }}
        trigger={(triggerProps) => (
          <button
            tabIndex={0}
            {...triggerProps}
            className="resume-switcher-trigger"
            aria-label={`Your résumés (${resumes.length})${opening ? ', opening one' : ''}`}
            title="Switch, add or manage résumés"
          >
            {opening ? (
              <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <LibraryIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            <span aria-hidden className="hidden lg:inline">
              Library
            </span>
            <span className="resume-switcher-trigger__count" aria-hidden>
              {resumes.length}
            </span>
            <ChevronsUpDownIcon className="h-3 w-3 opacity-70" aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <div className="resume-switcher">
            <header className="resume-switcher__head">
              <div className="min-w-0 flex-1">
                <p className="resume-switcher__title">Your résumés</p>
                <p className="resume-switcher__slots">
                  {resumes.length > sourceLimit
                    ? `${resumes.length} stored · limit ${sourceLimit}`
                    : `${resumes.length} / ${sourceLimit} slots`}
                </p>
              </div>
              {props.onLoadResume && resumes.length > 1 ? (
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => {
                    close();
                    setCompareOpen(true);
                  }}
                  className="jobs-btn-soft"
                  title="Compare two résumés side by side"
                >
                  <Columns2Icon className="h-3.5 w-3.5" aria-hidden />
                  Compare
                </button>
              ) : null}
            </header>
            {resumes.length === 0 ? (
              <p className="resume-switcher__empty">
                {canCreate
                  ? 'No résumés yet. Upload one, paste its text, or start blank below.'
                  : 'No résumés saved yet.'}
              </p>
            ) : null}
            <ul
              className="resume-switcher__list"
              aria-label="Résumés"
              hidden={resumes.length === 0}
            >
              {resumes.map((summary) => {
                const isCurrent = summary.id === currentId;
                return (
                  <li key={summary.id} className="min-w-0">
                    <ResumeCard
                      summary={summary}
                      insight={props.insights[summary.id]}
                      current={isCurrent}
                      canWrite={canCreate}
                      canDownloadSource={props.canDownloadSource}
                      opening={opening?.id === summary.id ? opening.target : null}
                      duplicating={props.duplicatingId === summary.id}
                      onOpen={() => {
                        close();
                        props.onOpen(summary, 'editor');
                      }}
                      onTailor={() => {
                        close();
                        props.onOpen(summary, 'tailor');
                      }}
                      onPractice={
                        canCreate
                          ? () => {
                              close();
                              props.onPractice(summary);
                            }
                          : undefined
                      }
                      onDownloadSource={() => props.onDownloadSource(summary)}
                      onRename={canCreate ? (title) => props.onRename(summary, title) : undefined}
                      onDuplicate={
                        canCreate && !atLimit ? () => props.onDuplicate(summary) : undefined
                      }
                      onDelete={() => {
                        close();
                        props.onDelete(summary);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
            {canCreate ? (
              <div className="resume-switcher__foot">
                <p className="resume-switcher__eyebrow">New résumé</p>
                {atLimit ? (
                  <p id={limitNoteId} className="resume-switcher__limit">
                    You have {sourceLimit} résumés — delete one to add another. Tailored versions
                    don’t count toward the limit.
                  </p>
                ) : null}
                <div className="resume-switcher__add">
                  <button
                    tabIndex={intakeBlocked ? -1 : 0}
                    type="button"
                    disabled={intakeBlocked}
                    title={limitTitle}
                    aria-describedby={atLimit ? limitNoteId : undefined}
                    onClick={() => {
                      close();
                      props.onAdd('upload');
                    }}
                    className="resume-add-tile"
                  >
                    <FileUpIcon className="h-3.5 w-3.5" aria-hidden />
                    Upload
                  </button>
                  <button
                    tabIndex={intakeBlocked ? -1 : 0}
                    type="button"
                    disabled={intakeBlocked}
                    title={limitTitle}
                    aria-describedby={atLimit ? limitNoteId : undefined}
                    onClick={() => {
                      close();
                      props.onAdd('paste');
                    }}
                    className="resume-add-tile"
                  >
                    <ClipboardPasteIcon className="h-3.5 w-3.5" aria-hidden />
                    Paste text
                  </button>
                  <button
                    tabIndex={intakeBlocked || props.creatingBlank ? -1 : 0}
                    type="button"
                    disabled={intakeBlocked || props.creatingBlank}
                    title={limitTitle}
                    aria-describedby={atLimit ? limitNoteId : undefined}
                    onClick={() => {
                      close();
                      props.onStartBlank();
                    }}
                    className="resume-add-tile"
                  >
                    {props.creatingBlank ? (
                      <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <FilePlus2Icon className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Start blank
                  </button>
                </div>
              </div>
            ) : null}
            {props.canBrowseDirectory || props.canAutoApply ? (
              <div className="resume-switcher__links">
                {props.canBrowseDirectory ? (
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => {
                      close();
                      props.onBrowseDirectory();
                    }}
                    className="resume-switcher__link"
                  >
                    <UsersIcon className="h-3.5 w-3.5" aria-hidden />
                    Browse public résumés
                  </button>
                ) : null}
                {props.canAutoApply ? (
                  <Link to={JOBS_PATHS.applyAI} className="resume-switcher__link">
                    <BotIcon className="h-3.5 w-3.5" aria-hidden />
                    {props.aiApplyProLocked ? 'Open AI Apply · Pro' : 'Open AI Apply'}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </ResumePopover>
      {props.onLoadResume && resumes.length > 1 ? (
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
