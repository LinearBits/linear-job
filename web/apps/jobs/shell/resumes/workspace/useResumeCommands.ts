import { useMemo } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  Award,
  BookOpen,
  Braces,
  Brain,
  Briefcase,
  Camera,
  ClipboardCopy,
  CloudUpload,
  Contact,
  Eye,
  FileCode2,
  FileScan,
  FileText,
  FileType2,
  FolderGit2,
  GraduationCap,
  History,
  Keyboard,
  Maximize2,
  Megaphone,
  Minimize2,
  Palette,
  PencilLine,
  Save,
  Search,
  Sparkles,
  Target,
  Wand2,
  Wrench,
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
  { id: 'summary', label: 'Summary', icon: AlignLeft },
  { id: 'contact', label: 'Contact', icon: Contact },
  { id: 'experience', label: 'Experience', icon: Briefcase },
  { id: 'skills', label: 'Skills', icon: Wrench },
  { id: 'projects', label: 'Projects', icon: FolderGit2 },
  { id: 'education', label: 'Education', icon: GraduationCap },
  { id: 'certifications', label: 'Certifications', icon: Award },
] as const;

const PANELS: Record<ResumeEditorTab, { label: string; icon: typeof Eye; keywords: string }> = {
  edit: { label: 'Edit fields', icon: PencilLine, keywords: 'form contact dates tags' },
  review: {
    label: 'Improve: score, AI polish & fixes',
    icon: Wand2,
    keywords: 'review coach findings verbs dates polish ai rewrite strength score quick fixes',
  },
  meaning: {
    label: 'Insights: meaning & inference',
    icon: Brain,
    keywords: 'semantic meaning infer subtext implicit skills seniority analyze',
  },
  tailor: {
    label: 'Tailor to a job',
    icon: Sparkles,
    keywords: 'target job description keywords variant ats match token cache',
  },
  encyclopedia: {
    label: 'Tech Encyclopedia (160 skills)',
    icon: BookOpen,
    keywords: 'encyclopedia tech skills audit comparisons stacks cheat sheet vocabulary',
  },
  matches: { label: 'Job matches', icon: Target, keywords: 'jobs fit search' },
  prepare: { label: 'Practice with this résumé', icon: GraduationCap, keywords: 'interview' },
  design: {
    label: 'Design & page fit',
    icon: Palette,
    keywords: 'template font margin pages original look',
  },
  source: {
    label: 'File: how we read your upload',
    icon: FileScan,
    keywords: 'original file upload pdf docx parse import layout fonts x-ray source',
  },
  history: { label: 'History', icon: History, keywords: 'snapshots versions restore' },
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
        icon: Save,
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
        icon: Camera,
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
      icon: Search,
      keys: ['Mod', 'Shift', 'F'],
      keywords: 'search rename',
      run: openFind,
    });
    if (onBack) {
      commands.push({
        id: 'back',
        group: 'Résumé',
        label: `Back to ${backLabel}`,
        icon: ArrowLeft,
        keywords: 'library close exit',
        run: onBack,
      });
    }

    commands.push(
      {
        id: 'export-pdf',
        group: 'Export',
        label: 'Download PDF',
        icon: FileText,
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
              icon: FileType2,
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
        icon: FileCode2,
        keywords: 'export md readme github',
        run: () => downloadTextFile(`${stem}.md`, resumeMarkdown(mapping), 'text/markdown'),
      },
      {
        id: 'export-json',
        group: 'Export',
        label: 'Download JSON Resume',
        icon: Braces,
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
        icon: ClipboardCopy,
        keywords: 'clipboard paste form',
        run: () => copy(resumePlainText(mapping), 'Résumé text'),
      },
      {
        id: 'copy-md',
        group: 'Export',
        label: 'Copy as Markdown',
        icon: ClipboardCopy,
        keywords: 'clipboard md',
        run: () => copy(resumeMarkdown(mapping), 'Markdown'),
      },
    );
    if (!readOnly && !isGuest) {
      commands.push({
        id: 'export-storage',
        group: 'Export',
        label: 'Save a DOCX to connected storage',
        icon: CloudUpload,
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
          icon: Megaphone,
          keywords: 'linkedin title',
          hint: pitch.headline,
          run: () => copy(pitch.headline, 'Headline'),
        },
        {
          id: 'copy-pitch',
          group: 'Pitch kit',
          label: 'Copy 30-second pitch',
          icon: Megaphone,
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
        icon: Eye,
        keywords: 'public private share directory visibility',
        run: () => state.setIsPublic(!state.isPublic),
      });
    }
    commands.push(
      {
        id: 'focus',
        group: 'View',
        label: focusMode ? 'Leave focus mode' : 'Focus mode — just the page',
        icon: focusMode ? Minimize2 : Maximize2,
        keys: ['Mod', '.'],
        keywords: 'zen distraction full width',
        run: toggleFocusMode,
      },
      {
        id: 'shortcuts',
        group: 'View',
        label: 'Keyboard shortcuts',
        icon: Keyboard,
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
