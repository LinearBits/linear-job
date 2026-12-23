import { useMemo } from 'react';
import {
  AlignLeftIcon,
  ArrowLeftIcon,
  AwardIcon,
  BookOpenIcon,
  BracesIcon,
  BrainIcon,
  BriefcaseIcon,
  CameraIcon,
  ClipboardCopyIcon,
  CloudUploadIcon,
  ContactIcon,
  EyeIcon,
  FileCode2Icon,
  FileScanIcon,
  FileTextIcon,
  FileType2Icon,
  FolderGit2Icon,
  GraduationCapIcon,
  HistoryIcon,
  KeyboardIcon,
  Maximize2Icon,
  MegaphoneIcon,
  Minimize2Icon,
  PaletteIcon,
  PencilLineIcon,
  SaveIcon,
  SearchIcon,
  SparklesIcon,
  TargetIcon,
  Wand2Icon,
  WrenchIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { ResumeEditorTab } from './resumeWorkspaceTypes';
import type { ResumeEditorState } from '../useResumeEditorState';
import type { ResumeHistoryState } from '../history/useResumeHistory';
import type { DraftExport } from '../export/draftExport';
import { resumePlainText } from '../export/resumePlainText';
import {
  downloadTextFile,
  jsonResume,
  resumeFileStem,
  resumeMarkdown,
} from '../export/resumeMarkdown';
import { buildPitchKit } from '../coach/resumePitch';
import type { ResumeCommand } from './ResumeCommandPalette';

const SECTIONS = [
  { id: 'summary', label: 'Summary', icon: AlignLeftIcon },
  { id: 'contact', label: 'Contact', icon: ContactIcon },
  { id: 'experience', label: 'Experience', icon: BriefcaseIcon },
  { id: 'skills', label: 'Skills', icon: WrenchIcon },
  { id: 'projects', label: 'Projects', icon: FolderGit2Icon },
  { id: 'education', label: 'Education', icon: GraduationCapIcon },
  { id: 'certifications', label: 'Certifications', icon: AwardIcon },
] as const;

const PANELS: Record<ResumeEditorTab, { label: string; icon: typeof EyeIcon; keywords: string }> = {
  edit: { label: 'Edit fields', icon: PencilLineIcon, keywords: 'form contact dates tags' },
  review: {
    label: 'Improve: score, AI polish & fixes',
    icon: Wand2Icon,
    keywords: 'review coach findings verbs dates polish ai rewrite strength score quick fixes',
  },
  meaning: {
    label: 'Insights: meaning & inference',
    icon: BrainIcon,
    keywords: 'semantic meaning infer subtext implicit skills seniority analyze',
  },
  tailor: {
    label: 'Tailor to a job',
    icon: SparklesIcon,
    keywords: 'target job description keywords variant ats match token cache',
  },
  encyclopedia: {
    label: 'Tech Encyclopedia (160 skills)',
    icon: BookOpenIcon,
    keywords: 'encyclopedia tech skills audit comparisons stacks cheat sheet vocabulary',
  },
  matches: { label: 'Job matches', icon: TargetIcon, keywords: 'jobs fit search' },
  prepare: { label: 'Practice with this résumé', icon: GraduationCapIcon, keywords: 'interview' },
  design: {
    label: 'Design & page fit',
    icon: PaletteIcon,
    keywords: 'template font margin pages original look',
  },
  source: {
    label: 'File: how we read your upload',
    icon: FileScanIcon,
    keywords: 'original file upload pdf docx parse import layout fonts x-ray source',
  },
  history: { label: 'History', icon: HistoryIcon, keywords: 'snapshots versions restore' },
};

/** Writes text to the clipboard and says how it went. */
function useCopyText() {
  const { push: toast } = useToast();
  return (text: string, what: string) => {
    const failed = () => toast('Clipboard copy unavailable.', 'info');
    if (!navigator.clipboard?.writeText) return failed();
    void navigator.clipboard.writeText(text).then(() => toast(`${what} copied.`, 'good'), failed);
  };
}

/** Every résumé action, for the command palette. */
const runNow = (run: () => void) => run();

export function useResumeCommands({
  enabled,
  state,
  history,
  onBack,
  backLabel,
  readOnly,
  sideTabs,
  shortcutTabs = sideTabs,
  openSideTab,
  jumpToField,
  focusMode,
  toggleFocusMode,
  openFind,
  openShortcuts,
  extraCommands,
  guardExport = runNow,
  draftExport = null,
}: {
  /** Commands are only built while the palette is open (not on every keystroke). */
  enabled: boolean;
  state: ResumeEditorState;
  history: ResumeHistoryState;
  onBack?: (() => void) | undefined;
  backLabel: string;
  readOnly: boolean;
  sideTabs: readonly ResumeEditorTab[];
  /** The tools ⌥1…⌥N open, in order (the dock's strip); the rest have no key. */
  shortcutTabs?: readonly ResumeEditorTab[];
  openSideTab: (tab: ResumeEditorTab) => void;
  jumpToField: (path: string) => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  openFind: () => void;
  openShortcuts: () => void;
  /** Studio commands (lenses, tailoring, read aloud…), appended as given. */
  extraCommands?: readonly ResumeCommand[] | undefined;
  /** Runs a PDF/DOCX export, first asking about unfilled `[placeholders]`. */
  guardExport?: (run: () => void) => void;
  /** PDF/Word while a tailored draft is on the page (see draftExportFor). */
  draftExport?: DraftExport | null | undefined;
}): ResumeCommand[] {
  const { push: toast } = useToast();
  const copy = useCopyText();
  const { mapping, title, isDirty, isGuest } = state;

  return useMemo(() => {
    if (!enabled) return [];
    const stem = resumeFileStem(title);
    const exportVariant = draftExport?.exportVariant;
    const draftBlocked = draftExport?.blockedReason;
    const saveFirst = !exportVariant && !isGuest && isDirty;
    const commands: ResumeCommand[] = [];

    if (!readOnly) {
      commands.push({
        id: 'save',
        group: 'Résumé',
        label: 'Save changes',
        icon: SaveIcon,
        keys: ['Mod', 'S'],
        disabled: state.busy,
        run: () => void state.save(),
      });
    }
    if (!readOnly) {
      commands.push({
        id: 'snapshot',
        group: 'Résumé',
        label: 'Take a snapshot',
        icon: CameraIcon,
        keys: ['Mod', 'Shift', 'S'],
        keywords: 'version checkpoint history',
        run: () => {
          history.takeSnapshot('Snapshot');
          toast('Snapshot saved to History.', 'good');
        },
      });
    }
    commands.push({
      id: 'find',
      group: 'Résumé',
      label: readOnly ? 'Find in résumé' : 'Find & replace',
      icon: SearchIcon,
      keys: ['Mod', 'Shift', 'F'],
      keywords: 'search rename',
      run: openFind,
    });
    if (onBack) {
      commands.push({
        id: 'back',
        group: 'Résumé',
        label: `Back to ${backLabel}`,
        icon: ArrowLeftIcon,
        keywords: 'library close exit',
        run: onBack,
      });
    }

    commands.push(
      {
        id: 'export-pdf',
        group: 'Export',
        label: 'Download PDF',
        icon: FileTextIcon,
        keys: ['Mod', 'Shift', 'E'],
        keywords: 'export download',
        disabled: state.exporting || Boolean(draftBlocked) || saveFirst,
        hint: draftBlocked ?? (saveFirst ? 'Save your changes first' : undefined),
        run: exportVariant
          ? () => exportVariant('pdf')
          : () => guardExport(() => void state.handleExport()),
      },
      ...(isGuest
        ? []
        : [
            {
              id: 'export-docx',
              group: 'Export',
              label: 'Download Word (DOCX)',
              icon: FileType2Icon,
              keywords: 'export download word ats',
              disabled: state.exportingDocx || Boolean(draftBlocked) || saveFirst,
              hint: draftBlocked ?? (saveFirst ? 'Save your changes first' : undefined),
              run: exportVariant
                ? () => exportVariant('docx')
                : () => guardExport(() => void state.handleExportDocx()),
            } satisfies ResumeCommand,
          ]),
      {
        id: 'export-md',
        group: 'Export',
        label: 'Download Markdown',
        icon: FileCode2Icon,
        keywords: 'export md readme github',
        run: () => downloadTextFile(`${stem}.md`, resumeMarkdown(mapping), 'text/markdown'),
      },
      {
        id: 'export-json',
        group: 'Export',
        label: 'Download JSON Resume',
        icon: BracesIcon,
        keywords: 'export jsonresume schema portable',
        run: () =>
          downloadTextFile(
            `${stem}.resume.json`,
            `${JSON.stringify(jsonResume(mapping), null, 2)}\n`,
            'application/json',
          ),
      },
      {
        id: 'copy-text',
        group: 'Export',
        label: 'Copy as plain text',
        icon: ClipboardCopyIcon,
        keywords: 'clipboard paste form',
        run: () => copy(resumePlainText(mapping), 'Résumé text'),
      },
      {
        id: 'copy-md',
        group: 'Export',
        label: 'Copy as Markdown',
        icon: ClipboardCopyIcon,
        keywords: 'clipboard md',
        run: () => copy(resumeMarkdown(mapping), 'Markdown'),
      },
    );
    if (!readOnly && !isGuest) {
      commands.push({
        id: 'export-storage',
        group: 'Export',
        label: 'Save a DOCX to connected storage',
        icon: CloudUploadIcon,
        keywords: 'drive dropbox',
        disabled: state.storageExporting || isDirty,
        hint: isDirty ? 'Save your changes first' : undefined,
        run: () => void state.handleStorageExport(),
      });
    }

    const pitch = readOnly ? null : buildPitchKit(mapping);
    if (pitch)
      commands.push(
        {
          id: 'copy-headline',
          group: 'Pitch kit',
          label: 'Copy headline',
          icon: MegaphoneIcon,
          keywords: 'linkedin title',
          hint: pitch.headline,
          run: () => copy(pitch.headline, 'Headline'),
        },
        {
          id: 'copy-pitch',
          group: 'Pitch kit',
          label: 'Copy 30-second pitch',
          icon: MegaphoneIcon,
          keywords: 'elevator intro about',
          run: () => copy(pitch.pitch, 'Pitch'),
        },
      );

    sideTabs.forEach((tab) => {
      const panel = PANELS[tab];
      const index = shortcutTabs.indexOf(tab);
      commands.push({
        id: `panel-${tab}`,
        group: 'View',
        label: panel.label,
        icon: panel.icon,
        keys: index >= 0 && index < 9 ? ['Alt', String(index + 1)] : undefined,
        keywords: panel.keywords,
        run: () => openSideTab(tab),
      });
    });
    if (extraCommands) commands.push(...extraCommands);
    if (!readOnly) {
      commands.push({
        id: 'visibility',
        group: 'Résumé',
        label: state.isPublic ? 'Make private' : 'Make public',
        icon: EyeIcon,
        keywords: 'public private share directory visibility',
        run: () => state.setIsPublic(!state.isPublic),
      });
    }
    commands.push(
      {
        id: 'focus',
        group: 'View',
        label: focusMode ? 'Leave focus mode' : 'Focus mode — just the page',
        icon: focusMode ? Minimize2Icon : Maximize2Icon,
        keys: ['Mod', '.'],
        keywords: 'zen distraction full width',
        run: toggleFocusMode,
      },
      {
        id: 'shortcuts',
        group: 'View',
        label: 'Keyboard shortcuts',
        icon: KeyboardIcon,
        keys: ['?'],
        run: openShortcuts,
      },
    );

    if (!readOnly) {
      for (const section of SECTIONS) {
        commands.push({
          id: `jump-${section.id}`,
          group: 'Jump to',
          label: section.label,
          icon: section.icon,
          keywords: 'go section',
          run: () => jumpToField(section.id === 'contact' ? 'contact.name' : section.id),
        });
      }
    }
    return commands;
  }, [
    backLabel,
    copy,
    enabled,
    focusMode,
    history,
    isDirty,
    isGuest,
    jumpToField,
    mapping,
    onBack,
    openFind,
    openShortcuts,
    openSideTab,
    readOnly,
    extraCommands,
    guardExport,
    draftExport,
    sideTabs,
    shortcutTabs,
    state,
    title,
    toast,
    toggleFocusMode,
  ]);
}
