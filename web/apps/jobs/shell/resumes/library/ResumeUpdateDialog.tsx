import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, FileUp, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { showProviderSettings } from '../data/resumeIntakeErrors';
import { isOpenAIKeyError } from '../formatResumeAiError';
import { previewResumeFile, type ResumeMapping } from '../data/resumesApi';
import { parseJsonResumeImport, parseMarkdownResumeImport } from '../export/resumePortableImport';
import { diffResumes } from '../history/resumeHistory';
import { useResumeFormats } from '../useResumeFormats';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import { useResumeImportGate } from './ResumeImportGate';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';

type MergeSection =
  | 'contact'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'projects'
  | 'education'
  | 'certifications';

const MERGE_SECTIONS: readonly { id: MergeSection; label: string }[] = [
  { id: 'contact', label: 'Contact & Headline' },
  { id: 'summary', label: 'Summary' },
  { id: 'skills', label: 'Skills' },
  { id: 'experience', label: 'Experience' },
  { id: 'projects', label: 'Projects' },
  { id: 'education', label: 'Education' },
  { id: 'certifications', label: 'Certifications' },
];

/**
 * Whether the parsed file has this section at all. A reader that missed a
 * section hands back an empty list or blank text; merging that would wipe the
 * user's own section, so it is offered as "Not in file" instead.
 */
function inFile(mapping: ResumeMapping, id: MergeSection): boolean {
  switch (id) {
    case 'contact':
      return Object.values(mapping.contact ?? {}).some((value) =>
        Array.isArray(value)
          ? value.some((link) => Boolean(link?.trim()))
          : typeof value === 'string' && !!value.trim(),
      );
    case 'summary':
      return Boolean(mapping.summary?.trim());
    default:
      return (mapping[id]?.length ?? 0) > 0;
  }
}

/**
 * Update an existing résumé slot from a newer file of any type the intake
 * takes (the reader's formats, plus Markdown and JSON Resume): previews
 * section diffs first and lets the user cherry-pick which sections to merge
 * without losing their template or history.
 */
export function ResumeUpdateDialog({
  open,
  onClose,
  currentTitle,
  currentMapping,
  initialFile = null,
  onApplyMerge,
  onOpenSettings,
}: {
  onOpenSettings: () => void;
  open: boolean;
  onClose: () => void;
  currentTitle: string;
  currentMapping: ResumeMapping;
  initialFile?: File | null;
  onApplyMerge: (nextMapping: ResumeMapping, note: string) => void;
}) {
  const titleId = useId();
  const access = useResumeImportGate(open);
  const connectAi = useJobsConnectAIOptional();
  const openConnect = useCallback(() => {
    if (connectAi) {
      connectAi.openConnectAi({
        reason: 'Connect your LLM to parse PDF, Word, or text updates. JSON and Markdown files merge without an LLM.',
        onConnected: () => access.refresh(),
      });
      return;
    }
    onOpenSettings();
  }, [access, connectAi, onOpenSettings]);
  const aiReady = open && access.status === 'ready';
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingFileRef = useRef<File | null>(null);
  const { accept, extensionSentence, validate } = useResumeFormats(open);
  const [parsing, setParsing] = useState(false);
  const [error, setErrorState] = useState<{ message: string; code?: string | undefined } | null>(
    null,
  );
  const setError = (message: string, code?: string) =>
    setErrorState(message ? { message, code } : null);
  const [dragOver, setDragOver] = useState(false);
  const [incomingName, setIncomingName] = useState('');
  const [incomingMapping, setIncomingMapping] = useState<ResumeMapping | null>(null);
  const [selected, setSelected] = useState<Record<MergeSection, boolean>>({
    contact: true,
    summary: true,
    skills: true,
    experience: true,
    projects: true,
    education: true,
    certifications: true,
  });

  // Only the latest file's reading lands: a slow PDF must not replace a file
  // dropped after it, nor fill the dialog after it was closed.
  const parseRun = useRef(0);
  const handleFile = useCallback(
    async (file: File) => {
      if (!open) return;
      const run = ++parseRun.current;
      const current = () => run === parseRun.current;
      const invalid = validate(file);
      if (invalid) {
        pendingFileRef.current = null;
        setIncomingName('');
        setIncomingMapping(null);
        setError(invalid.message);
        setParsing(false);
        return;
      }
      const lower = file.name.toLowerCase();
      const isStructured =
        lower.endsWith('.json') || lower.endsWith('.md') || lower.endsWith('.markdown');
      if (!isStructured && access.status === 'checking') {
        pendingFileRef.current = file;
        setError('');
        setIncomingName(file.name);
        setIncomingMapping(null);
        setParsing(true);
        return;
      }
      pendingFileRef.current = null;
      setParsing(true);
      setError('');
      setIncomingName(file.name);
      // The previous file's reading must not stay mergeable under this name
      // if this one fails to parse.
      setIncomingMapping(null);
      try {
        if (lower.endsWith('.json')) {
          const text = await file.text();
          if (!current()) return;
          const parsed = parseJsonResumeImport(text);
          if (!parsed) {
            setError('Could not parse JSON Resume schema from this file.');
            return;
          }
          setIncomingMapping(parsed.mapping);
          return;
        }
        if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
          const text = await file.text();
          if (!current()) return;
          const parsed = parseMarkdownResumeImport(text, currentTitle);
          setIncomingMapping(parsed.mapping);
          return;
        }
        if (!aiReady) {
          setError(
            'Connect your own LLM provider to parse PDF, Word, or text updates. JSON and Markdown files merge without an LLM.',
            'provider_key_required',
          );
          return;
        }
        const res = await previewResumeFile(file, currentTitle);
        if (!current()) return;
        if (!res.ok) {
          setIncomingName('');
          setError(res.error, res.code);
          if (showProviderSettings(res.code) || isOpenAIKeyError(res.error)) {
            openConnect();
          }
          return;
        }
        if (
          res.data.parseError ||
          res.data.parseErrorCode ||
          res.data.parseMode !== 'ai' ||
          !res.data.mapping
        ) {
          setIncomingName('');
          const msg =
            res.data.parseError ||
            'AI could not read this résumé. Connect or verify your LLM and try again.';
          const code = res.data.parseErrorCode ?? 'resume_ai_parse_failed';
          setError(msg, code);
          if (showProviderSettings(code) || isOpenAIKeyError(msg)) {
            openConnect();
          }
          return;
        }
        setIncomingMapping(res.data.mapping);
      } catch {
        if (current()) setError('Failed to read or parse this file.');
      } finally {
        if (current()) setParsing(false);
      }
    },
    [access.status, aiReady, currentTitle, open, openConnect, validate],
  );

  // Reset state cleanly when closing, and auto-parse a dropped initialFile once access check settles.
  const processedInitialRef = useRef<File | null>(null);
  useEffect(() => {
    if (!open) {
      parseRun.current += 1;
      processedInitialRef.current = null;
      pendingFileRef.current = null;
      setIncomingName('');
      setIncomingMapping(null);
      setError('');
      setParsing(false);
      setDragOver(false);
      return;
    }
    if (pendingFileRef.current && access.status !== 'checking') {
      const queued = pendingFileRef.current;
      pendingFileRef.current = null;
      void handleFile(queued);
      return;
    }
    if (initialFile && processedInitialRef.current !== initialFile) {
      processedInitialRef.current = initialFile;
      void handleFile(initialFile);
    }
  }, [access.status, handleFile, initialFile, open]);

  const changes = useMemo(() => {
    if (!incomingMapping) return [];
    return diffResumes(
      { title: currentTitle, mapping: currentMapping },
      { title: currentTitle, mapping: incomingMapping },
    );
  }, [currentMapping, currentTitle, incomingMapping]);
  const changeBySection = useMemo(
    () => new Map(changes.map((change) => [change.section, change.detail])),
    [changes],
  );

  // A new file preselects what it changes and has; unchanged sections stay unticked.
  useEffect(() => {
    if (!incomingMapping) return;
    setSelected(
      Object.fromEntries(
        MERGE_SECTIONS.map(({ id }) => [
          id,
          inFile(incomingMapping, id) && changeBySection.has(id),
        ]),
      ) as Record<MergeSection, boolean>,
    );
  }, [changeBySection, incomingMapping]);

  const applySelected = () => {
    if (!incomingMapping) return;
    const take = (id: MergeSection) => selected[id] && inFile(incomingMapping, id);
    const next: ResumeMapping = {
      ...currentMapping,
      ...(take('contact') && incomingMapping.contact ? { contact: incomingMapping.contact } : {}),
      ...(take('summary') && incomingMapping.summary !== undefined
        ? { summary: incomingMapping.summary }
        : {}),
      ...(take('skills') && incomingMapping.skills ? { skills: incomingMapping.skills } : {}),
      ...(take('experience') && incomingMapping.experience
        ? { experience: incomingMapping.experience }
        : {}),
      ...(take('projects') && incomingMapping.projects
        ? { projects: incomingMapping.projects }
        : {}),
      ...(take('education') && incomingMapping.education
        ? { education: incomingMapping.education }
        : {}),
      ...(take('certifications') && incomingMapping.certifications
        ? { certifications: incomingMapping.certifications }
        : {}),
    };
    onApplyMerge(next, incomingName || 'Updated from file');
    onClose();
  };

  const filePicker = (
    <>
      <div
        className="jobs-dialog__body grid gap-3"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void handleFile(dropped);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />

        {/* One drop row: the file (or the formats it takes) and the button. */}
        <div
          className={cn(
            'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2.5',
            dragOver ? 'border-accent bg-panel' : 'border-[var(--jobs-hairline)]',
          )}
        >
          <span className="min-w-0 flex-1 text-[length:var(--fs-xs)]">
            {incomingName ? (
              <span className="block truncate font-medium text-ink">{incomingName}</span>
            ) : (
              <span className="block text-ink2">Drop a file here, or choose one</span>
            )}
            {parsing ? (
              <span role="status" className="flex items-center gap-1.5 text-ink3">
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden />
                Reading sections…
              </span>
            ) : (
              <span className="block text-[11px] text-ink3">{extensionSentence}</span>
            )}
          </span>
          <button
            type="button"
            disabled={parsing}
            onClick={() => inputRef.current?.click()}
            className={incomingMapping ? 'jobs-btn-soft' : 'jobs-btn-hue'}
          >
            {parsing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <FileUp className="h-3.5 w-3.5" aria-hidden />
            )}
            {incomingMapping ? 'Choose another file' : 'Choose updated résumé file'}
          </button>
        </div>

        {error ? (
          <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
            {error.message}
            {(showProviderSettings(error.code) || isOpenAIKeyError(error.message)) && (
              <button type="button" className="ml-2 underline" onClick={openConnect}>
                Connect your LLM
              </button>
            )}
          </p>
        ) : null}

        {incomingMapping ? (
          <fieldset className="grid gap-1">
            <legend className="mb-1 flex w-full items-center justify-between gap-2 text-[length:var(--fs-xs)] font-semibold text-ink">
              <span>Detected changes ({changes.length})</span>
              <span className="font-normal text-ink3">Template and design stay as they are</span>
            </legend>
            {MERGE_SECTIONS.map((sec) => {
              const present = inFile(incomingMapping, sec.id);
              const detail = changeBySection.get(sec.id);
              return (
                <label
                  key={sec.id}
                  className={cn(
                    'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[length:var(--fs-xs)]',
                    present ? 'cursor-pointer hover:bg-[var(--jobs-muted-fill)]' : 'opacity-60',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={present && selected[sec.id]}
                    disabled={!present}
                    onChange={(e) =>
                      setSelected((prev) => ({ ...prev, [sec.id]: e.target.checked }))
                    }
                  />
                  <span className="w-36 shrink-0 font-medium text-ink">{sec.label}</span>
                  <span className="min-w-0 flex-1 truncate text-ink3" title={detail}>
                    {!present ? 'Not in file' : (detail ?? 'No change')}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
      </div>
      {incomingMapping ? (
        <div className="jobs-dialog__foot">
          <button type="button" onClick={onClose} className="jobs-btn-soft">
            Cancel
          </button>
          <button
            type="button"
            onClick={applySelected}
            disabled={!MERGE_SECTIONS.some(({ id }) => selected[id] && inFile(incomingMapping, id))}
            className="jobs-btn-hue"
          >
            <Check className="h-3.5 w-3.5" aria-hidden />
            Merge selected sections
          </button>
        </div>
      ) : null}
    </>
  );

  return (
    <ResumeDialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="resume-add-dialog max-w-2xl"
    >
      <JobsDialogHeader
        titleId={titleId}
        title={`Update “${currentTitle}” from a file`}
        description="Your AI provider reads the file. Choose sections to merge. A snapshot is saved first."
        icon={FileUp}
        hue="indigo"
        onClose={onClose}
        closeLabel="Close update dialog"
      />

      {filePicker}
    </ResumeDialog>
  );
}
