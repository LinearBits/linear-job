import { cn } from '@/lib/utils/cn';
import { APPLY_INPUT } from '../applyUi';
import {
  AUTO_THRESHOLD_DEFAULT,
  REVIEW_QUEUE_CAP_DEFAULT,
  type AIApplyOverview,
  type AIApplyPacing,
  type AIApplySettingsPatch,
} from './aiApplyApi';
import { AIApplyModeCards } from './AIApplyEngineBar';
import { formatHoldTime } from './aiApplyHelpers';
import { SettingsBlock, SettingsRow, SettingsSection, SettingsSwitch } from './AIApplySettingsUI';
import { AIApplyReviewSettings } from './AIApplyReviewSettings';

const AUTO_THRESHOLDS = [45, 55, 65, 75, 85, 95] as const;
const REVIEW_QUEUE_CAPS = [5, 10, 15, 25, 50, 100] as const;
const REAPPLY_COOLDOWNS = [0, 30, 60, 90, 180] as const;
const PERSONAL_DAILY_LIMITS = [5, 10, 15, 20, 25, 35, 50, 75, 100] as const;

const SELECT = cn(APPLY_INPUT, 'h-8 w-auto min-w-40 px-2');

function gapText(seconds: number): string {
  if (seconds <= 0) return 'no gap';
  if (seconds < 120 || seconds % 60 !== 0) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}

/** Today's usage against the pacing limits, and the personal daily limit. */
export function AIApplyPacingPanel({
  pacing,
  busy,
  onSettings,
}: {
  pacing: AIApplyPacing;
  busy: boolean;
  onSettings: (patch: AIApplySettingsPatch) => void;
}) {
  const { limits } = pacing;
  // A personal limit counts every mode's starts; the mode limit counts its own.
  const personalBinds =
    (pacing.personalDaily ?? 0) > 0 && (pacing.personalDaily ?? 0) <= pacing.limits.dailyMax;
  const usedCount = personalBinds
    ? Math.max(pacing.usedToday, pacing.usedTodayTotal)
    : pacing.usedToday;
  const used = Math.min(usedCount, pacing.dailyLimit);
  const percent = pacing.dailyLimit > 0 ? Math.round((used / pacing.dailyLimit) * 100) : 100;
  const saved = pacing.personalDaily ?? 0;
  const options = [
    ...new Set([
      ...PERSONAL_DAILY_LIMITS.filter((value) => value < pacing.maxDailyLimit),
      ...(saved > 0 ? [saved] : []),
    ]),
  ].sort((a, b) => a - b);
  const nextAt = pacing.nextStartAt ? Date.parse(pacing.nextStartAt) : NaN;
  const waiting = Number.isFinite(nextAt) && nextAt > Date.now();
  return (
    <SettingsRow
      label="Daily limit"
      help="AI Apply spaces applications out so employers never see a burst from your apply address. Employers that show a CAPTCHA get a break for everyone."
      description={
        <span className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <span
              role="progressbar"
              aria-label="Applications started today"
              aria-valuemin={0}
              aria-valuemax={pacing.dailyLimit}
              aria-valuenow={used}
              className="h-1 w-20 overflow-hidden rounded-full bg-[var(--jobs-muted-fill)]"
            >
              <span
                className={cn(
                  'block h-full rounded-full',
                  percent >= 100 ? 'bg-warn' : 'bg-accent',
                )}
                style={{ width: `${percent}%` }}
              />
            </span>
            <span className="tabular-nums text-ink2">
              {usedCount} of {pacing.dailyLimit} today
            </span>
            {waiting ? <span>· next {formatHoldTime(nextAt)}</span> : null}
          </span>
          <span>
            Paced at most {limits.hourlyMax} an hour, {limits.perSiteDailyMax} a day at one
            employer, and {gapText(limits.minGapSeconds)} between starts.
          </span>
        </span>
      }
    >
      <select
        aria-label="My daily limit"
        className={SELECT}
        value={pacing.personalDaily ?? 0}
        disabled={busy}
        onChange={(e) => onSettings({ dailyLimit: Number(e.target.value) })}
      >
        <option value={0}>Platform limit ({limits.dailyMax} a day)</option>
        {options.map((value) => (
          <option key={value} value={value}>
            At most {value} a day
          </option>
        ))}
      </select>
    </SettingsRow>
  );
}

/**
 * Setup › Automation: the engine switch, how jobs are picked, pacing, and the
 * two consents. The command row's engine pill and the runner strip hold the
 * everyday controls; this is the full set.
 */
export function AIApplyAutomationSection({
  overview,
  busy,
  onSettings,
}: {
  overview: AIApplyOverview;
  busy: string | null;
  onSettings: (patch: AIApplySettingsPatch) => void;
}) {
  const { settings } = overview;
  const threshold = settings.autoThreshold ?? AUTO_THRESHOLD_DEFAULT;
  const queueCap = settings.reviewQueueCap ?? REVIEW_QUEUE_CAP_DEFAULT;
  const disabled = busy !== null;
  return (
    <SettingsSection id="automation" title="Automation" help="Uses your private apply address.">
      <SettingsRow
        label="Let AI Apply submit applications"
        inline
        description={settings.enabled ? 'On' : 'Paused. Nothing in progress is lost.'}
      >
        <SettingsSwitch
          checked={settings.enabled}
          disabled={disabled}
          label="Let AI Apply submit applications"
          onChange={(enabled) => onSettings({ enabled })}
        />
      </SettingsRow>
      <AIApplyReviewSettings settings={settings} disabled={disabled} onSettings={onSettings} />
      <SettingsBlock>
        <p className="text-[length:var(--fs-xs)] font-medium text-ink">Application mode</p>
        <AIApplyModeCards settings={settings} disabled={disabled} onSettings={onSettings} />
      </SettingsBlock>
      {settings.mode === 'hybrid' ? (
        <SettingsRow label="Apply automatically at">
          <select
            aria-label="Apply automatically at this fit score"
            className={SELECT}
            value={threshold}
            disabled={disabled}
            onChange={(e) => onSettings({ autoThreshold: Number(e.target.value) })}
          >
            {AUTO_THRESHOLDS.map((value) => (
              <option key={value} value={value}>
                {value}% fit and up
              </option>
            ))}
          </select>
        </SettingsRow>
      ) : null}
      {settings.mode !== 'auto' ? (
        <SettingsRow
          label="Jobs waiting for your review"
          help="When this many matches are waiting, AI Apply stops adding more until you approve or decline some. Smaller batches pick up your declines sooner."
        >
          <select
            aria-label="Jobs waiting for your review"
            className={SELECT}
            value={queueCap}
            disabled={disabled}
            onChange={(e) => onSettings({ reviewQueueCap: Number(e.target.value) })}
          >
            {REVIEW_QUEUE_CAPS.map((value) => (
              <option key={value} value={value}>
                At most {value}
              </option>
            ))}
          </select>
        </SettingsRow>
      ) : null}
      <SettingsRow
        label="Re-apply cooldown"
        help="How long before AI Apply applies to the same role again."
      >
        <select
          aria-label="Re-apply cooldown"
          className={SELECT}
          value={settings.reapplyCooldownDays ?? 90}
          disabled={disabled}
          onChange={(e) => onSettings({ reapplyCooldownDays: Number(e.target.value) })}
        >
          {Array.from(new Set([...REAPPLY_COOLDOWNS, settings.reapplyCooldownDays ?? 90]))
            .sort((a, b) => a - b)
            .map((days) => (
              <option key={days} value={days}>
                {days === 0
                  ? 'Off (allow repeats)'
                  : days === 90
                    ? '90 days (recommended)'
                    : `${days} days`}
              </option>
            ))}
        </select>
      </SettingsRow>
      {overview.pacing ? (
        <AIApplyPacingPanel pacing={overview.pacing} busy={disabled} onSettings={onSettings} />
      ) : null}
      <SettingsRow
        label="Tailor my résumé for every application"
        inline
        help="Reorders your own résumé toward each job (nothing is invented) and drafts a cover letter when an AI connection is available."
      >
        <SettingsSwitch
          checked={settings.autoTailor === true}
          disabled={disabled}
          label="Tailor my résumé for every application"
          onChange={(autoTailor) => onSettings({ autoTailor })}
        />
      </SettingsRow>
      <SettingsRow
        label="Agree to required privacy notices for me"
        inline
        help="Only clear privacy and data-processing notices. Contract terms and attestations always wait for you."
      >
        <SettingsSwitch
          checked={settings.acceptRequiredConsents}
          disabled={disabled}
          label="Agree to required privacy notices for me"
          onChange={(acceptRequiredConsents) => onSettings({ acceptRequiredConsents })}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
