import type { ReactNode } from 'react';
import {
  AlertTriangleIcon,
  CheckIcon,
  DatabaseIcon,
  KeyRoundIcon,
  Loader2Icon,
  RefreshCwIcon,
  ScissorsIcon,
  Settings2Icon,
  SparklesIcon,
  ZapIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ResumeAiRoute, ResumeVectorStatus } from '../data/resumesApi';
import { ResumePopover } from '../workspace/ResumePopover';
import type { ResumeStats } from './resumeFixers';

export type StudioDensityPreset = 'tight' | 'balanced' | 'airy';

function formatTokenCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

const PROVIDER_LABEL: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Claude',
  gemini: 'Gemini',
  xai: 'Grok',
  mistral: 'Mistral',
  groq: 'Groq',
  openrouter: 'OpenRouter',
};

function aiRouteLabel(route: ResumeAiRoute | null): string {
  if (!route) return 'Checking AI…';
  if (!route.available || route.source === 'none') return 'No AI key';
  const provider = PROVIDER_LABEL[route.provider] ?? route.provider ?? 'AI';
  return route.source === 'platform' ? `Platform ${provider} · staff` : `Your ${provider} key`;
}

function readTime(seconds: number): string {
  return seconds < 60 ? `${seconds}s read` : `${Math.round(seconds / 6) / 10} min read`;
}

function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="resume-more__item resume-more__switch">
      <span className="min-w-0 flex-1">
        {label}
        <span className="resume-more__hint">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span aria-hidden className="resume-more__track" />
    </label>
  );
}

/**
 * The studio's footer, one slim line: words and pages (Shrink to fit when the
 * page runs over), the page's lenses and zoom, the save state, and a settings
 * popover for everything you set once (explain, spelling, autosave, AI key,
 * search index).
 */
export function StudioStatusBar({
  stats,
  pages,
  pageTarget,
  onShrinkToFit,
  shrinking = false,
  vector,
  vectorSyncing,
  onReindex,
  aiRoute,
  onConnectAi,
  autosave,
  onAutosaveChange,
  spellcheck = true,
  onSpellcheckChange,
  explain = true,
  onExplainChange,
  saveState,
  readOnly,
  lenses,
  zoom,
  density,
  onDensityChange,
  savedTokensTotal = 0,
  lastCacheHit = false,
  onOpenTokenBreakdown,
}: {
  stats: ResumeStats;
  pages: number;
  pageTarget: number;
  /** Given while the page runs over its target and can be tightened. */
  onShrinkToFit?: (() => void) | undefined;
  shrinking?: boolean | undefined;
  vector: ResumeVectorStatus | null;
  vectorSyncing: boolean;
  onReindex?: (() => void) | undefined;
  aiRoute: ResumeAiRoute | null;
  onConnectAi: () => void;
  autosave: boolean;
  onAutosaveChange?: ((on: boolean) => void) | undefined;
  spellcheck?: boolean;
  onSpellcheckChange?: ((on: boolean) => void) | undefined;
  explain?: boolean;
  onExplainChange?: ((on: boolean) => void) | undefined;
  /** `failed`: the last save did not go through and the edits are still unsaved. */
  saveState: 'clean' | 'dirty' | 'saving' | 'saved' | 'failed';
  readOnly: boolean;
  /** The page's lens toggles (StageLensControls), when the editable page is on show. */
  lenses?: ReactNode;
  /** The page's zoom (StageZoomControls), when the editable page is on show. */
  zoom?: ReactNode;
  /** Current layout density preset for 1-click compact/balanced/airy fit. */
  density?: StudioDensityPreset | undefined;
  onDensityChange?: ((preset: StudioDensityPreset) => void) | undefined;
  /** Cumulative AI tokens saved on this résumé (only rendered when > 0). */
  savedTokensTotal?: number | undefined;
  /** True when the active tailored draft came from 0-token cache/similarity reuse. */
  lastCacheHit?: boolean | undefined;
  onOpenTokenBreakdown?: (() => void) | undefined;
}) {
  const over = pages > pageTarget + 0.02;
  const noKey = aiRoute !== null && (!aiRoute.available || aiRoute.source === 'none');
  return (
    <footer className="rstudio-status" aria-label="Résumé status">
      <span
        className="rstudio-status__item"
        title={`${stats.bullets} bullets · ${readTime(stats.readSeconds)}`}
      >
        <strong>{stats.words}</strong> words
      </span>
      <span
        className={cn('rstudio-status__item', over && 'is-warn')}
        title={`Measured from the page — aiming for ${pageTarget} ${pageTarget === 1 ? 'page' : 'pages'}`}
      >
        <strong>{pages.toFixed(1)}</strong>/{pageTarget} pages
      </span>
      {over && onShrinkToFit ? (
        <button
          tabIndex={shrinking ? -1 : 0}
          type="button"
          className="rstudio-status__shrink"
          onClick={onShrinkToFit}
          disabled={shrinking}
          title={`Tighten spacing, margins and type until it fits ${pageTarget} ${pageTarget === 1 ? 'page' : 'pages'}`}
        >
          {shrinking ? (
            <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
          ) : (
            <ScissorsIcon className="h-3 w-3" aria-hidden />
          )}
          <span className="rstudio-status__label">Shrink to fit</span>
        </button>
      ) : null}

      {!readOnly && density && onDensityChange ? (
        <div
          className="rstudio-density-switch hidden sm:inline-flex"
          role="group"
          aria-label="Page density"
        >
          {(
            [
              ['tight', 'Tight', 'Compact line-height, narrow margins, tight sections'],
              ['balanced', 'Std', 'Balanced line-height, standard margins and sections'],
              ['airy', 'Airy', 'Relaxed line-height, wide margins, airy sections'],
            ] as const
          ).map(([id, label, tip]) => (
            <button
              tabIndex={0}
              key={id}
              type="button"
              aria-pressed={density === id}
              onClick={() => onDensityChange(id)}
              title={tip}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {savedTokensTotal > 0 || lastCacheHit ? (
        <button
          tabIndex={0}
          type="button"
          className="rstudio-status__savings"
          data-cached={lastCacheHit ? '' : undefined}
          onClick={onOpenTokenBreakdown}
          title={
            lastCacheHit
              ? 'Zero-token cache hit — click to view token-saving breakdown in Tailor'
              : `Cumulative AI tokens saved on this résumé via RAG, JD distillation, prompt caching & reuse`
          }
        >
          <ZapIcon className="h-2.5 w-2.5" aria-hidden />
          <span className="tabular-nums">
            {lastCacheHit ? '0-tok reuse' : `${formatTokenCount(savedTokensTotal)} saved`}
          </span>
        </button>
      ) : null}

      <span className="rstudio-status__spacer" />

      {lenses}
      {zoom}

      {!readOnly ? (
        <span
          className="rstudio-status__item rstudio-status__save"
          data-save={saveState}
          role="status"
          aria-live="polite"
          title={
            saveState === 'failed' ? 'The last save failed — press Save to try again' : undefined
          }
        >
          {saveState === 'saving' ? (
            <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
          ) : saveState === 'failed' ? (
            <AlertTriangleIcon className="h-3 w-3" aria-hidden />
          ) : saveState === 'dirty' ? (
            <span className="rstudio-status__dot" aria-hidden />
          ) : (
            <CheckIcon className="h-3 w-3" aria-hidden />
          )}
          <span className="rstudio-status__save-text">
            {saveState === 'saving'
              ? 'Saving…'
              : saveState === 'failed'
                ? 'Not saved'
                : saveState === 'dirty'
                  ? autosave
                    ? 'Unsaved · autosaving'
                    : 'Unsaved changes'
                  : 'Saved'}
          </span>
        </span>
      ) : null}

      <ResumePopover
        label="Studio settings"
        width={288}
        align="right"
        trigger={(props) => (
          <button
            tabIndex={0}
            {...props}
            className="rstudio-status__btn rstudio-status__settings"
            data-attention={noKey ? '' : undefined}
            aria-label={noKey ? 'Studio settings — no AI key' : 'Studio settings'}
            title="Studio settings"
          >
            <Settings2Icon className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <div className="resume-more">
            {onExplainChange ? (
              <Switch
                label="Explain on hover"
                hint="Hover a skill or job title to see what it is"
                checked={explain}
                onChange={onExplainChange}
              />
            ) : null}
            {!readOnly && onSpellcheckChange ? (
              <Switch
                label="Spelling"
                hint="Underline misspellings on the page"
                checked={spellcheck}
                onChange={onSpellcheckChange}
              />
            ) : null}
            {!readOnly && onAutosaveChange ? (
              <Switch
                label="Autosave"
                hint="Save a moment after you stop typing"
                checked={autosave}
                onChange={onAutosaveChange}
              />
            ) : null}
            <hr className="resume-more__sep" />
            <button
              tabIndex={0}
              type="button"
              className="resume-more__item"
              data-tone={noKey ? 'warn' : undefined}
              onClick={() => {
                close(false);
                onConnectAi();
              }}
              title={
                aiRoute?.source === 'platform'
                  ? 'You are staff: AI runs on the platform key.'
                  : 'AI runs on your own provider key.'
              }
            >
              {noKey ? (
                <KeyRoundIcon className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <SparklesIcon className="h-3.5 w-3.5" aria-hidden />
              )}
              <span className="min-w-0 flex-1 truncate">
                {noKey ? 'Add an AI key' : aiRouteLabel(aiRoute)}
              </span>
            </button>
            {vector ? (
              <div className="resume-more__item" data-static="">
                <DatabaseIcon className="h-3.5 w-3.5" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {vectorSyncing
                    ? 'Updating search index…'
                    : vector.chunkCount > 0
                      ? 'Ready for job matching'
                      : 'Not indexed for matching yet'}
                </span>
                {onReindex ? (
                  <button
                    tabIndex={vectorSyncing ? -1 : 0}
                    type="button"
                    className="rstudio-status__btn"
                    onClick={onReindex}
                    disabled={vectorSyncing}
                    aria-label="Refresh this résumé's search index"
                    title="Refresh the search index"
                  >
                    <RefreshCwIcon
                      className={cn('h-3 w-3', vectorSyncing && 'animate-spin')}
                      aria-hidden
                    />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </ResumePopover>
    </footer>
  );
}
