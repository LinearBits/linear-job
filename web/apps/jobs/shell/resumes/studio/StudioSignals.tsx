import { Check, ChevronDown, Layers } from 'lucide-react';
import { useDeferredValue, useMemo } from 'react';
import { StrengthRing } from '../ResumeStrength';
import { scoreResume } from '../resumeScore';
import type { ResumeMapping, ResumeVariant } from '../data/resumesApi';
import { ResumePopover } from '../workspace/ResumePopover';
import type { TailorDraft } from './useStudioTailor';

/** The same score as the library, updated as the document changes. */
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
      type="button"
      className="hidden items-center gap-1 rounded-lg px-1.5 text-xs text-ink2 hover:bg-panel2 hover:text-ink lg:inline-flex"
      onClick={onOpen}
      title="Review your score and suggested edits"
      aria-label={`Strength ${score} out of 100. Open suggestions`}
    >
      <StrengthRing score={score} size={28} stroke={2.5} tone="accent" />
      Strength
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
          {...props}
          className="rstudio-version"
          data-draft={draft ? '' : undefined}
          aria-label={`Version: ${current}`}
          title="Switch between your résumé and its tailored variants"
        >
          <Layers className="h-3.5 w-3.5" aria-hidden />
          <span className="rstudio-version__label">{current}</span>
          <ChevronDown className="h-3 w-3 opacity-70" aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <ul className="rstudio-version__list">
          <li>
            <button
              type="button"
              aria-pressed={!draft}
              onClick={() => {
                onBase();
                close();
              }}
            >
              <span className="min-w-0 flex-1 truncate">Base résumé</span>
              {!draft ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
            </button>
          </li>
          {variants.map((variant) => {
            const name = variant.label || variant.targetRole || variant.focus;
            const open = draft?.variantId === variant.id;
            return (
              <li key={variant.id}>
                <button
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
                  {open ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </ResumePopover>
  );
}
