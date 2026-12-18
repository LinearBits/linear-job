import { useId, type ReactNode } from 'react';
import {
  ArrowLeft,
  Braces,
  Camera,
  ClipboardCopy,
  CloudUpload,
  Command,
  Download,
  Ellipsis,
  FileCode2,
  FileDown,
  FileText,
  FileType2,
  Globe,
  Keyboard,
  Loader2,
  Maximize2,
  Minimize2,
  Save,
  Search,
} from 'lucide-react';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { useToast } from '@linearbits/shared/ui/toast';
import { TOUR_ANCHORS, tourAnchor } from '@/surfaces/learning/learn/tour';
import { ActionMenu, type ActionMenuItem } from './ActionMenu';
import type { DraftExport } from './export/draftExport';
import { resumePlainText } from './export/resumePlainText';
import {
  downloadTextFile,
  jsonResume,
  resumeFileStem,
  resumeLatex,
  resumeMarkdown,
} from './export/resumeMarkdown';
import { Kbd } from './workspace/ResumeWorkspaceUi';
import { ResumePopover } from './workspace/ResumePopover';
import type { ResumeEditorState } from './useResumeEditorState';

/** An extra row in the More popover. */
export interface ResumeMoreItem {
  id: string;
  icon: typeof Search;
  label: string;
  onSelect: () => void;
  disabled?: boolean | undefined;
  /** Why it is disabled, as a tooltip. */
  title?: string | undefined;
}

/** One row of the "More" popover: icon, label, an optional shortcut. */
function MoreItem({
  icon: Icon,
  label,
  keys,
  pressed,
  disabled,
  title,
  onSelect,
}: {
  icon: typeof Search;
  label: string;
  keys?: readonly string[];
  pressed?: boolean;
  disabled?: boolean | undefined;
  title?: string | undefined;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      className="resume-more__item"
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {keys ? (
        <span className="resume-more__keys" aria-hidden>
          <Kbd keys={keys} />
        </span>
      ) : null}
    </button>
  );
}

/**
 * The studio's one command row: the résumé's name (edited in place) beside the
 * switcher, its live signals (draft status, version, target-job match,
 * strength, job matches), the AI menu, and every action on the whole résumé.
 * Secondary actions (Find & replace, focus mode, snapshot, visibility,
 * shortcuts) live in "More"; formats live in "Export".
 */
export function ResumeEditorActionBar({
  state,
  shownMapping: mapping,
  onBack,
  backLabel,
  switcher,
  signals,
  readOnlyNote,
  readOnlyActions,
  focusMode = false,
  onToggleFocusMode,
  onOpenPalette,
  onOpenFind,
  findOpen = false,
  onSnapshot,
  onOpenShortcuts,
  onOpenExportStudio,
  aiMenu,
  moreItems = [],
  guardExport = (run) => run(),
  draftExport = null,
  onDownloadOriginal,
}: {
  state: ResumeEditorState;
  /** Local exports reflect the draft or variant currently on the page. */
  shownMapping: ResumeEditorState['mapping'];
  /** Only set when the résumé was opened from somewhere to return to (the directory). */
  onBack?: (() => void) | undefined;
  backLabel: string;
  /** The résumé switcher (the library popover), beside the title. */
  switcher?: ReactNode;
  /** Status pills: draft status, strength, job matches. */
  signals?: ReactNode;
  /** Why a read-only résumé can't be saved, under its title. */
  readOnlyNote?: string | undefined;
  /** "Save as my copy" on a read-only résumé. */
  readOnlyActions?: ReactNode;
  focusMode?: boolean;
  onToggleFocusMode?: (() => void) | undefined;
  onOpenPalette?: (() => void) | undefined;
  onOpenFind?: (() => void) | undefined;
  findOpen?: boolean;
  onSnapshot?: (() => void) | undefined;
  onOpenShortcuts?: (() => void) | undefined;
  onOpenExportStudio?: (() => void) | undefined;
  /** The AI menu (polish · ask · redesign), beside Find. */
  aiMenu?: ReactNode;
  moreItems?: readonly ResumeMoreItem[];
  /** Runs a PDF/DOCX export, first asking about unfilled `[placeholders]` (usePlaceholderExportGuard). */
  guardExport?: (run: () => void) => void;
  /** PDF/Word/storage while a tailored draft is on the page (see draftExportFor). */
  draftExport?: DraftExport | null | undefined;
  /** Downloads the uploaded file's own bytes (only when there is one). */
  onDownloadOriginal?: (() => void) | undefined;
}) {
  const titleId = useId();
  const { push: toast } = useToast();
  const {
    resume,
    readOnly,
    title,
    setTitle,
    isPublic,
    setIsPublic,
    busy,
    isDirty,
    isGuest,
    exporting,
    exportingDocx,
    storageExporting,
    save,
    handleExport,
    handleExportDocx,
    handleStorageExport,
  } = state;
  const showSave = !readOnly && (isDirty || busy);
  const exportBusy = exporting || exportingDocx || storageExporting;
  const draftBlocked = draftExport?.blockedReason;
  const exportVariant = draftExport?.exportVariant;
  // A saved variant on the page exports itself, whatever the résumé under it holds.
  const saveFirst = !exportVariant && isDirty;
  const updated = relativeTime(resume.updatedAt);

  const exportItems: ActionMenuItem[] = [
    ...(onOpenExportStudio
      ? [
          {
            id: 'export-studio',
            label: 'Preview and export…',
            description: 'Live preview, an ATS check and every format',
            icon: FileText,
            onSelect: onOpenExportStudio,
          },
        ]
      : []),
    {
      id: 'pdf',
      label: exporting ? 'Exporting PDF…' : 'PDF',
      description: 'Selectable text, ready to send',
      icon: FileText,
      disabled: exporting || Boolean(draftBlocked) || (!isGuest && saveFirst),
      title:
        draftBlocked ??
        (!isGuest && saveFirst ? 'Save your latest changes before exporting PDF' : undefined),
      onSelect: exportVariant
        ? () => exportVariant('pdf')
        : () => guardExport(() => void handleExport()),
    },
  ];
  if (!isGuest) {
    exportItems.push({
      id: 'docx',
      label: exportingDocx ? 'Exporting DOCX…' : 'Word (DOCX)',
      description: 'Best for ATS forms and further editing',
      icon: FileType2,
      disabled: exportingDocx || Boolean(draftBlocked) || saveFirst,
      title:
        draftBlocked ?? (saveFirst ? 'Save your latest changes before exporting DOCX' : undefined),
      onSelect: exportVariant
        ? () => exportVariant('docx')
        : () => guardExport(() => void handleExportDocx()),
    });
  }
  if (onDownloadOriginal) {
    exportItems.push({
      id: 'original-file',
      label: 'Original file (as uploaded)',
      description: 'The exact file you uploaded, unchanged',
      icon: FileDown,
      onSelect: onDownloadOriginal,
    });
  }
  const stem = resumeFileStem(title);
  exportItems.push(
    {
      id: 'markdown',
      label: 'Markdown',
      description: 'For a README, a gist, or your site',
      icon: FileCode2,
      onSelect: () => downloadTextFile(`${stem}.md`, resumeMarkdown(mapping), 'text/markdown'),
    },
    {
      id: 'latex',
      label: 'LaTeX (.tex)',
      description: 'ATS-clean single-column Overleaf / TeX source',
      icon: FileCode2,
      onSelect: () => downloadTextFile(`${stem}.tex`, resumeLatex(mapping), 'application/x-tex'),
    },
    {
      id: 'json-resume',
      label: 'JSON Resume',
      description: 'The open format other résumé tools import',
      icon: Braces,
      onSelect: () =>
        downloadTextFile(
          `${stem}.resume.json`,
          `${JSON.stringify(jsonResume(mapping), null, 2)}\n`,
          'application/json',
        ),
    },
  );
  exportItems.push({
    id: 'plain-text',
    label: 'Copy as plain text',
    description: 'For paste-only application forms',
    icon: ClipboardCopy,
    onSelect: () => {
      const failed = () => toast('Clipboard copy unavailable.', 'info');
      if (!navigator.clipboard?.writeText) return failed();
      void navigator.clipboard
        .writeText(resumePlainText(mapping))
        .then(() => toast('Résumé copied as plain text.', 'good'), failed);
    },
  });
  if (!readOnly && !isGuest) {
    exportItems.push(
      {
        id: 'storage',
        label: storageExporting ? 'Saving to storage…' : 'Save DOCX to storage',
        description: 'A Word copy in your connected storage',
        icon: CloudUpload,
        disabled: storageExporting || Boolean(draftBlocked) || saveFirst,
        title:
          draftBlocked ??
          (saveFirst ? 'Save this résumé before exporting it to storage' : undefined),
        onSelect: exportVariant
          ? () => exportVariant('storage', { storageFormat: 'docx' })
          : () => void handleStorageExport('docx'),
      },
      {
        id: 'storage-pdf',
        label: storageExporting ? 'Saving to storage…' : 'Save PDF to storage',
        description: 'A PDF copy in your connected storage',
        icon: CloudUpload,
        disabled: storageExporting || Boolean(draftBlocked) || saveFirst,
        title:
          draftBlocked ??
          (saveFirst ? 'Save this résumé before exporting it to storage' : undefined),
        onSelect: exportVariant
          ? () => exportVariant('storage', { storageFormat: 'pdf' })
          : () => void handleStorageExport('pdf'),
      },
    );
  }

  return (
    <header
      className="jobs-cmd resume-cmd"
      data-hue="indigo"
      {...tourAnchor(TOUR_ANCHORS.jobsSection)}
    >
      <div className="jobs-cmd__lead resume-cmd__lead">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="jobs-btn-soft resume-cmd__back"
            data-icon-only
            aria-label={`Back to ${backLabel}`}
            title={`Back to ${backLabel}`}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
        <label htmlFor={titleId} className="sr-only">
          Résumé title
        </label>
        <input
          id={titleId}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape' && title !== resume.title) {
              e.preventDefault();
              e.stopPropagation();
              setTitle(resume.title);
            }
          }}
          disabled={readOnly}
          maxLength={200}
          placeholder="Untitled résumé"
          className="resume-cmd__title"
          title={updated ? `${title || 'Untitled résumé'} — updated ${updated}` : undefined}
        />
        {switcher}
        {/* Why a read-only résumé can't be saved, or that this one is public; the
            save state lives in the status bar. */}
        {readOnlyNote ? (
          <span className="resume-cmd__sub">
            <span className="resume-cmd__note" title={readOnlyNote}>
              {readOnlyNote}
            </span>
          </span>
        ) : isPublic ? (
          <span className="resume-cmd__sub">
            <span className="resume-cmd__public" title="Public résumé — listed in public résumés">
              <Globe className="h-3 w-3" aria-hidden />
              <span className="resume-cmd__public-label">Public</span>
            </span>
          </span>
        ) : null}
      </div>

      {signals ? <div className="resume-cmd__signals">{signals}</div> : null}

      <div className="jobs-cmd__actions">
        {readOnlyActions}
        {aiMenu}
        <ActionMenu
          label={exportBusy ? 'Exporting…' : 'Export'}
          icon={Download}
          items={exportItems}
          size="sm"
          variant={showSave ? 'secondary' : 'primary'}
          className={`resume-cmd__export ${showSave ? 'jobs-btn-soft' : 'jobs-btn-hue'}`}
          labelClassName="sr-only lg:not-sr-only"
        />
        <ResumePopover
          label="More résumé actions"
          width={260}
          align="right"
          trigger={(props) => (
            <button
              {...props}
              className="jobs-btn-soft"
              data-icon-only
              aria-label="More résumé actions"
              title="More"
            >
              <Ellipsis className="h-4 w-4" aria-hidden />
            </button>
          )}
        >
          {(close) => (
            <div className="resume-more">
              {onOpenFind ? (
                <MoreItem
                  icon={Search}
                  label={readOnly ? 'Find in résumé' : 'Find and replace'}
                  keys={['Mod', 'Shift', 'F']}
                  pressed={findOpen}
                  onSelect={() => {
                    // The bar takes focus into its Find field.
                    close(false);
                    onOpenFind();
                  }}
                />
              ) : null}
              {!readOnly ? (
                <label className="resume-more__item resume-more__switch">
                  <Globe className="h-3.5 w-3.5" aria-hidden />
                  <span className="min-w-0 flex-1">
                    Public
                    <span className="resume-more__hint">
                      {isPublic ? 'Listed in public résumés' : 'Only you can see it'}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={isPublic}
                    aria-checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                  />
                  <span aria-hidden className="resume-more__track" />
                </label>
              ) : null}
              {onToggleFocusMode ? (
                <MoreItem
                  icon={focusMode ? Minimize2 : Maximize2}
                  label={focusMode ? 'Show the rails' : 'Focus mode — just the page'}
                  keys={['Mod', '.']}
                  pressed={focusMode}
                  onSelect={() => {
                    close();
                    onToggleFocusMode();
                  }}
                />
              ) : null}
              {onSnapshot ? (
                <MoreItem
                  icon={Camera}
                  label="Take a snapshot"
                  keys={['Mod', 'Shift', 'S']}
                  onSelect={() => {
                    close();
                    onSnapshot();
                  }}
                />
              ) : null}
              {moreItems.map((item) => (
                <MoreItem
                  key={item.id}
                  icon={item.icon}
                  label={item.label}
                  disabled={item.disabled}
                  title={item.title}
                  onSelect={() => {
                    close();
                    item.onSelect();
                  }}
                />
              ))}
              {onOpenPalette ? (
                <MoreItem
                  icon={Command}
                  label="All résumé actions"
                  keys={['Mod', '/']}
                  onSelect={() => {
                    close();
                    onOpenPalette();
                  }}
                />
              ) : null}
              {onOpenShortcuts ? (
                <MoreItem
                  icon={Keyboard}
                  label="Keyboard shortcuts"
                  keys={['?']}
                  onSelect={() => {
                    close();
                    onOpenShortcuts();
                  }}
                />
              ) : null}
            </div>
          )}
        </ResumePopover>
        {showSave ? (
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy}
            className="jobs-btn-hue resume-cmd__save"
            aria-keyshortcuts="Meta+S Control+S"
            title="Save (⌘S)"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden />
            )}
            <span className="resume-cmd__save-label">{busy ? 'Saving…' : 'Save'}</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
