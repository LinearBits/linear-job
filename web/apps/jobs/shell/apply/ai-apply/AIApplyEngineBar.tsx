import { useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AtSign,
  CheckCircle2,
  Copy,
  Cpu,
  Puzzle,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import {
  AutomaticModeIcon,
  HybridModeIcon,
  ManualModeIcon,
} from '@jobs/design/components/AIApplyModeIcons';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import {
  AllowAiApplyButtonOwnBridge,
  aiApplyNeedsScope,
} from '@jobs/shell/hub/shared/AllowAiApplyButton';
import { APPLY_BTN_SOFT, APPLY_ICON_BTN } from '../applyUi';
import type { AIApplyOverview, AIApplySettingsPatch } from './aiApplyApi';
import { AUTO_THRESHOLD_DEFAULT } from './aiApplyApi';
import { copyToClipboard, timeAgo } from './aiApplyHelpers';

type BridgeState = ReturnType<typeof useCompanionBridge>['state'];

type AIApplyModeId = AIApplyOverview['settings']['mode'];

/** The mode's name everywhere it is shown: the engine pill, the radios, the cards. */
export function modeLabel(mode: AIApplyModeId): string {
  return mode === 'auto' ? 'Auto mode' : mode === 'hybrid' ? 'Hybrid mode' : 'Review mode';
}

interface AIApplyModeOption {
  mode: AIApplyModeId;
  title: string;
  /** A few words for the compact radio. */
  subtitle: string;
  /** The sentence on the large card. */
  description: string;
  icon: typeof HybridModeIcon;
}

/** Hands-off to full control, in that order. */
function modeOptions(threshold: number): readonly AIApplyModeOption[] {
  return [
    {
      mode: 'auto',
      title: 'Auto',
      subtitle: 'Pick for me',
      description:
        'Fully hands-off. AI Apply finds matching jobs and applies to each new match for you.',
      icon: AutomaticModeIcon,
    },
    {
      mode: 'hybrid',
      title: 'Hybrid',
      subtitle: `Auto ${threshold}%+ · review the rest`,
      description: `Speed with control. Matches at ${threshold}%+ fit are sent for you; you decide on the rest.`,
      icon: HybridModeIcon,
    },
    {
      mode: 'manual',
      title: 'Review',
      subtitle: 'I pick the jobs',
      description:
        'Full control. Nothing is sent until you approve it; AI Apply handles the application once you do.',
      icon: ManualModeIcon,
    },
  ];
}

/**
 * Radio-group keys: one tab stop (the checked mode), arrows move to the next mode
 * and pick it. A busy save keeps focus where it is; the pick waits.
 */
function modeRadioKeys(
  event: KeyboardEvent<HTMLElement>,
  modes: readonly AIApplyModeId[],
  current: AIApplyModeId,
  disabled: boolean,
  onPick: (mode: AIApplyModeId) => void,
): void {
  const step =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0;
  if (!step) return;
  event.preventDefault();
  if (disabled) return;
  const index = modes.indexOf(current);
  const next = modes[(index + step + modes.length) % modes.length];
  if (!next) return;
  onPick(next);
  event.currentTarget.querySelector<HTMLElement>(`[role="radio"][data-mode="${next}"]`)?.focus();
}

/**
 * How jobs are picked, as three large cards (Auto · Hybrid · Review), each
 * saying what the mode does. Setup leads with them; the engine pill keeps the
 * compact radios below.
 */
export function AIApplyModeCards({
  settings,
  disabled,
  onSettings,
}: {
  settings: AIApplyOverview['settings'];
  disabled: boolean;
  onSettings: (patch: AIApplySettingsPatch) => void;
}) {
  const threshold = settings.autoThreshold ?? AUTO_THRESHOLD_DEFAULT;
  const options = modeOptions(threshold);
  const pick = (mode: AIApplyModeId) => {
    if (!disabled && mode !== settings.mode) onSettings({ mode });
  };
  return (
    <div
      role="radiogroup"
      aria-label="How jobs are picked"
      aria-busy={disabled || undefined}
      className="jobs-mode-cards"
      onKeyDown={(event) =>
        modeRadioKeys(
          event,
          options.map((o) => o.mode),
          settings.mode,
          disabled,
          pick,
        )
      }
    >
      {options.map(({ mode, title, description, icon: ModeIcon }) => {
        const checked = settings.mode === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            data-mode={mode}
            aria-checked={checked}
            aria-disabled={disabled || undefined}
            tabIndex={checked ? 0 : -1}
            onClick={() => pick(mode)}
            className="jobs-mode-card"
          >
            <ModeIcon className="jobs-mode-card__icon" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-[length:var(--fs-sm)] font-semibold text-ink">
                {modeLabel(mode)}
              </span>
              <span className="mt-0.5 block text-[length:var(--fs-xs)] leading-snug text-ink2">
                {description}
              </span>
              <span className="sr-only">{title}</span>
            </span>
            <span aria-hidden className="jobs-mode-card__check">
              {checked ? <CheckCircle2 className="size-5" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * How jobs are picked, as three compact radios for the engine popover, in the
 * same order and words as the Setup cards.
 */
export function AIApplyModeRadios({
  settings,
  disabled,
  onSettings,
}: {
  settings: AIApplyOverview['settings'];
  disabled: boolean;
  onSettings: (patch: AIApplySettingsPatch) => void;
}) {
  const threshold = settings.autoThreshold ?? AUTO_THRESHOLD_DEFAULT;
  const modes = modeOptions(threshold).map(
    (option) =>
      [option.mode, option.title, option.subtitle, option.description, option.icon] as const,
  );
  const pick = (mode: AIApplyModeId) => {
    if (!disabled && mode !== settings.mode) onSettings({ mode });
  };
  return (
    <div
      role="radiogroup"
      aria-label="How jobs are picked"
      aria-busy={disabled || undefined}
      className="grid gap-0.5"
      onKeyDown={(event) =>
        modeRadioKeys(
          event,
          modes.map(([mode]) => mode),
          settings.mode,
          disabled,
          pick,
        )
      }
    >
      {modes.map(([mode, title, subtitle, hint, ModeIcon]) => {
        const checked = settings.mode === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            data-mode={mode}
            aria-checked={checked}
            aria-disabled={disabled || undefined}
            tabIndex={checked ? 0 : -1}
            title={hint}
            onClick={() => pick(mode)}
            className={cn(
              'flex min-h-8 items-center gap-2 rounded-md px-2 text-left text-[length:var(--fs-xs)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] aria-disabled:opacity-60',
              checked
                ? 'bg-[var(--jobs-muted-fill)] text-ink'
                : 'text-ink2 hover:bg-[var(--jobs-muted-fill)]',
            )}
          >
            <ModeIcon
              className={cn('size-3.5 shrink-0', checked ? 'text-ink' : 'text-ink3')}
              aria-hidden
            />
            <span className="font-medium">{title}</span>
            <span className="min-w-0 truncate text-[12px] text-ink3">· {subtitle}</span>
            {checked ? (
              <CheckCircle2 className="ml-auto size-3.5 shrink-0 text-ink2" aria-hidden />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The Chrome companion's state in a few words, with the one action that fixes it. */
function CompanionRow({
  overview,
  bridgeState,
  busy,
  onToggleBrowserRunner,
}: {
  overview: AIApplyOverview;
  bridgeState: BridgeState;
  busy: boolean;
  onToggleBrowserRunner: (enabled: boolean) => void;
}) {
  const { runner } = overview;
  const [allowNote, setAllowNote] = useState<string | null>(null);
  const ready = bridgeState.installed && bridgeState.connected;
  const needsScope = ready && aiApplyNeedsScope(bridgeState);
  const ok = (ready && !needsScope) || runner.connected;
  const text = needsScope
    ? 'Companion connected in this Chrome. AI Apply needs your OK once before it can run here.'
    : ready
      ? `Companion active in this Chrome${bridgeState.version ? ` (v${bridgeState.version})` : ''} · runner ${
          bridgeState.aiApplyEnabled
            ? bridgeState.activeRunTitle
              ? `working on ${bridgeState.activeRunTitle}`
              : 'on'
            : 'off'
        }`
      : bridgeState.aiApplyError
        ? bridgeState.aiApplyError
        : runner.connected
          ? `Companion extension linked${runner.lastSeenAt ? ` · seen ${timeAgo(runner.lastSeenAt)}` : ''}. Turn on its AI Apply runner and keep Chrome open.`
          : bridgeState.installed
            ? 'Companion is not responding in this Chrome. Reload the extension, then refresh.'
            : 'Browser applications run in the Linear Jobs Companion extension.';
  return (
    <div className="flex items-start gap-2 py-1">
      <Puzzle
        className={cn('mt-0.5 size-3.5 shrink-0', ok ? 'text-ink3' : 'text-warn')}
        aria-hidden
      />
      <span className="min-w-0 flex-1 text-[12px] leading-4 text-ink2">
        {text}
        {allowNote ? (
          <span role="status" className="mt-0.5 block text-ink3">
            {allowNote}
          </span>
        ) : null}
      </span>
      {needsScope ? (
        <AllowAiApplyButtonOwnBridge
          onResult={(note) => setAllowNote(note)}
          className={APPLY_BTN_SOFT}
        />
      ) : ready ? (
        <button
          type="button"
          onClick={() => onToggleBrowserRunner(!bridgeState.aiApplyEnabled)}
          disabled={busy}
          className={APPLY_BTN_SOFT}
        >
          {bridgeState.aiApplyEnabled ? 'Pause Chrome' : 'Enable in Chrome'}
        </button>
      ) : !runner.connected ? (
        <Link to={APPLY_CARDS.extension.to} className={APPLY_BTN_SOFT}>
          {bridgeState.installed ? 'Check Companion' : 'Connect'}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The AI Apply engine as one pill in the command row: its mode on the pill,
 * and in the popover how jobs are picked, the Chrome companion, the private
 * apply address, run capacity and a refresh. Everything else is in Setup.
 */
export function AIApplyEngineMenu({
  overview,
  queueCapacity,
  lastSyncAt,
  bridgeState,
  busy,
  onRefresh,
  onSettings,
  onToggleBrowserRunner,
  onOpenSettings,
}: {
  overview: AIApplyOverview;
  queueCapacity: number | 'Unlimited' | 'Unavailable';
  lastSyncAt: number | null;
  bridgeState: BridgeState;
  busy: boolean;
  onRefresh: () => void;
  onSettings: (patch: AIApplySettingsPatch) => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onOpenSettings: () => void;
}) {
  const [copiedEmail, setCopiedEmail] = useState(false);
  const { settings, identity, counts } = overview;
  const engineLabel = settings.enabled
    ? `Engine on · ${modeLabel(settings.mode)}`
    : `Engine paused · ${modeLabel(settings.mode)}`;

  return (
    <FilterDropdown
      label={engineLabel}
      // The pill always names the mode (as "Hybrid mode ▾"); lit means the engine is on.
      value={modeLabel(settings.mode)}
      active={settings.enabled}
      icon={Cpu}
      align="end"
      width={320}
      // Folds to its icon on phones; the name keeps the state for screen readers.
      className="jobs-cmd-phone-icon"
      ariaLabel={`AI Apply engine: ${engineLabel}`}
    >
      {(close) => (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 p-2.5 text-[length:var(--fs-xs)]">
          <AIApplyModeRadios settings={settings} disabled={busy} onSettings={onSettings} />

          <div className="grid gap-0.5 border-t border-[var(--jobs-hairline)] pt-1.5">
            <CompanionRow
              overview={overview}
              bridgeState={bridgeState}
              busy={busy}
              onToggleBrowserRunner={onToggleBrowserRunner}
            />
            {identity.email ? (
              <button
                type="button"
                onClick={() => {
                  void copyToClipboard(identity.email).then((ok) => {
                    if (!ok) return;
                    setCopiedEmail(true);
                    window.setTimeout(() => setCopiedEmail(false), 1500);
                  });
                }}
                className="-mx-1 flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-ink2 transition-colors duration-150 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                title="Copy private apply email"
              >
                <AtSign className="size-3.5 shrink-0 text-ink3" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--fs-2xs)]">
                  {identity.email}
                </span>
                {copiedEmail ? (
                  <CheckCircle2 className="size-3.5 text-good" aria-hidden />
                ) : (
                  <Copy className="size-3.5 text-ink3" aria-hidden />
                )}
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--jobs-hairline)] pt-2 text-[12px] tabular-nums text-ink3">
            <span className="inline-flex items-center gap-1">
              <span>Applying</span>
              <strong className="font-semibold text-ink">{counts.running ?? 0}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <span>Can queue</span>
              <strong className="font-semibold text-ink">{queueCapacity}</strong>
            </span>
            <span className="ml-auto flex items-center gap-1">
              {lastSyncAt ? `Updated ${timeAgo(new Date(lastSyncAt).toISOString())}` : null}
              <button
                type="button"
                className={APPLY_ICON_BTN}
                aria-label="Refresh AI Apply"
                onClick={onRefresh}
              >
                <RefreshCw className="size-3.5" aria-hidden />
              </button>
            </span>
          </div>
          <button
            type="button"
            className="-mx-1 flex items-center gap-2 rounded-md px-1 py-1 text-left text-[12px] font-medium text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
            onClick={() => {
              close();
              onOpenSettings();
            }}
          >
            <SlidersHorizontal className="size-3.5 text-ink3" aria-hidden />
            Automation settings
          </button>
        </div>
      )}
    </FilterDropdown>
  );
}
