import { useState, type KeyboardEvent } from 'react';
import {
  KeyRoundIcon,
  Loader2Icon,
  PaletteIcon,
  SendIcon,
  Settings2Icon,
  SparklesIcon,
  Wand2Icon,
} from 'lucide-react';
import {
  editResume,
  polishResume,
  redesignResume,
  type EditResumeResponse,
  type PolishResumeResponse,
  type RedesignResumeResponse,
  type ResumeAiOptions,
  type ResumeAiRoute,
  type ResumeAiScope,
} from '../data/resumesApi';
import { isOpenAIKeyError } from '../formatResumeAiError';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import {
  INSTRUCTION_CATEGORIES,
  INSTRUCTION_TEMPLATES,
  QUICK_INSTRUCTIONS,
} from './instructionTemplates';

const POLISH_FOCUS_OPTIONS = [
  { id: '', label: 'General polish' },
  { id: 'metrics', label: 'Quantify metrics & impact' },
  { id: 'leadership', label: 'Leadership & ownership' },
  { id: 'technical', label: 'Technical depth & systems' },
  { id: 'one-page', label: 'Cut to 1 page conciseness' },
];

const REDESIGN_GOALS = [
  { id: 'faang', label: 'FAANG / Big Tech engineering density' },
  { id: 'executive', label: 'Staff / Principal / Executive authority' },
  { id: 'modern', label: 'Modern product & startup velocity' },
  { id: 'academic', label: 'Research, ML & systems rigor' },
  { id: 'graduate', label: 'First job: education and projects lead' },
  { id: 'pivot', label: 'Career change: skills lead' },
  { id: 'federal', label: 'Government: plain and complete' },
];

/** A quick request joins what is already typed; it only replaces another quick request. */
function withQuickInstruction(text: string, picked: string): string {
  const written = text.trim();
  if (!written || QUICK_INSTRUCTIONS.includes(written)) return picked;
  return `${/[.!?]$/.test(written) ? written : `${written}.`} ${picked}`;
}

/** The server's limit for one instruction. */
const INSTRUCTION_MAX_LENGTH = 3_000;

export type ResumeAiDiffResult = PolishResumeResponse | EditResumeResponse | RedesignResumeResponse;

type AiMode = 'polish' | 'edit' | 'redesign';

const MODES: readonly { id: AiMode; label: string; icon: typeof SparklesIcon }[] = [
  { id: 'polish', label: 'Polish', icon: SparklesIcon },
  { id: 'edit', label: 'Ask', icon: Wand2Icon },
  { id: 'redesign', label: 'Redesign', icon: PaletteIcon },
];

const FIELD =
  'w-full rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-xs text-ink focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/**
 * The studio's AI tools in the Improve panel: polish, ask for an edit, or
 * redesign — every call aimed at the target job when one is set, and sent as
 * vector-store chunks rather than the whole résumé. Without an AI route
 * (members bring their own key) it is a single "Add your key" call to action.
 */
export function ResumeAiStudioBar({
  resumeId,
  readOnly,
  route = null,
  targetRole = '',
  jobDescription = '',
  onDiffReady,
  onAiNotConfigured,
  onError,
  beforeRun,
  blockedReason = '',
}: {
  resumeId: string;
  readOnly: boolean;
  /** Null while unknown: the menu behaves as available and the server decides. */
  route?: ResumeAiRoute | null | undefined;
  targetRole?: string | undefined;
  jobDescription?: string | undefined;
  onDiffReady: (res: ResumeAiDiffResult, actionName: string) => void;
  onAiNotConfigured: () => void;
  onError: (msg: string) => void;
  /** Runs before each request (saves pending edits: AI reads the saved copy); false cancels. */
  beforeRun?: (() => Promise<boolean>) | undefined;
  /** Why AI cannot run on what the page shows right now; the tools explain instead. */
  blockedReason?: string | undefined;
}) {
  const [mode, setMode] = useState<AiMode>('polish');
  const [focus, setFocus] = useState('');
  const [instruction, setInstruction] = useState('');
  const [redesignGoal, setRedesignGoal] = useState('faang');
  const [advanced, setAdvanced] = useState(false);
  const [scope, setScope] = useState<ResumeAiScope>('auto');
  const [section, setSection] = useState('experience');
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const noKey = route !== null && (!route.available || route.source === 'none');

  if (readOnly) return null;

  const options = (): ResumeAiOptions => ({
    ...(scope !== 'auto' ? { scope } : {}),
    ...(scope === 'section' ? { section } : {}),
    ...(targetRole.trim() ? { targetRole: targetRole.trim() } : {}),
    ...(jobDescription.trim() ? { jobDescription: jobDescription.trim() } : {}),
    ...(fresh ? { fresh: true } : {}),
  });

  const run = async (
    action: () => Promise<{ ok: true; data: ResumeAiDiffResult } | { ok: false; error: string }>,
    label: string,
  ): Promise<boolean> => {
    setBusy(true);
    try {
      if (beforeRun && !(await beforeRun())) return false;
      const res = await action();
      if (!res.ok) {
        if (isOpenAIKeyError(res.error)) onAiNotConfigured();
        else onError(res.error);
        return false;
      }
      onDiffReady(res.data, label);
      return true;
    } catch {
      onError('Unable to reach the AI provider.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handlePolish = () => {
    const opts = options();
    return run(
      () =>
        Object.keys(opts).length
          ? polishResume(resumeId, { focus, ...opts })
          : polishResume(resumeId, focus),
      'AI Polish',
    );
  };

  const handleEdit = () => {
    const text = instruction.trim();
    if (!text) return;
    const opts = options();
    void run(
      () =>
        Object.keys(opts).length ? editResume(resumeId, text, opts) : editResume(resumeId, text),
      `AI Edit: “${text.slice(0, 30)}${text.length > 30 ? '…' : ''}”`,
    ).then((done) => {
      // A failed edit keeps the instruction so the user can retry it.
      if (done) setInstruction('');
    });
  };

  const handleRedesign = () =>
    run(() => redesignResume(resumeId, { goal: redesignGoal, scope, ...options() }), 'AI Redesign');

  const onInstructionKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter that commits an IME composition must not send a half-typed instruction.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleEdit();
    }
  };

  if (noKey) {
    return (
      <div
        className="rstudio-ai rstudio-ai--inline"
        role="group"
        aria-label="AI résumé tools"
        aria-disabled={blockedReason ? true : undefined}
      >
        {blockedReason ? <p className="rstudio-ai__blocked">{blockedReason}</p> : null}
        <div className="rstudio-ai--nokey">
          <KeyRoundIcon className="size-4 shrink-0 text-ink3" aria-hidden />
          <p className="min-w-0 flex-1">
            Add your own AI key to polish, rewrite on request, or redesign — the quick fixes and
            coach below work without one.
          </p>
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onAiNotConfigured}>
            Add AI key
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="rstudio-ai rstudio-ai--inline"
      role="group"
      aria-label="AI résumé tools"
      aria-disabled={blockedReason ? true : undefined}
    >
      {blockedReason ? <p className="rstudio-ai__blocked">{blockedReason}</p> : null}
      {busy ? (
        <div className="rstudio-ai__busy" role="status">
          <Loader2Icon className="size-5 animate-spin text-ink3" aria-hidden />
          <p>Sending the matching chunks from your vector index…</p>
        </div>
      ) : (
        <fieldset disabled={Boolean(blockedReason)} className="contents">
          <>
            <JobsSegmented
              label="AI action"
              size="sm"
              fill
              value={mode}
              options={MODES}
              onChange={setMode}
            />

            {targetRole.trim() || jobDescription.trim() ? (
              <p className="rstudio-ai__target">
                Aimed at <strong>{targetRole.trim() || 'your target job'}</strong>
                {jobDescription.trim() ? ' and its posting' : ''}
              </p>
            ) : null}

            {mode === 'polish' ? (
              <div className="space-y-2.5">
                <label className="block">
                  <span className="rstudio-ai__label">Focus</span>
                  <select
                    value={focus}
                    onChange={(e) => setFocus(e.target.value)}
                    className={FIELD}
                    aria-label="Polish focus"
                  >
                    {POLISH_FOCUS_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => void handlePolish()}
                  className="rstudio-ai__go"
                >
                  <SparklesIcon className="size-3.5" aria-hidden />
                  Polish with AI
                </button>
              </div>
            ) : mode === 'edit' ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <textarea
                    rows={2}
                    maxLength={INSTRUCTION_MAX_LENGTH}
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    onKeyDown={onInstructionKeyDown}
                    placeholder="Cut it to one page and lead with the Kafka work"
                    aria-label="Instruction"
                    className={FIELD}
                    autoFocus
                  />
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={handleEdit}
                    disabled={!instruction.trim()}
                    className="rstudio-ai__send"
                    aria-label="Send instruction"
                  >
                    <SendIcon className="size-3.5" aria-hidden />
                  </button>
                </div>
                <SuggestionChips
                  label="Quick instructions"
                  options={QUICK_INSTRUCTIONS}
                  value={instruction}
                  onPick={(picked) => setInstruction((text) => withQuickInstruction(text, picked))}
                />
                <TextTemplateTools
                  surface="resume-ai-instructions"
                  templates={INSTRUCTION_TEMPLATES}
                  categories={INSTRUCTION_CATEGORIES}
                  context={targetRole.trim() ? { role: targetRole.trim() } : undefined}
                  noun="instruction"
                  value={instruction}
                  onChange={setInstruction}
                  maxLength={INSTRUCTION_MAX_LENGTH}
                  label="Instruction templates"
                />
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block">
                  <span className="rstudio-ai__label">Direction</span>
                  <select
                    value={redesignGoal}
                    onChange={(e) => setRedesignGoal(e.target.value)}
                    className={FIELD}
                    aria-label="Redesign direction"
                  >
                    {REDESIGN_GOALS.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => void handleRedesign()}
                  className="rstudio-ai__go"
                >
                  <PaletteIcon className="size-3.5" aria-hidden />
                  Redesign content & layout
                </button>
              </div>
            )}

            <button
              tabIndex={0}
              type="button"
              className="rstudio-ai__adv-toggle"
              aria-expanded={advanced}
              onClick={() => setAdvanced((v) => !v)}
            >
              <Settings2Icon className="size-3" aria-hidden />
              Advanced
            </button>
            {advanced ? (
              <div className="rstudio-ai__adv">
                <label>
                  <span className="rstudio-ai__label">Context</span>
                  <select
                    aria-label="Vector scope"
                    value={scope}
                    onChange={(e) => setScope(e.target.value as ResumeAiScope)}
                    className={FIELD}
                  >
                    <option value="auto">Matching chunks (cheapest)</option>
                    <option value="section">One section</option>
                    <option value="full">Whole résumé</option>
                  </select>
                </label>
                {scope === 'section' ? (
                  <label>
                    <span className="rstudio-ai__label">Section</span>
                    <select
                      aria-label="Target section"
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                      className={FIELD}
                    >
                      <option value="summary">Summary</option>
                      <option value="experience">Experience</option>
                      <option value="skills">Skills</option>
                      <option value="projects">Projects</option>
                    </select>
                  </label>
                ) : null}
                <label className="rstudio-ai__check">
                  <input
                    type="checkbox"
                    checked={fresh}
                    onChange={(e) => setFresh(e.target.checked)}
                  />
                  Skip the answer cache (costs a new call)
                </label>
              </div>
            ) : null}
          </>
        </fieldset>
      )}
    </div>
  );
}
