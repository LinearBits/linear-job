import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ScanTextIcon } from 'lucide-react';
import {
  announce,
  ConfirmDialog,
  PageFrame,
  PageStack,
  PageToolbar,
  rescueFocus,
  usePageKeys,
  useQueryParam,
} from '@linearbits/sdk/ui';
import { useResumeFormats } from '@jobs/shell/resumes/useResumeFormats';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import { IntakePanel } from '../components/IntakePanel';
import { JobsResumeBridgeSheet } from '../components/JobsResumeBridgeSheet';
import { ParserActions } from '../components/ParserActions';
import { ParserLanding } from '../components/ParserLanding';
import { RESUME_VIEWS, type ResumeView } from '../components/ResultToolbar';
import { ResultWorkspace } from '../components/ResultWorkspace';
import { ResumeEditor } from '../components/ResumeEditor';
import { SourceSummary } from '../components/SourceSummary';
import { errorMessage } from '../lib/errorMessage';
import {
  libraryReading,
  pastedResumeFile,
  readResumeFile,
  ResumeReadError,
} from '../lib/readResume';
import { portableResumeJson, reviewNotices, validateResumeText } from '../lib/resumeUtils';
import { SAMPLE_LABEL, SAMPLE_READING } from '../lib/sampleResume';
import {
  hasUnkeptCorrections,
  markCorrectionsKept,
  openReading,
  resetParserSession,
  saveCorrections,
  undoCorrections,
  useParserSession,
} from '../lib/session';
import type { ParsedResume, ParserResult } from '../lib/types';
import { useCopyFeedback } from '../lib/useCopyFeedback';
import { useProfileDisplay } from '../lib/useProfileDisplay';
import '../resumeParser.css';

interface Reading {
  file: File;
  label: string;
}

/**
 * `/jobs/resume-parser`: upload or paste a résumé for the AI reader, explore it
 * by hovering over its terms, correct every detail (with undo), copy the
 * portable JSON, pick a CV template and download. The result view lives in the
 * URL (`?view=json`), and `e` opens the editor.
 */
export default function ParserPage({ embedded = false }: { readonly embedded?: boolean } = {}) {
  const runtime = useAppRuntime();
  const session = useParserSession();
  const { result, originalResult, sourceLabel, corrections } = session;
  const formats = useResumeFormats(result === null);
  const connectAi = useJobsConnectAIOptional();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ResumeReadError | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [view, setView] = useQueryParam<ResumeView>(embedded ? 'parserView' : 'view', 'profile', {
    allowed: RESUME_VIEWS,
  });
  const [editorOpen, setEditorOpen] = useState(false);
  const [jobsLibraryOpen, setJobsLibraryOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [startedOver, setStartedOver] = useState(false);
  const [copyState, copyText, resetCopy] = useCopyFeedback();
  const display = useProfileDisplay();
  const request = useRef<AbortController | null>(null);
  const profileHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusProfile = useRef(false);

  const hasCorrections = corrections !== null;

  useEffect(() => {
    const pending = request;
    return () => pending.current?.abort();
  }, []);

  useEffect(() => {
    if (!result || !focusProfile.current || view !== 'profile') return;
    focusProfile.current = false;
    rescueFocus(profileHeadingRef);
  }, [result, view]);

  const show = useCallback(
    (label: string, next: ParserResult) => {
      request.current?.abort();
      request.current = null;
      focusProfile.current = true;
      openReading(runtime, label, next);
      setReading(null);
      setBusy(false);
      setError(null);
      setStartedOver(false);
      setEditorOpen(false);
      setView('profile');
    },
    [runtime, setView],
  );

  const refuse = (message: string) => setError(new ResumeReadError(message, false, false));

  const read = useCallback(
    async (next: Reading) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setReading(next);
      setError(null);
      setBusy(true);
      try {
        const found = await readResumeFile(next.file, controller.signal);
        if (controller.signal.aborted) return;
        show(next.label, found);
        announce('Résumé read. Hover over a term to see what it is.');
      } catch (failure) {
        if (controller.signal.aborted) return;
        setBusy(false);
        setError(
          failure instanceof ResumeReadError
            ? failure
            : new ResumeReadError(
                errorMessage(failure, 'Something went wrong. Please try again.'),
                true,
                false,
              ),
        );
      }
    },
    [show],
  );

  const readFile = (file: File) => {
    const invalid = formats.validate(file);
    if (invalid) refuse(invalid.message);
    else void read({ file, label: file.name });
  };

  const readText = (text: string) => {
    const invalid = validateResumeText(text);
    if (invalid) refuse(invalid);
    else void read({ file: pastedResumeFile(text), label: 'Pasted résumé' });
  };

  const connectProvider = () =>
    connectAi?.openConnectAi({
      reason: 'Connect an AI provider to read this résumé.',
      onConnected: () => {
        if (reading) void read(reading);
      },
    });

  const reset = () => {
    request.current?.abort();
    resetParserSession(runtime);
    setBusy(false);
    setError(null);
    setReading(null);
    setView('profile');
    setEditorOpen(false);
    setStartedOver(true);
    resetCopy();
  };

  const structuredJson = useMemo(() => (result ? portableResumeJson(result) : ''), [result]);

  const notices = useMemo(() => (result ? reviewNotices(result.diagnostics) : []), [result]);

  const saveEdits = (resume: ParsedResume) => {
    saveCorrections(runtime, resume);
    setEditorOpen(false);
    setView('profile');
  };

  const undoEdits = () => {
    undoCorrections(runtime);
    announce('Corrections undone. Showing the résumé as it was read.');
  };

  const copyData = async () => {
    const copied = await copyText(structuredJson);
    announce(copied ? 'Résumé data copied.' : 'Could not copy the résumé data.');
  };

  usePageKeys(
    { e: { run: () => setEditorOpen(true), label: 'Edit details' } },
    result !== null && !busy,
  );
  const fileName = sourceLabel || reading?.label || 'Résumé';

  const actions = (
    <ParserActions
      result={result}
      busy={busy}
      onNewResume={() => (hasUnkeptCorrections(session) ? setConfirmReset(true) : reset())}
      onOpenJobsLibrary={() => setJobsLibraryOpen(true)}
    />
  );

  const stack = (
    <PageStack className="erp-resume-parser">
      {result ? (
        <>
          <PageToolbar
            label="Résumé source"
            print="params"
            start={<SourceSummary fileName={fileName} result={result} edited={hasCorrections} />}
          />

          <ResultWorkspace
            result={result}
            view={view}
            onViewChange={(next) => setView(next, { push: true })}
            display={display}
            canUndo={hasCorrections && originalResult !== null}
            onUndo={undoEdits}
            copyState={copyState}
            onCopy={() => void copyData()}
            onEdit={() => setEditorOpen(true)}
            notices={notices}
            corrected={hasCorrections}
            json={structuredJson}
            headingRef={profileHeadingRef}
          />

          {editorOpen && (
            <ResumeEditor
              resume={result.resume}
              onCancel={() => setEditorOpen(false)}
              onSave={saveEdits}
            />
          )}
          <ConfirmDialog
            open={confirmReset}
            title="Start a new résumé?"
            body={`Your corrections to ${fileName} will be discarded. Download it or save it to Linear Jobs first to keep them.`}
            confirmLabel="Discard corrections"
            onConfirm={() => {
              setConfirmReset(false);
              reset();
            }}
            onClose={() => setConfirmReset(false)}
          />
        </>
      ) : (
        <ParserLanding>
          <IntakePanel
            takeFocus={startedOver}
            busy={busy}
            fileName={fileName}
            accept={formats.accept}
            formatsLine={`${formats.extensionList} · up to ${formats.maxSizeLabel}`}
            error={error?.message ?? null}
            canRetry={Boolean(error?.canRetry && reading)}
            onFile={readFile}
            onFileCountError={() => refuse('Choose one résumé at a time.')}
            onText={readText}
            onSample={() => show(SAMPLE_LABEL, SAMPLE_READING)}
            onRetry={() => {
              if (reading) void read(reading);
            }}
            onConnectAi={error?.needsProvider && connectAi ? connectProvider : undefined}
            onDismissError={() => setError(null)}
          />
        </ParserLanding>
      )}
      <JobsResumeBridgeSheet
        open={jobsLibraryOpen}
        currentResume={result?.resume ?? null}
        currentLabel={fileName}
        onLoadIntoParser={({ mapping, label }) => show(label, libraryReading(mapping))}
        onSaved={() => markCorrectionsKept(runtime)}
        onClose={() => setJobsLibraryOpen(false)}
      />
    </PageStack>
  );

  if (embedded) {
    return (
      <>
        <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{actions}</div>
        {stack}
      </>
    );
  }

  return (
    <PageFrame
      icon={ScanTextIcon}
      title="Résumé parser"
      description="Explore a résumé, correct any mistakes, then download it formatted or copy the details as JSON."
      actions={actions}
    >
      {stack}
    </PageFrame>
  );
}
