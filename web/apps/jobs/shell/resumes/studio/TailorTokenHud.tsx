import { useMemo } from 'react';
import { BookOpenIcon, SparklesIcon, ZapIcon } from 'lucide-react';
import type { ResumeMapping, TokenSavingsStats } from '../data/resumesApi';
import { auditResumeWithEncyclopedia } from '../encyclopedia/encyclopediaEngine';
import { useEncyclopediaCatalog } from '../encyclopedia/encyclopediaLoader';
import type { TargetKeyword } from './targetJob';
import type { ResumeTokenSavingsLedger } from './tokenSavingsStore';

export type TailorDepthMode = 'rules' | 'lean' | 'full';

function fmtTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

/**
 * Compact Token-Saver HUD & Depth Picker + Encyclopedia Transferable Matches
 * rendered inside the Tailor panel: makes same-résumé token savings (RAG,
 * JD distillation, prompt prefix cache, >=85% similarity reuse) transparent.
 */
export function TailorTokenHud({
  depth,
  onDepthChange,
  ledger,
  lastSavings,
  lastCached,
}: {
  depth: TailorDepthMode;
  onDepthChange: (next: TailorDepthMode) => void;
  ledger: ResumeTokenSavingsLedger;
  lastSavings?: TokenSavingsStats | undefined;
  lastCached?: boolean | undefined;
}) {
  const zeroTokenHits = ledger.exactHits + ledger.similarHits;
  return (
    <div className="rstudio-token-hud" aria-label="Token-saving tailoring controls">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-semibold text-ink">
          <ZapIcon className="h-3 w-3 text-good" aria-hidden />
          Token-Saver Mode
        </span>
        {ledger.totalSaved > 0 || zeroTokenHits > 0 ? (
          <span className="tabular-nums font-semibold text-good">
            {fmtTokens(ledger.totalSaved)} tok saved
            {zeroTokenHits > 0 ? ` · ${zeroTokenHits} free` : ''}
          </span>
        ) : (
          <span className="text-[11px] text-ink3">Prefix cache + ≥85% reuse on</span>
        )}
      </div>

      <div className="rstudio-depth-track" role="group" aria-label="Tailoring depth">
        {(
          [
            ['rules', 'Instant 0-tok', 'Deterministic reorder + Encyclopedia — 0 AI tokens'],
            [
              'lean',
              'Lean Delta',
              'Summary, Skills & top 2 roles + distilled JD + resume prefix cache',
            ],
            ['full', 'Full RAG', 'Top-K vector RAG + distilled JD + resume prefix cache'],
          ] as const
        ).map(([id, label, tip]) => (
          <button
            tabIndex={0}
            key={id}
            type="button"
            aria-pressed={depth === id}
            onClick={() => onDepthChange(id)}
            title={tip}
          >
            {label}
          </button>
        ))}
      </div>

      {lastSavings ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink3">
          {lastSavings.cacheHitKind === 'similar' ? (
            <span className="font-medium text-accent">
              Auto-reused {lastSavings.similarityPercent ?? 85}% similar tailoring · 0 AI tokens
            </span>
          ) : lastCached ? (
            <span className="font-medium text-accent">Exact canonical cache hit · 0 AI tokens</span>
          ) : (
            <>
              <span>Saved {lastSavings.savedPercent}%</span>
              {lastSavings.jdSavedTokens ? (
                <span>· −{lastSavings.jdSavedTokens} JD fluff</span>
              ) : null}
              {lastSavings.promptCachedTokens ? (
                <span className="text-good">· {lastSavings.promptCachedTokens} prefix-cached</span>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Surfaces Encyclopedia-backed transferable adjacent skills for missing JD
 * keywords (e.g. JD asks for RabbitMQ while the résumé shows Kafka).
 */
export function TailorTransferableSkills({
  mapping,
  missingKeywords,
  onInspectSkill,
}: {
  mapping: ResumeMapping;
  missingKeywords: readonly TargetKeyword[];
  onInspectSkill?: ((skillId: string) => void) | undefined;
}) {
  const { catalog } = useEncyclopediaCatalog(missingKeywords.length > 0);
  const matches = useMemo(
    () =>
      missingKeywords.length > 0
        ? auditResumeWithEncyclopedia(mapping, catalog, missingKeywords).transferableMatches
        : [],
    [catalog, mapping, missingKeywords],
  );

  if (matches.length === 0) return null;

  return (
    <div className="mt-2 space-y-1 border-t border-edge pt-2">
      <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink3">
        <BookOpenIcon className="h-3 w-3 text-accent" aria-hidden />
        Transferable via Encyclopedia ({matches.length})
      </p>
      <div className="flex flex-wrap gap-1">
        {matches.slice(0, 6).map((m) => (
          <button
            tabIndex={0}
            key={m.missingEntry.id}
            type="button"
            onClick={() => onInspectSkill?.(m.missingEntry.id)}
            className="inline-flex items-center gap-1 rounded border border-[color-mix(in_oklab,var(--accent)_30%,var(--border))] bg-[color-mix(in_oklab,var(--accent)_6%,var(--surface))] px-1.5 py-0.5 text-[11px] text-ink hover:text-accent"
            title={`${m.missingLabel} ↔ ${m.viaEntry.name}: ${m.bridgeTip}`}
          >
            <SparklesIcon className="h-2.5 w-2.5 text-accent" aria-hidden />
            <span>{m.missingLabel}</span>
            <span className="text-ink3">via {m.viaEntry.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
