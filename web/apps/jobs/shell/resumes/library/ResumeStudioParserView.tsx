import { lazy, Suspense, type ReactNode, type RefObject } from 'react';
import { FileTextIcon, LayoutTemplateIcon, Loader2Icon, ScanTextIcon } from 'lucide-react';
import { JobsCommandRow, JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { ResumeStatusBanner } from './ResumeLanding';

const LazyResumeParserRoot = lazy(() =>
  import('@jobs/shell/resume-parser/ResumeParserRoot').then((m) => ({
    default: m.ResumeParserRoot,
  })),
);
const LazyParserPage = lazy(() => import('@jobs/shell/resume-parser/pages/ParserPage'));
const LazyTemplatesPage = lazy(() => import('@jobs/shell/resume-parser/pages/TemplatesPage'));

export type ResumeStudioTabId = 'hub' | 'parser' | 'templates';

export function ResumeStudioSectionTabs({
  activeTab,
  onSelectHub,
  onSelectParserView,
}: {
  activeTab: ResumeStudioTabId;
  onSelectHub: () => void;
  onSelectParserView: (next: 'parser' | 'templates') => void;
}) {
  return (
    <JobsSegmented
      label="Résumé Studio sections"
      value={activeTab}
      options={[
        { id: 'hub', label: 'My Résumés', icon: FileTextIcon },
        { id: 'parser', label: 'Parser', icon: ScanTextIcon },
        { id: 'templates', label: 'Templates', icon: LayoutTemplateIcon },
      ]}
      onChange={(next) => {
        if (next === 'hub') onSelectHub();
        else onSelectParserView(next);
      }}
    />
  );
}

export function ResumeStudioParserView({
  mode,
  views,
}: {
  mode: 'parser' | 'templates';
  views: ReactNode;
}) {
  return (
    <div className="resume-hub">
      <JobsCommandRow
        title="Résumé Studio"
        headingLevel={1}
        hue="indigo"
        className="resume-hub__bar"
        views={views}
      />
      <div className="mx-auto w-full max-w-6xl px-4 py-4 md:px-6">
        <Suspense
          fallback={
            <div className="p-8 text-center text-sm text-ink3" role="status">
              Loading {mode === 'templates' ? 'templates' : 'résumé parser'}…
            </div>
          }
        >
          <LazyResumeParserRoot embedded>
            {mode === 'templates' ? <LazyTemplatesPage embedded /> : <LazyParserPage embedded />}
          </LazyResumeParserRoot>
        </Suspense>
      </div>
    </div>
  );
}

export function ResumeStudioNotices({
  deleteSuccess,
  deleteSuccessRef,
  canUndoDelete,
  undoBusy,
  onUndoDelete,
  onDismissDeleteNotice,
  openError,
  onDismissOpenError,
  openingTitle,
  onCancelOpen,
  creatingBlankBanner,
}: {
  deleteSuccess: string;
  deleteSuccessRef: RefObject<HTMLParagraphElement | null>;
  canUndoDelete: boolean;
  undoBusy: boolean;
  onUndoDelete: () => void;
  onDismissDeleteNotice: () => void;
  openError: string;
  onDismissOpenError: () => void;
  openingTitle: string | null;
  onCancelOpen: () => void;
  creatingBlankBanner: boolean;
}) {
  return (
    <>
      {deleteSuccess ? (
        <ResumeStatusBanner
          tone="good"
          onDismiss={onDismissDeleteNotice}
          action={
            canUndoDelete ? { label: 'Undo', busy: undoBusy, onClick: onUndoDelete } : undefined
          }
        >
          <p
            ref={deleteSuccessRef}
            role="status"
            tabIndex={-1}
            className="min-w-0 flex-1 outline-none"
          >
            {deleteSuccess}
          </p>
        </ResumeStatusBanner>
      ) : null}
      {openError ? (
        <ResumeStatusBanner tone="bad" onDismiss={onDismissOpenError}>
          <p role="alert" className="min-w-0 flex-1">
            {openError}
          </p>
        </ResumeStatusBanner>
      ) : null}
      {openingTitle !== null ? (
        <p role="status" className="resume-banner" data-tone="info">
          <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
          <span className="min-w-0 flex-1 truncate">Opening “{openingTitle}”…</span>
          <button
            tabIndex={0}
            type="button"
            onClick={onCancelOpen}
            className="resume-banner__dismiss"
          >
            Cancel
          </button>
        </p>
      ) : null}
      {creatingBlankBanner ? (
        <p role="status" className="resume-banner" data-tone="info">
          <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
          Creating a blank résumé…
        </p>
      ) : null}
    </>
  );
}
