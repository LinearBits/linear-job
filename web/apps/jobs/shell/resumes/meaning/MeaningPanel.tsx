import { useDeferredValue, useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BrainIcon,
  CheckIcon,
  ClipboardCopyIcon,
  CompassIcon,
  GraduationCapIcon,
  LayersIcon,
  Loader2Icon,
  PlusIcon,
  ShieldAlertIcon,
  SparklesIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { resumeTimeline } from '../coach/resumeCoach';
import {
  type ResumeAiRoute,
  type ResumeMapping,
  type ResumeMeaningInference,
} from '../data/resumesApi';
import { setBulletText } from '../studio/resumeFixers';
import { useDeepMeaningRead } from './useDeepMeaningRead';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import {
  analyzeFullResumeMeaning,
  normalizeMeaningFieldPath,
  type MeaningAudience,
  type MeaningSignalTier,
} from './semanticMeaning';
import {
  AUDIENCES,
  BulletMeaningCard,
  MeaningTimelineCard,
  TIER_FILTERS,
} from './MeaningPanelParts';

/**
 * The "Meaning of Meanings" workbench: deterministic multi-layer semantic
 * inference (Literal → Inferred Capability → Reader Subtext → Unspoken Risk),
 * implicit skill surfacing, seniority calibration, narrative coherence, and
 * optional Deep AI Inference.
 */
export function MeaningPanel({
  resumeId,
  mapping,
  readOnly,
  isGuest,
  targetRole = '',
  aiRoute = null,
  onChangeMapping,
  onAddSkill,
  onJump,
  onOpenPrepare,
  onAiNotConfigured,
  onToast,
  beforeRun,
  blockedReason,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  readOnly: boolean;
  isGuest: boolean;
  targetRole?: string | undefined;
  aiRoute?: ResumeAiRoute | null | undefined;
  onChangeMapping: (next: ResumeMapping) => void;
  onAddSkill?: ((name: string) => void) | undefined;
  onJump: (path: string) => void;
  onOpenPrepare?: (() => void) | undefined;
  onAiNotConfigured: () => void;
  onToast: (message: string) => void;
  /** Saves pending edits before the AI read, which works from the saved résumé. */
  beforeRun?: (() => Promise<boolean>) | undefined;
  /** Why the AI read cannot run now (a tailored draft is open); empty when it can. */
  blockedReason?: string | undefined;
}) {
  const [audience, setAudience] = useState<MeaningAudience>('hiring_manager');
  const [tierFilter, setTierFilter] = useState<'all' | MeaningSignalTier>('all');
  const {
    inference: aiInference,
    busy: aiBusy,
    error: aiError,
    run: runDeepInfer,
  } = useDeepMeaningRead({
    resumeId,
    mapping,
    audience,
    targetRole,
    isGuest,
    aiRoute,
    beforeRun,
    blockedReason,
    onAiNotConfigured,
    onToast,
  });
  const [copiedPitch, setCopiedPitch] = useState(false);

  const deferred = useDeferredValue(mapping);
  const report = useMemo(() => analyzeFullResumeMeaning(deferred, audience), [audience, deferred]);
  const timeline = useMemo(() => resumeTimeline(deferred), [deferred]);

  const aiByPath = useMemo(() => {
    const map = new Map<string, ResumeMeaningInference['bulletMeanings'][number]>();
    for (const entry of aiInference?.bulletMeanings ?? []) {
      map.set(normalizeMeaningFieldPath(entry.path), entry);
    }
    return map;
  }, [aiInference]);

  const filteredBullets = useMemo(() => {
    if (tierFilter === 'all') return report.bulletMeanings;
    return report.bulletMeanings.filter((b) => b.signalTier === tierFilter);
  }, [report.bulletMeanings, tierFilter]);

  const implicitSkills = useMemo(() => {
    if (!aiInference?.implicitSkills?.length) return report.implicitSkills;
    const listed = new Set(
      (mapping.skills ?? []).map((s) => s.name.trim().toLowerCase()).filter(Boolean),
    );
    const merged = [...report.implicitSkills];
    const seen = new Set(merged.map((s) => s.skill.toLowerCase()));
    for (const aiSkill of aiInference.implicitSkills) {
      const k = aiSkill.skill.trim().toLowerCase();
      if (!k || listed.has(k) || seen.has(k)) continue;
      seen.add(k);
      merged.push({
        skill: aiSkill.skill,
        category: aiSkill.category || 'Inferred',
        confidence: aiSkill.confidence,
        evidence: aiSkill.evidence,
        path: 'summary',
      });
    }
    return merged;
  }, [aiInference, mapping.skills, report.implicitSkills]);

  const copyPitch = () => {
    const failed = () => onToast('Clipboard unavailable.');
    if (!navigator.clipboard?.writeText) return failed();
    void navigator.clipboard.writeText(report.pitch60s).then(() => {
      setCopiedPitch(true);
      onToast('60-second narrative pitch copied.');
      window.setTimeout(() => setCopiedPitch(false), 1800);
    }, failed);
  };

  const executiveRead = aiInference?.executiveRead || report.executiveRead;
  const seniorityLevel = aiInference?.inferredSeniority?.level || report.seniority.level;
  const seniorityRationale =
    aiInference?.inferredSeniority?.rationale || report.seniority.rationale;
  const coherenceScore = aiInference?.narrativeCoherence?.score ?? report.coherence.score;
  const coherenceThesis = aiInference?.narrativeCoherence?.thesis || report.coherence.thesis;
  const coherenceGaps = aiInference?.narrativeCoherence?.gaps?.length
    ? aiInference.narrativeCoherence.gaps
    : report.coherence.gaps;
  const probes = aiInference?.interviewProbes?.length
    ? aiInference.interviewProbes
    : report.interviewProbes;

  return (
    <div className="resume-studio-panel">
      <StudioCard
        title="Reader perspective"
        aside={
          <button
            tabIndex={aiBusy ? -1 : 0}
            type="button"
            onClick={() => void runDeepInfer()}
            disabled={aiBusy}
            className="jobs-btn-hue rstudio-mini"
            title="Ask AI for a deeper read of every bullet: what it implies and what a reader may ask"
          >
            {aiBusy ? (
              <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <BrainIcon className="h-3 w-3" aria-hidden />
            )}
            {aiBusy ? 'Reading…' : aiInference ? 'Read again with AI' : 'Deeper read with AI'}
          </button>
        }
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Meaning audience">
          {AUDIENCES.map((aud) => (
            <button
              tabIndex={0}
              key={aud.id}
              type="button"
              aria-pressed={audience === aud.id}
              onClick={() => setAudience(aud.id)}
              className="resume-focus-chip"
            >
              {aud.label}
            </button>
          ))}
        </div>
        {aiError ? (
          <p role="alert" className="text-[length:var(--fs-xs)] text-bad">
            {aiError}
          </p>
        ) : null}
        <p className="rstudio-meaning-exec">{executiveRead}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-[length:var(--fs-2xs)] text-ink3">
            60s intro synthesized from your highest-authority claims
          </span>
          <button
            tabIndex={0}
            type="button"
            onClick={copyPitch}
            className="jobs-btn-soft rstudio-mini"
          >
            {copiedPitch ? (
              <CheckIcon className="h-3 w-3 text-good" aria-hidden />
            ) : (
              <ClipboardCopyIcon className="h-3 w-3" aria-hidden />
            )}
            {copiedPitch ? 'Copied pitch' : 'Copy 60s pitch'}
          </button>
        </div>
      </StudioCard>

      <StudioCard
        title="Seniority & leverage signal"
        collapsible
        defaultOpen={false}
        summary={seniorityLevel}
        aside={<span className="resume-studio-card__count">{seniorityLevel}</span>}
      >
        <p className="resume-panel__hint">{seniorityRationale}</p>
        <div className="grid gap-1.5 pt-1">
          {[
            { label: 'Architecture & scope', pct: report.seniority.architecturePct },
            { label: 'End-to-end ownership', pct: report.seniority.ownershipPct },
            { label: 'Quantified proof ratio', pct: report.seniority.impactRatio },
            { label: 'Hands-on execution', pct: report.seniority.executionPct },
          ].map((bar) => (
            <div key={bar.label} className="rstudio-meaning-meter">
              <div className="flex items-center justify-between text-[length:var(--fs-2xs)]">
                <span className="text-ink2">{bar.label}</span>
                <span className="font-mono text-ink3">{bar.pct}%</span>
              </div>
              <div className="rstudio-meaning-meter__track" aria-hidden>
                <div className="rstudio-meaning-meter__fill" style={{ width: `${bar.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </StudioCard>

      {timeline.entries.length > 0 ? (
        <MeaningTimelineCard timeline={timeline} mapping={mapping} onJump={onJump} />
      ) : null}

      <StudioCard
        title="Implicit skills inferred"
        collapsible
        summary={implicitSkills.length}
        aside={<span className="resume-studio-card__count">{implicitSkills.length}</span>}
      >
        {implicitSkills.length === 0 ? (
          <p className="resume-panel__hint">
            Your listed skills already cover the capabilities implied by your experience bullets.
          </p>
        ) : (
          <>
            <p className="resume-panel__hint">
              Capabilities strongly signaled in your bullets that aren’t explicitly in your Skills
              section yet:
            </p>
            <ul className="grid gap-1.5">
              {implicitSkills.map((item) => (
                <li key={item.skill} className="rstudio-meaning-skill">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[length:var(--fs-xs)] font-semibold text-ink">
                        {item.skill}
                      </span>
                      <span className="resume-chip">{item.category}</span>
                    </div>
                    <p
                      className="mt-0.5 truncate text-[length:var(--fs-2xs)] text-ink3"
                      title={item.evidence}
                    >
                      {item.evidence}
                    </p>
                  </div>
                  {!readOnly && onAddSkill ? (
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => {
                        onAddSkill(item.skill);
                        onToast(`Surfaced “${item.skill}” into Skills.`);
                      }}
                      className="jobs-btn-soft rstudio-mini shrink-0"
                    >
                      <PlusIcon className="h-3 w-3" aria-hidden />
                      Surface
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </StudioCard>

      <StudioCard
        title="Narrative coherence"
        collapsible
        defaultOpen={false}
        summary={`${coherenceScore}/100`}
        aside={<span className="resume-studio-card__count">{coherenceScore}/100</span>}
      >
        <div className="flex items-start gap-2">
          <CompassIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink2" aria-hidden />
          <p className="text-[length:var(--fs-xs)] text-ink">{coherenceThesis}</p>
        </div>
        {report.coherence.overlapWarning ? (
          <p className="mt-1 flex items-start gap-1.5 text-[length:var(--fs-xs)] text-warn">
            <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {report.coherence.overlapWarning}
          </p>
        ) : null}
        {coherenceGaps.length > 0 ? (
          <ul className="mt-1.5 grid gap-1 text-[length:var(--fs-xs)] text-ink2">
            {coherenceGaps.map((gap) => (
              <li key={gap} className="flex items-start gap-1.5">
                <ShieldAlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
                <span>{gap}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="resume-panel__hint">
            Headline, summary, and latest role reinforce one story.
          </p>
        )}
      </StudioCard>

      <StudioCard title="Domain heat across bullets" collapsible defaultOpen={false}>
        <div className="grid gap-1.5">
          {report.categoryHeat.map((cat) => (
            <div key={cat.label} className="flex items-center gap-2 text-[length:var(--fs-2xs)]">
              <span className="w-32 shrink-0 truncate text-ink2">{cat.label}</span>
              <div className="rstudio-meaning-meter__track flex-1" aria-hidden>
                <div className="rstudio-meaning-meter__fill" style={{ width: `${cat.pct}%` }} />
              </div>
              <span className="w-6 text-right font-mono text-ink3">{cat.count}</span>
            </div>
          ))}
        </div>
      </StudioCard>

      <StudioCard
        title="Bullet meaning stack (4 layers)"
        collapsible
        summary={filteredBullets.length}
        aside={<span className="resume-studio-card__count">{filteredBullets.length}</span>}
      >
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label="Filter bullets by semantic tier"
        >
          {TIER_FILTERS.map((f) => (
            <button
              tabIndex={0}
              key={f.id}
              type="button"
              aria-pressed={tierFilter === f.id}
              onClick={() => setTierFilter(f.id)}
              className={cn('resume-focus-chip', tierFilter === f.id && 'font-semibold')}
            >
              {f.label}
            </button>
          ))}
        </div>
        {filteredBullets.length === 0 ? (
          <p className="resume-panel__hint">No bullets match this filter.</p>
        ) : (
          <ul className="grid gap-2">
            {filteredBullets.map((item) => (
              <BulletMeaningCard
                key={item.path}
                item={item}
                aiItem={aiByPath.get(item.path)}
                readOnly={readOnly}
                onJump={onJump}
                onApplyUpgrade={(target, nextText) => {
                  onChangeMapping(
                    setBulletText(
                      mapping,
                      `${target.section}.${target.entryIndex}.bullets.${target.bulletIndex}`,
                      nextText,
                    ),
                  );
                  onToast('Applied sharper bullet framing.');
                }}
              />
            ))}
          </ul>
        )}
      </StudioCard>

      <StudioCard
        title="Questions this résumé triggers"
        collapsible
        defaultOpen={false}
        summary={probes.length}
        aside={
          onOpenPrepare ? (
            <button
              tabIndex={0}
              type="button"
              onClick={onOpenPrepare}
              className="jobs-btn-soft rstudio-mini"
            >
              <GraduationCapIcon className="h-3 w-3" aria-hidden />
              Practice
            </button>
          ) : (
            <LayersIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
          )
        }
      >
        {probes.length === 0 ? (
          <p className="resume-panel__hint">
            Add experience bullets to generate likely interviewer probes.
          </p>
        ) : (
          <ul className="grid gap-2">
            {probes.map((probe) => (
              <li key={probe.question} className="rstudio-meaning-probe">
                <p className="text-[length:var(--fs-xs)] font-semibold text-ink">
                  <SparklesIcon className="mr-1 inline h-3 w-3 text-ink2" aria-hidden />
                  {probe.question}
                </p>
                <p className="mt-0.5 text-[length:var(--fs-2xs)] text-ink3">{probe.whyAsked}</p>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onJump(normalizeMeaningFieldPath(probe.targetPath))}
                  className="mt-1 inline-flex items-center gap-1 text-[length:var(--fs-2xs)] font-medium text-ink2 hover:text-ink"
                >
                  Inspect source bullet <ArrowRightIcon className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </StudioCard>
    </div>
  );
}
