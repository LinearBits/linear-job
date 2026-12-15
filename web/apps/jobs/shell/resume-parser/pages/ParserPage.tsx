import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScanText } from 'lucide-react';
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
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { applicantIntakeHref, stashApplicantHandoff } from '@/lib/resume/applicantHandoff';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { IntakePanel, type IntakeStage } from '../components/IntakePanel';
import { JobsResumeBridgeSheet } from '../components/JobsResumeBridgeSheet';
import { ModelSelector } from '../components/ModelSelector';
import { ParserActions } from '../components/ParserActions';
import { ParserLanding } from '../components/ParserLanding';
import { AnalysisFailedBanner, AnalyzingBanner } from '../components/ResultBanners';
import { RESUME_VIEWS, type ResumeView } from '../components/ResultToolbar';
import { ResultWorkspace } from '../components/ResultWorkspace';
import { ResumeEditor } from '../components/ResumeEditor';
import { SourceSummary } from '../components/SourceSummary';
import { PARSER_CATALOG, parseResume } from '../engine';
import { ExtractionError, extractResumeFile } from '../extract';
import { applicantHandoff } from '../lib/applicant';
import { errorMessage } from '../lib/errorMessage';
import {
  buildAcceptAttribute,
  extractionErrorCopy,
  formatExtensionList,
  formatFileSize,
  MAX_UPLOAD_BYTES,
  SUPPORTED_FORMATS,
  validateIntakeFile,
} from '../lib/fileIntake';
import { readPreferredModel, rememberPreferredModel, selectParserId } from '../lib/parserSelection';
import {
  portableResumeJson,
  reviewNotices,
  SAMPLE_RESUME,
  validateResumeText,
} from '../lib/resumeUtils';
import {
  applyAnalysis,
  hasUnkeptCorrections,
  markCorrectionsKept,
  resetParserSession,
  saveCorrections,
  undoCorrections,
  updateParserSession,
  useParserSession,
} from '../lib/session';
import type { ExtractResponse, ParsedResume } from '../lib/types';
import { useCopyFeedback } from '../lib/useCopyFeedback';
import { useProfileDisplay } from '../lib/useProfileDisplay';
import '../resumeParser.css';

type WorkState = 'idle' | 'extracting' | 'analyzing' | 'error';

const ACCEPT = buildAcceptAttribute(SUPPORTED_FORMATS);
const FORMATS_LINE = `${formatExtensionList(SUPPORTED_FORMATS)} · up to ${formatFileSize(MAX_UPLOAD_BYTES)}`;

const nextFrame = () => new Promise<void>((resolve) => window.setTimeout(resolve, 0));

/**
 * `/jobs/resume-parser`: upload or paste a résumé, analyze it with one of the
 * in-browser models, review readiness, correct every detail (with undo), copy
 * the portable JSON, pick a CV template, download, and, signed in with the
 * ERP on, hand it to Recruitment's intake to file as an applicant. The result
 * view lives in the URL (`?view=json`), and `e` opens the editor.
 */
export default function ParserPage() {
  const session = useParserSession();
  const { result, originalResult, resumeText, sourceFile, sourceLabel, corrections } = session;
  const [selectedParserId, setSelectedParserId] = useState(() =>
    selectParserId(PARSER_CATALOG, '', readPreferredModel()),
  );
  const [workState, setWorkState] = useState<WorkState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [view, setView] = useQueryParam<ResumeView>('view', 'profile', {
    allowed: RESUME_VIEWS,
  });
  const [editorOpen, setEditorOpen] = useState(false);
  const [jobsLibraryOpen, setJobsLibraryOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [startedOver, setStartedOver] = useState(false);
  const [copyState, copyText, resetCopy] = useCopyFeedback();
  const display = useProfileDisplay();
  const runRef = useRef(0);
  const extractAbort = useRef<AbortController | null>(null);
  const profileHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusProfile = useRef(false);
  const erpOn = useFeatureFlag('erp');
  const signedIn = useSignedIn();
  const canAddApplicant = erpOn && signedIn;

  const selectedParser = PARSER_CATALOG.find((parser) => parser.id === selectedParserId);
  const hasCorrections = corrections !== null;

  useEffect(() => {
    const pending = extractAbort;
    return () => pending.current?.abort();
  }, []);

  useEffect(() => {
    if (!result || !focusProfile.current || view !== 'profile') return;
    focusProfile.current = false;
    rescueFocus(profileHeadingRef);
  }, [result, view]);

  const analyze = useCallback(
    async (text: string, parserId: string) => {
      const run = (runRef.current += 1);
      setWorkState('analyzing');
      setError(null);
      setStartedOver(false);
      await nextFrame();
      if (run !== runRef.current) return;
      try {
        const analysis = parseResume(text, parserId);
        focusProfile.current = true;
        applyAnalysis(analysis);
        setEditorOpen(false);
        setView('profile');
        setWorkState('idle');
        announce(`Résumé analyzed with ${analysis.parser.name}.`);
      } catch (failure) {
        setError(errorMessage(failure, 'Something went wrong. Please try again.'));
        setWorkState('error');
      }
    },
    [setView],
  );

  const loadText = useCallback(
    (text: string, file: ExtractResponse | null, label: string) => {
      const invalid = validateResumeText(text);
      if (invalid) {
        setError(invalid);
        setWorkState('error');
        return;
      }
      updateParserSession({
        resumeText: text,
        sourceFile: file,
        sourceLabel: label,
        result: null,
        originalResult: null,
        corrections: null,
        keptCorrections: null,
      });
      void analyze(text, selectedParserId);
    },
    [analyze, selectedParserId],
  );

  const handleFile = useCallback(
    async (file: File) => {
      setPendingFile(file);
      const validation = validateIntakeFile(file, SUPPORTED_FORMATS, MAX_UPLOAD_BYTES);
      if (validation.error || !validation.format) {
        const copy =
          validation.error ??
          extractionErrorCopy({ code: 'UNSUPPORTED_FORMAT', message: 'Unsupported file.' });
        setError(`${copy.title}. ${copy.message}`);
        setWorkState('error');
        return;
      }
      extractAbort.current?.abort();
      const controller = new AbortController();
      extractAbort.current = controller;
      runRef.current += 1;
      setError(null);
      setWorkState('extracting');
      try {
        const extracted = await extractResumeFile(file, validation.format, controller.signal);
        if (controller.signal.aborted) return;
        setPendingFile(null);
        loadText(extracted.text, extracted, extracted.file.name);
      } catch (failure) {
        if (controller.signal.aborted) return;
        const copy = extractionErrorCopy({
          code: failure instanceof ExtractionError ? failure.code : '',
          message: failure instanceof Error ? failure.message : '',
          formatId: validation.format.id,
        });
        setError(`${copy.title}. ${copy.message}`);
        setWorkState('error');
      } finally {
        if (extractAbort.current === controller) extractAbort.current = null;
      }
    },
    [loadText],
  );

  const selectModel = (id: string) => {
    if (id === selectedParserId) return;
    rememberPreferredModel(id);
    setSelectedParserId(id);
    if (resumeText && workState !== 'extracting') void analyze(resumeText, id);
  };

  const retry = () => void analyze(resumeText, selectedParserId);

  const reset = () => {
    runRef.current += 1;
    extractAbort.current?.abort();
    resetParserSession();
    setWorkState('idle');
    setError(null);
    setPendingFile(null);
    setView('profile');
    setEditorOpen(false);
    setStartedOver(true);
    resetCopy();
  };

  const structuredJson = useMemo(() => (result ? portableResumeJson(result) : ''), [result]);

  const notices = useMemo(() => (result ? reviewNotices(result.diagnostics) : []), [result]);

  const saveEdits = (resume: ParsedResume) => {
    saveCorrections(resume);
    setEditorOpen(false);
    setView('profile');
  };

  const undoEdits = () => {
    undoCorrections();
    announce('Corrections undone. Showing the model’s original result.');
  };

  const copyData = async () => {
    const copied = await copyText(structuredJson);
    announce(copied ? 'Résumé data copied.' : 'Could not copy the résumé data.');
  };

  const busy = workState === 'extracting' || workState === 'analyzing';

  usePageKeys(
    { e: { run: () => setEditorOpen(true), label: 'Edit details' } },
    result !== null && !busy,
  );
  const fileName = sourceLabel || sourceFile?.file.name || pendingFile?.name || 'Résumé';
  const modelName = selectedParser?.name ?? 'the selected model';

  const addApplicant = () => {
    if (!result) return;
    if (!stashApplicantHandoff(applicantHandoff(result.resume, fileName))) {
      announce('This browser tab could not hand the résumé to Recruitment.');
      return;
    }
    window.location.assign(applicantIntakeHref());
  };

  return (
    <PageFrame
      icon={ScanText}
      title="Résumé parser"
      description="Turn a résumé into structured details, check its readiness, correct anything, and export a polished CV. Everything runs in this browser tab."
      actions={
        <ParserActions
          result={result}
          busy={busy}
          canAddApplicant={canAddApplicant}
          onNewResume={() => (hasUnkeptCorrections(session) ? setConfirmReset(true) : reset())}
          onOpenJobsLibrary={() => setJobsLibraryOpen(true)}
          onAddApplicant={addApplicant}
        />
      }
    >
      <PageStack className="erp-resume-parser">
        {result ? (
          <>
            <PageToolbar
              label="Résumé source"
              print="params"
              start={
                <SourceSummary
                  fileName={fileName}
                  parserName={result.parser.name}
                  sourceFile={sourceFile}
                  edited={hasCorrections}
                />
              }
              end={
                <ModelSelector
                  parsers={PARSER_CATALOG}
                  selectedId={selectedParserId}
                  disabled={workState === 'extracting'}
                  onSelect={selectModel}
                />
              }
            />
            {workState === 'analyzing' && <AnalyzingBanner modelName={modelName} />}
            {workState === 'error' && error && (
              <AnalysisFailedBanner error={error} onRetry={retry} />
            )}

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
          <ParserLanding
            modelPicker={
              <ModelSelector
                parsers={PARSER_CATALOG}
                selectedId={selectedParserId}
                disabled={busy}
                onSelect={selectModel}
              />
            }
          >
            <IntakePanel
              takeFocus={startedOver}
              stage={busy ? (workState as IntakeStage) : 'idle'}
              fileName={fileName}
              modelName={modelName}
              accept={ACCEPT}
              formatsLine={FORMATS_LINE}
              error={workState === 'error' ? error : null}
              canRetry={Boolean(resumeText && !pendingFile)}
              onFile={(file) => void handleFile(file)}
              onFileCountError={() => {
                setError('Choose one résumé at a time.');
                setWorkState('error');
              }}
              onText={(text) => {
                setPendingFile(null);
                loadText(text, null, 'Pasted résumé');
              }}
              onSample={() => {
                setPendingFile(null);
                loadText(SAMPLE_RESUME, null, 'Sample résumé');
              }}
              onRetry={retry}
              onDismissError={() => {
                setError(null);
                setWorkState('idle');
              }}
            />
          </ParserLanding>
        )}
        <JobsResumeBridgeSheet
          open={jobsLibraryOpen}
          currentResume={result?.resume ?? null}
          currentResumeText={resumeText}
          currentLabel={fileName}
          onLoadIntoParser={({ parsed, plainText, label }) => {
            setPendingFile(null);
            updateParserSession({
              resumeText: plainText,
              sourceFile: null,
              sourceLabel: label,
              result: null,
              originalResult: null,
              corrections: parsed,
              keptCorrections: parsed,
            });
            void analyze(plainText, selectedParserId);
          }}
          onSaved={markCorrectionsKept}
          onClose={() => setJobsLibraryOpen(false)}
        />
      </PageStack>
    </PageFrame>
  );
}
