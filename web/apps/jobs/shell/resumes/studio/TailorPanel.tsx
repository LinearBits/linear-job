import { useEffect, useId, useRef, useState } from 'react';
import {
  Briefcase,
  Check,
  ChevronRight,
  CircleDashed,
  CloudUpload,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { countLabel } from '@/lib/utils/plural';
import { fetchJob, listApplications } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import {
  scoreResumeAgainstJob,
  type AtsScoreResult,
  type ResumeAiRoute,
  type ResumeMapping,
} from '../data/resumesApi';
import { FOCUS_PRESETS } from '../customize/reorder';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import { ResumePopover } from '../workspace/ResumePopover';
import { MAX_JOB_DESCRIPTION, tailoringChecklist } from './targetJob';
import type { TargetJobState } from './useTargetJob';
import type { StudioTailorState } from './useStudioTailor';
import { TailorTokenHud, TailorTransferableSkills, type TailorDepthMode } from './TailorTokenHud';
import { TailorBatchQueue } from './TailorBatchQueue';

const FIELD =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const LABEL = 'mb-1 block text-[length:var(--fs-xs)] font-medium text-ink3';
/** Missing keywords shown before "+N more": the rest are a tap away. */
const MISSING_SHOWN = 12;

function MatchRing({ score, size = 64 }: { score: number; size?: number }) {
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const tone = score >= 70 ? 'var(--good)' : score >= 45 ? 'var(--warn)' : 'var(--bad)';
  return (
    <span className="rstudio-ring" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 64 64" className="-rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--border)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(score / 100) * circumference} ${circumference}`}
        />
      </svg>
      <span className="rstudio-ring__value">{score}</span>
    </span>
  );
}

/** Picks the target from a job you already track in the pipeline. */
function TrackerPicker({ onPick }: { onPick: (app: Application) => Promise<void> }) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void listApplications({ limit: 60 })
      .then((page) => {
        if (alive) setApps(page.applications);
      })
      .catch(() => alive && setApps([]));
    return () => {
      alive = false;
    };
  }, []);

  const q = query.trim().toLowerCase();
  const shown = (apps ?? []).filter(
    (app) => !q || `${app.jobTitle} ${app.jobCompany}`.toLowerCase().includes(q),
  );

  return (
    <div className="rstudio-picker">
      <label className="rstudio-picker__search">
        <Search className="h-3.5 w-3.5" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tracked jobs"
          aria-label="Search tracked jobs"
          autoFocus
        />
      </label>
      {apps === null ? (
        <p className="rstudio-picker__empty" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading your pipeline…
        </p>
      ) : shown.length === 0 ? (
        <p className="rstudio-picker__empty">
          {apps.length === 0 ? 'No tracked jobs yet — save one from Job Search.' : 'No match.'}
        </p>
      ) : (
        <ul className="rstudio-picker__list">
          {shown.slice(0, 30).map((app) => (
            <li key={app.id}>
              <button
                type="button"
                disabled={picking !== null}
                onClick={() => {
                  setPicking(app.id);
                  void onPick(app).finally(() => setPicking(null));
                }}
              >
                <Briefcase className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{app.jobTitle || 'Untitled role'}</strong>
                  <span className="block truncate">{app.jobCompany}</span>
                </span>
                {picking === app.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The Tailor dock: one target job drives everything — the match gauge, the
 * keyword lens on the page, the checklist — and tailoring (instant rules or
 * AI over the vector store) previews as a draft on the page itself.
 */
export function TailorPanel({
  resumeId,
  mapping,
  readOnly,
  isGuest,
  target,
  tailor,
  aiRoute,
  onAddSkills,
  onConnectAi,
  onInspectSkill,
  beforeAi,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  readOnly: boolean;
  isGuest: boolean;
  target: TargetJobState;
  tailor: StudioTailorState;
  aiRoute: ResumeAiRoute | null;
  onAddSkills: (names: string[]) => void;
  onConnectAi: () => void;
  onInspectSkill?: ((skillId: string) => void) | undefined;
  beforeAi?: (() => Promise<boolean>) | undefined;
}) {
  const roleId = useId();
  const companyId = useId();
  const jdId = useId();
  const [editing, setEditing] = useState(() => !target.isSet);
  const [depth, setDepth] = useState<TailorDepthMode>('lean');
  const [showAllMissing, setShowAllMissing] = useState(false);
  const [deep, setDeep] = useState<AtsScoreResult | null>(null);
  const [deepBusy, setDeepBusy] = useState(false);
  const [deepError, setDeepError] = useState('');
  const { coverage, keywords } = target;
  const steps = tailoringChecklist(mapping, target.target, coverage, tailor.variants);
  const done = steps.filter((step) => step.done).length;
  const aiReady = Boolean(aiRoute?.available);
  const hostedDrafts = aiRoute?.hostedDrafts ? (tailor.hostedDrafts ?? aiRoute.hostedDrafts) : null;
  const description = target.target.description.trim();
  const jdWords = description ? description.split(/\s+/).length : 0;
  const missingShown = showAllMissing ? coverage.missing : coverage.missing.slice(0, MISSING_SHOWN);

  // A new target drops the old score, and a score still on its way for the old one.
  const deepRun = useRef(0);
  useEffect(() => {
    deepRun.current += 1;
    setDeep(null);
    setDeepError('');
    setDeepBusy(false);
  }, [target.target.description, target.target.role]);

  const pickApplication = async (app: Application) => {
    const res = await fetchJob(app.jobId);
    // A posting that cannot load keeps whatever description was pasted.
    target.update({
      role: app.jobTitle,
      company: app.jobCompany,
      jobId: app.jobId,
      ...(res.ok ? { description: res.job.description } : {}),
    });
    setEditing(false);
  };

  const runDeep = async () => {
    if (!description) return;
    const run = ++deepRun.current;
    setDeepBusy(true);
    setDeepError('');
    const res = await scoreResumeAgainstJob({
      mapping,
      jobDescription: target.target.description,
      jobTitle: target.target.role,
      semantic: aiReady,
    });
    if (run !== deepRun.current) return;
    setDeepBusy(false);
    if (res.ok) setDeep(res.result);
    else setDeepError(res.error);
  };

  const pipelinePicker = !isGuest ? (
    <ResumePopover
      label="Pick a tracked job"
      width={320}
      align="right"
      trigger={(props) => (
        <button {...props} className="jobs-btn-soft rstudio-mini">
          <Briefcase className="h-3 w-3" aria-hidden />
          From pipeline
        </button>
      )}
    >
      {(close) => (
        <TrackerPicker
          onPick={async (app) => {
            await pickApplication(app);
            close(false);
          }}
        />
      )}
    </ResumePopover>
  ) : null;

  return (
    <div className="resume-studio-panel">
      <StudioCard title="Target job" aside={pipelinePicker}>
        {editing || !target.isSet ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor={roleId} className={LABEL}>
                  Role
                </label>
                <input
                  id={roleId}
                  value={target.target.role}
                  onChange={(e) => target.update({ role: e.target.value })}
                  placeholder="e.g. Senior Backend Engineer"
                  className={FIELD}
                />
              </div>
              <div>
                <label htmlFor={companyId} className={LABEL}>
                  Company
                </label>
                <input
                  id={companyId}
                  value={target.target.company}
                  onChange={(e) => target.update({ company: e.target.value })}
                  placeholder="e.g. Stripe"
                  className={FIELD}
                />
              </div>
            </div>
            <div>
              <label htmlFor={jdId} className={LABEL}>
                Job description
              </label>
              <textarea
                id={jdId}
                value={target.target.description}
                onChange={(e) => target.update({ description: e.target.value })}
                placeholder="Paste the posting — requirements and responsibilities are what matter."
                rows={description ? 6 : 4}
                maxLength={MAX_JOB_DESCRIPTION}
                className="rstudio-jd"
              />
            </div>
            {!description ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick focus track">
                {FOCUS_PRESETS.map((preset) => (
                  <button
                    key={preset.focus}
                    type="button"
                    aria-pressed={target.target.focus === preset.focus}
                    onClick={() =>
                      target.update({
                        focus: preset.focus,
                        role: target.target.role || preset.role,
                      })
                    }
                    className="resume-focus-chip"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            ) : null}
            {target.isSet ? (
              <div className="flex items-center justify-between gap-2">
                <button type="button" className="rstudio-link" onClick={target.clear}>
                  Clear target
                </button>
                <button
                  type="button"
                  className="jobs-btn-soft rstudio-mini"
                  onClick={() => setEditing(false)}
                >
                  <Check className="h-3 w-3" aria-hidden />
                  Done
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="rstudio-target">
            <Briefcase className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1">
              <strong className="block truncate">
                {target.target.role || 'Untitled role'}
                {target.target.company ? ` · ${target.target.company}` : ''}
              </strong>
              <span className="block truncate">
                {jdWords
                  ? `Job description · ${countLabel(jdWords, 'word')}`
                  : 'No job description yet'}
              </span>
            </span>
            <button
              type="button"
              className="jobs-btn-soft rstudio-mini"
              onClick={() => setEditing(true)}
            >
              <Pencil className="h-3 w-3" aria-hidden />
              Edit
            </button>
            <button
              type="button"
              className="rstudio-variants__icon"
              onClick={() => {
                target.clear();
                setEditing(true);
              }}
              aria-label="Clear target"
              title="Clear target"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </div>
        )}
      </StudioCard>

      {keywords.length > 0 ? (
        <StudioCard title="Match">
          <div className="rstudio-match">
            <MatchRing score={coverage.score} size={52} />
            <div className="min-w-0 flex-1">
              <p className="rstudio-match__headline">
                {coverage.score >= 70
                  ? 'Strong keyword match'
                  : coverage.score >= 45
                    ? 'Getting there'
                    : 'Needs tailoring'}
              </p>
              <p className="rstudio-match__sub" title="Requirements count double toward the match.">
                {coverage.covered.length} of {keywords.length} keywords on the page
              </p>
            </div>
            <button
              type="button"
              className="jobs-btn-soft rstudio-mini shrink-0"
              onClick={() => void runDeep()}
              disabled={deepBusy || !description}
              title={
                aiReady
                  ? 'Server match with AI semantic evidence for each requirement'
                  : 'Server keyword match (add an AI key for semantic evidence)'
              }
            >
              {deepBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <Zap className="h-3 w-3" aria-hidden />
              )}
              Deep match
            </button>
          </div>
          {coverage.missing.length > 0 ? (
            <div>
              <p className={LABEL}>Missing · tap to add to Skills</p>
              <div className="rstudio-chips">
                {missingShown.map((keyword) => (
                  <button
                    key={keyword.key}
                    type="button"
                    className="rstudio-chip"
                    data-tone="missing"
                    data-weight={keyword.weight}
                    disabled={readOnly}
                    onClick={() => onAddSkills([keyword.label])}
                    title={keyword.weight === 2 ? 'Named as a requirement' : 'Mentioned once'}
                  >
                    <Plus className="h-3 w-3" aria-hidden />
                    {keyword.label}
                  </button>
                ))}
                {coverage.missing.length > MISSING_SHOWN ? (
                  <button
                    type="button"
                    className="rstudio-link"
                    onClick={() => setShowAllMissing((value) => !value)}
                  >
                    {showAllMissing ? 'Fewer' : `+${coverage.missing.length - MISSING_SHOWN} more`}
                  </button>
                ) : null}
              </div>
              {!readOnly && coverage.missing.length > 1 ? (
                <button
                  type="button"
                  className="rstudio-link"
                  title="Add only the ones you really have."
                  onClick={() => onAddSkills(coverage.missing.map((k) => k.label))}
                >
                  Add all {coverage.missing.length}
                </button>
              ) : null}
              <TailorTransferableSkills
                mapping={mapping}
                missingKeywords={coverage.missing}
                onInspectSkill={onInspectSkill}
              />
            </div>
          ) : null}
          {coverage.covered.length > 0 ? (
            <details className="rstudio-covered">
              <summary>
                <ChevronRight className="h-3 w-3" aria-hidden />
                On your page · {coverage.covered.length}
              </summary>
              <div className="rstudio-chips">
                {coverage.covered.map((keyword) => (
                  <span key={keyword.key} className="rstudio-chip" data-tone="covered">
                    <Check className="h-3 w-3" aria-hidden />
                    {keyword.label}
                  </span>
                ))}
              </div>
            </details>
          ) : null}
          {deepError ? <p className="rstudio-error">{deepError}</p> : null}
          {deep ? (
            <div className="rstudio-deep">
              <p>
                <strong>{Math.round(deep.score)}/100</strong> · {deep.verdict}
              </p>
              {deep.summary ? <p>{deep.summary}</p> : null}
              {deep.recommendations.slice(0, 3).map((tip) => (
                <p key={tip} className="rstudio-deep__tip">
                  {tip}
                </p>
              ))}
            </div>
          ) : null}
        </StudioCard>
      ) : null}

      {!readOnly ? (
        <StudioCard title="Tailor this résumé">
          <TailorTokenHud
            depth={depth}
            onDepthChange={setDepth}
            ledger={tailor.tokenLedger}
            lastSavings={tailor.draft?.tokenSavings}
            lastCached={tailor.draft?.cached}
          />
          <div className="rstudio-actions mt-2" role="group" aria-label="Tailor this résumé">
            <button
              type="button"
              className="rstudio-action-row"
              data-active={depth === 'rules' ? '' : undefined}
              onClick={tailor.runRules}
              disabled={!target.isSet && !target.target.focus}
              title="Lead with matching skills and bullets. No AI, no cost."
            >
              <Zap className="h-3.5 w-3.5" aria-hidden />
              <strong>Instant reorder</strong>
              <span>{depth === 'rules' ? 'Selected · 0 tokens' : 'No AI, no cost'}</span>
            </button>
            <button
              type="button"
              className="rstudio-action-row"
              onClick={() => {
                if (!aiReady) return onConnectAi();
                const aiDepth = depth === 'full' ? 'full' : 'lean';
                if (depth === 'rules') setDepth('lean');
                void tailor.runAi(false, false, aiDepth);
              }}
              disabled={
                !tailor.canSaveVariants || (aiReady && (!target.isSet || tailor.busy === 'ai'))
              }
              title={
                !tailor.canSaveVariants
                  ? 'Sign in to tailor with AI'
                  : aiReady
                    ? 'Distilled JD + resume prefix cache + ≥85% auto-reuse.'
                    : 'AI tailoring runs on your own provider key.'
              }
            >
              {tailor.busy === 'ai' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : aiReady ? (
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <KeyRound className="h-3.5 w-3.5" aria-hidden />
              )}
              <strong>
                {aiReady
                  ? depth === 'full'
                    ? 'Tailor with AI (Full)'
                    : 'Tailor with AI (Lean)'
                  : 'Add your AI key'}
              </strong>
              <span>
                {aiReady
                  ? depth === 'full'
                    ? 'Full RAG rewrite'
                    : 'Low-token delta'
                  : 'For AI tailoring'}
              </span>
            </button>
            {hostedDrafts && !isGuest ? (
              <button
                type="button"
                className="rstudio-action-row"
                onClick={() => void tailor.runAi(false, true, 'full')}
                disabled={!description || !tailor.canSaveVariants || tailor.busy === 'ai'}
                title="Sends matching résumé sections and the job description to LinearBits’ AI provider for a draft you review."
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                <strong>Generate hosted draft</strong>
                <span>
                  {hostedDrafts.remaining} of {hostedDrafts.limit} left
                </span>
              </button>
            ) : null}
          </div>
          {!hostedDrafts && !isGuest && !aiReady ? (
            <p data-testid="tailor-hosted-pro-preview" className="resume-panel__hint">
              Your own AI key is free to use. Pro adds 20 hosted drafts a month.
            </p>
          ) : null}
        </StudioCard>
      ) : null}

      {!readOnly && !isGuest && tailor.canSaveVariants ? (
        <TailorBatchQueue
          key={resumeId}
          resumeId={resumeId}
          aiReady={aiReady}
          depth={depth === 'full' ? 'full' : 'lean'}
          beforeAi={beforeAi}
          onVariantSaved={tailor.addVariant}
          onTokenSavings={tailor.recordSavings}
          onConnectAi={onConnectAi}
        />
      ) : null}

      <StudioCard
        title="Tailoring checklist"
        collapsible
        defaultOpen={false}
        summary={`${done}/${steps.length} done`}
        aside={
          <span className="resume-studio-card__count">
            {done}/{steps.length}
          </span>
        }
      >
        <ol className="rstudio-steps">
          {steps.map((step) => (
            <li key={step.id} data-done={step.done || undefined}>
              {step.done ? (
                <Check className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <CircleDashed className="h-3.5 w-3.5" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <strong>{step.label}</strong>
                <span>{step.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </StudioCard>

      {tailor.canSaveVariants ? (
        <StudioCard
          title="Variants"
          collapsible
          defaultOpen={tailor.variants.length > 0}
          summary={tailor.variants.length || 'None yet'}
          aside={<span className="resume-studio-card__count">{tailor.variants.length}</span>}
        >
          {tailor.variants.length === 0 ? (
            <p className="resume-panel__hint">Drafts you save as a variant appear here.</p>
          ) : (
            <ul className="rstudio-variants">
              {tailor.variants.map((variant) => {
                const open = tailor.draft?.variantId === variant.id;
                const name = variant.label || variant.targetRole || variant.focus;
                const busyHere = tailor.exporting?.startsWith(`${variant.id}:`) ?? false;
                return (
                  <li key={variant.id} data-open={open || undefined}>
                    <button
                      type="button"
                      className="rstudio-variants__open"
                      onClick={() => (open ? tailor.closeDraft() : tailor.openVariant(variant))}
                      aria-pressed={open}
                    >
                      <span className="truncate">{name}</span>
                      <span className="rstudio-variants__mode">
                        {variant.mode === 'ai' ? 'AI' : 'Rules'}
                      </span>
                    </button>
                    {busyHere ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-ink3" aria-hidden />
                    ) : null}
                    <MoreMenu label={`More for ${name}`} iconOnly width={220} hue="indigo">
                      {(close) => (
                        <>
                          <MenuItem
                            icon={Download}
                            label="Download PDF"
                            close={close}
                            disabled={tailor.exporting !== null}
                            onClick={() => void tailor.exportVariant(variant, 'pdf')}
                          />
                          <MenuItem
                            icon={FileText}
                            label="Download Word (DOCX)"
                            close={close}
                            disabled={tailor.exporting !== null}
                            onClick={() => void tailor.exportVariant(variant, 'docx')}
                          />
                          <MenuItem
                            icon={CloudUpload}
                            label="Save DOCX to storage"
                            close={close}
                            disabled={tailor.exporting !== null}
                            onClick={() =>
                              void tailor.exportVariant(variant, 'storage', {
                                storageFormat: 'docx',
                              })
                            }
                          />
                          <MenuItem
                            icon={CloudUpload}
                            label="Save PDF to storage"
                            close={close}
                            disabled={tailor.exporting !== null}
                            onClick={() =>
                              void tailor.exportVariant(variant, 'storage', {
                                storageFormat: 'pdf',
                              })
                            }
                          />
                          <MenuItem
                            icon={Trash2}
                            label="Delete variant"
                            close={close}
                            onClick={() => void tailor.removeVariant(variant)}
                          />
                        </>
                      )}
                    </MoreMenu>
                  </li>
                );
              })}
            </ul>
          )}
        </StudioCard>
      ) : null}
    </div>
  );
}
