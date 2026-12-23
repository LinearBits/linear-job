import { CheckIcon, ChevronDownIcon, LayersIcon, TargetIcon } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { StrengthRing } from '../ResumeStrength';
import { scoreResume } from '../resumeScore';
import type { ResumeMapping, ResumeVariant } from '../data/resumesApi';
import { ResumePopover } from '../workspace/ResumePopover';
import type { TailorDraft } from './useStudioTailor';

/** Ultra-compact top-bar score micro-badge (24px pill), updated as the document changes. */
export function StudioStrength({
  mapping,
  onOpen,
}: {
  mapping: ResumeMapping;
  onOpen: () => void;
}) {
  const deferred = useDeferredValue(mapping);
  const score = useMemo(() => scoreResume(deferred).overallScore, [deferred]);
  return (
    <button
      tabIndex={0}
      type="button"
      className="rstudio-score-pill hidden lg:inline-flex"
      onClick={onOpen}
      title={`Strength ${score}/100 — open Improve`}
      aria-label={`Strength ${score} out of 100. Open suggestions`}
    >
      <StrengthRing score={score} size={16} stroke={2.4} tone="accent" showValue={false} />
      <span className="tabular-nums">{score}</span>
    </button>
  );
}

/** Compact top-bar target job + keyword-match chip when a target is active. */
export function TargetJobPill({
  label,
  matchScore,
  active,
  onOpen,
}: {
  label: string;
  matchScore: number | null;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      tabIndex={0}
      type="button"
      className="rstudio-target-pill hidden md:inline-flex"
      aria-pressed={active}
      onClick={onOpen}
      title={`Target: ${label}${matchScore !== null ? ` (${matchScore}% keyword match)` : ''} — open Tailor`}
    >
      <TargetIcon className="h-3 w-3 shrink-0" aria-hidden />
      <span className="rstudio-target-pill__label">{label}</span>
      {matchScore !== null ? (
        <span
          className="rstudio-target-pill__pct tabular-nums"
          data-tone={matchScore >= 70 ? 'good' : matchScore >= 45 ? 'warn' : 'bad'}
        >
          {matchScore}%
        </span>
      ) : null}
    </button>
  );
}

/** Base résumé or one of its saved variants, previewed on the page. */
export function VariantSwitcher({
  variants,
  draft,
  onOpen,
  onBase,
}: {
  variants: readonly ResumeVariant[];
  draft: TailorDraft | null;
  onOpen: (variant: ResumeVariant) => void;
  onBase: () => void;
}) {
  if (variants.length === 0 && !draft) return null;
  const current = draft ? draft.label : 'Base';
  return (
    <ResumePopover
      label="Switch version"
      width={280}
      align="left"
      trigger={(props) => (
        <button
          tabIndex={0}
          {...props}
          className="rstudio-version"
          data-draft={draft ? '' : undefined}
          aria-label={`Version: ${current}`}
          title="Switch between your résumé and its tailored variants"
        >
          <LayersIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="rstudio-version__label">{current}</span>
          <ChevronDownIcon className="h-3 w-3 opacity-70" aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <ul className="rstudio-version__list">
          <li>
            <button
              tabIndex={0}
              type="button"
              aria-pressed={!draft}
              onClick={() => {
                onBase();
                close();
              }}
            >
              <span className="min-w-0 flex-1 truncate">Base résumé</span>
              {!draft ? <CheckIcon className="h-3.5 w-3.5" aria-hidden /> : null}
            </button>
          </li>
          {variants.map((variant) => {
            const name = variant.label || variant.targetRole || variant.focus;
            const open = draft?.variantId === variant.id;
            return (
              <li key={variant.id}>
                <button
                  tabIndex={0}
                  type="button"
                  aria-pressed={open}
                  onClick={() => {
                    onOpen(variant);
                    close();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span className="rstudio-variants__mode">
                    {variant.mode === 'ai' ? 'AI' : 'Rules'}
                  </span>
                  {open ? <CheckIcon className="h-3.5 w-3.5" aria-hidden /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </ResumePopover>
  );
}
