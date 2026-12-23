import { useState } from 'react';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CalendarRangeIcon,
  LayersIcon,
  Wand2Icon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { formatMonths, type CoachTimeline } from '../coach/resumeCoach';
import type { ResumeMapping, ResumeMeaningInference } from '../data/resumesApi';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import type { BulletMeaning, MeaningAudience, MeaningSignalTier } from './semanticMeaning';

export const AUDIENCES: readonly { id: MeaningAudience; label: string }[] = [
  { id: 'recruiter', label: 'Recruiter (6s)' },
  { id: 'hiring_manager', label: 'Hiring Manager' },
  { id: 'staff_peer', label: 'Staff Peer' },
];

export const TIER_FILTERS: readonly { id: 'all' | MeaningSignalTier; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'risk', label: 'Subtext risks' },
  { id: 'authority', label: 'Authority' },
  { id: 'scope', label: 'Scope' },
  { id: 'implicit', label: 'Implicit' },
];

const TIER_LABEL: Record<MeaningSignalTier, string> = {
  authority: 'Authority proof',
  scope: 'Scope signal',
  implicit: 'Implicit context',
  risk: 'Subtext risk',
};

export function BulletMeaningCard({
  item,
  aiItem,
  readOnly,
  onJump,
  onApplyUpgrade,
}: {
  item: BulletMeaning;
  aiItem?: ResumeMeaningInference['bulletMeanings'][number] | undefined;
  readOnly: boolean;
  onJump: (path: string) => void;
  onApplyUpgrade: (item: BulletMeaning, nextText: string) => void;
}) {
  const [expanded, setExpanded] = useState(item.signalTier === 'risk');
  const literal = aiItem?.literalSummary || item.literalSummary;
  const capability = aiItem?.inferredCapability || item.inferredCapability;
  const subtext = aiItem?.recruiterSubtext || item.recruiterSubtext;
  const risk = aiItem?.unspokenRisk || item.unspokenRisk;
  const upgrade = aiItem?.suggestedUpgrade || item.suggestedUpgrade;

  return (
    <li className="rstudio-meaning-item" data-tier={item.signalTier}>
      <button
        tabIndex={0}
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="rstudio-meaning-item__head"
      >
        <div className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rstudio-meaning-badge" data-tier={item.signalTier}>
              {TIER_LABEL[item.signalTier]}
            </span>
            <span className="truncate text-[length:var(--fs-2xs)] font-medium text-ink3">
              {item.roleLabel}
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-[length:var(--fs-xs)] font-medium text-ink">
            {item.text}
          </p>
        </div>
      </button>

      {expanded ? (
        <div className="rstudio-meaning-stack">
          <div className="rstudio-meaning-layer">
            <span className="rstudio-meaning-layer__k">1. Literal surface</span>
            <p className="rstudio-meaning-layer__v">{literal}</p>
          </div>
          <div className="rstudio-meaning-layer">
            <span className="rstudio-meaning-layer__k">2. Inferred capability</span>
            <p className="rstudio-meaning-layer__v">{capability}</p>
          </div>
          <div className="rstudio-meaning-layer">
            <span className="rstudio-meaning-layer__k">3. Reader subtext</span>
            <p className="rstudio-meaning-layer__v">{subtext}</p>
          </div>
          <div
            className="rstudio-meaning-layer"
            data-risk={item.signalTier === 'risk' || undefined}
          >
            <span className="rstudio-meaning-layer__k">4. Unspoken question / risk</span>
            <p className="rstudio-meaning-layer__v">{risk}</p>
          </div>

          {item.implicitSkills.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-[length:var(--fs-2xs)] text-ink3">Implies:</span>
              {item.implicitSkills.map((skill) => (
                <span key={skill} className="resume-chip">
                  {skill}
                </span>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              tabIndex={0}
              type="button"
              onClick={() => onJump(item.path)}
              className="jobs-btn-soft rstudio-mini"
            >
              Locate
              <ArrowRightIcon className="h-3 w-3" aria-hidden />
            </button>
            {!readOnly && upgrade ? (
              <button
                tabIndex={0}
                type="button"
                onClick={() => onApplyUpgrade(item, upgrade)}
                className="jobs-btn-hue rstudio-mini"
                title={upgrade}
              >
                <Wand2Icon className="h-3 w-3" aria-hidden />
                Sharpen bullet
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function MeaningTimelineCard({
  timeline,
  mapping,
  onJump,
}: {
  timeline: CoachTimeline;
  mapping: ResumeMapping;
  onJump: (path: string) => void;
}) {
  return (
    <StudioCard
      title="Career timeline & tenure health"
      collapsible
      defaultOpen={false}
      summary={`${formatMonths(timeline.coveredMonths)} total`}
      aside={
        <span className="resume-studio-card__count">
          {formatMonths(timeline.coveredMonths)} total
        </span>
      }
    >
      <div className="grid gap-2" data-testid="career-timeline-analyzer">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-2xs)] text-ink3">
          <span className="inline-flex items-center gap-1 text-ink2">
            <CalendarRangeIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
            {timeline.entries.length} {timeline.entries.length === 1 ? 'role' : 'roles'} · avg
            tenure{' '}
            <strong className="text-ink">
              {formatMonths(
                Math.max(
                  1,
                  Math.round(
                    timeline.entries.reduce((sum, e) => sum + (e.end - e.start + 1), 0) /
                      timeline.entries.length,
                  ),
                ),
              )}
            </strong>
          </span>
          <span>
            {timeline.gaps.length === 0
              ? 'Continuous timeline'
              : `${timeline.gaps.length} gap${timeline.gaps.length === 1 ? '' : 's'} detected`}
          </span>
        </div>

        <ul className="grid gap-1.5">
          {[...timeline.entries]
            .sort((a, b) => b.end - a.end || b.start - a.start)
            .map((entry) => {
              const duration = Math.max(1, entry.end - entry.start + 1);
              const maxSpan = Math.max(
                12,
                ...timeline.entries.map((e) => Math.max(1, e.end - e.start + 1)),
              );
              const widthPct = Math.min(100, Math.max(12, Math.round((duration / maxSpan) * 100)));
              const shortStint = !entry.current && duration < 10;
              return (
                <li
                  key={`${entry.index}-${entry.start}`}
                  className="rounded-lg border border-edge bg-surface/50 px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[length:var(--fs-xs)]">
                    <button
                      tabIndex={0}
                      type="button"
                      onClick={() => onJump(`experience.${entry.index}.role`)}
                      className="min-w-0 flex-1 truncate text-left font-semibold text-ink hover:underline"
                    >
                      {entry.label}
                      {entry.company ? (
                        <span className="font-normal text-ink3"> · {entry.company}</span>
                      ) : null}
                    </button>
                    <span className="shrink-0 font-mono text-[length:var(--fs-2xs)] text-ink2">
                      {formatMonths(duration)}
                      {entry.current ? ' · Present' : ''}
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-panel2"
                    aria-hidden
                  >
                    <div
                      className={cn(
                        'h-full rounded-full',
                        shortStint ? 'bg-warn' : entry.current ? 'bg-good' : 'bg-accent',
                      )}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </li>
              );
            })}
        </ul>

        {timeline.gaps.length > 0 ? (
          <ul className="grid gap-1 pt-0.5 text-[length:var(--fs-2xs)] text-warn">
            {timeline.gaps.map((gap) => {
              const earlier =
                mapping.experience?.[gap.afterIndex]?.company ||
                mapping.experience?.[gap.afterIndex]?.role ||
                `Role ${gap.afterIndex + 1}`;
              const later =
                mapping.experience?.[gap.beforeIndex]?.company ||
                mapping.experience?.[gap.beforeIndex]?.role ||
                `Role ${gap.beforeIndex + 1}`;
              return (
                <li
                  key={`${gap.afterIndex}-${gap.beforeIndex}`}
                  className="flex items-start gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1.5 text-ink"
                >
                  <AlertTriangleIcon
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn"
                    aria-hidden
                  />
                  <span>
                    <strong>{formatMonths(gap.months)} gap</strong> between {earlier} and {later} —
                    recruiters often ask for a 1-line transition note (sabbatical, consulting,
                    caregiving, or full-time study).
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {timeline.overlaps.length > 0 ? (
          <ul className="grid gap-1 text-[length:var(--fs-2xs)] text-ink2">
            {timeline.overlaps.map((ov) => {
              const firstRole =
                mapping.experience?.[ov.a]?.company ||
                mapping.experience?.[ov.a]?.role ||
                `Role ${ov.a + 1}`;
              const secondRole =
                mapping.experience?.[ov.b]?.company ||
                mapping.experience?.[ov.b]?.role ||
                `Role ${ov.b + 1}`;
              return (
                <li
                  key={`${ov.a}-${ov.b}`}
                  className="flex items-start gap-1.5 rounded-md border border-edge bg-panel px-2 py-1.5"
                >
                  <LayersIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                  <span>
                    <strong>{formatMonths(ov.months)} overlap</strong> between {firstRole} and{' '}
                    {secondRole} — clarify if one was part-time, advisory, or internal promotion.
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </StudioCard>
  );
}
