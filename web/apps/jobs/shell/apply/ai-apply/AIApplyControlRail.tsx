import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  AtSignIcon,
  CheckCircle2Icon,
  CopyIcon,
  PuzzleIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  XCircleIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { CREDIT_PLANS_HREF } from '@jobs/shell/hub/shared/creditsRefill';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  AllowAiApplyButtonOwnBridge,
  aiApplyNeedsScope,
} from '@jobs/shell/hub/shared/AllowAiApplyButton';
import {
  companionConnectionIssue,
  companionReady,
} from '@jobs/shell/hub/shared/companionConnectionIssue';
import { APPLY_BTN_SOFT, APPLY_INPUT } from '../applyUi';
import type { AIApplyOverview, AIApplySettingsPatch } from './aiApplyApi';
import { YOU_PICK_THE_JOBS } from './AIApplyEngineBar';
import type { AIApplyReadinessItem } from './aiApplyCockpitApi';
import { copyToClipboard, formatHoldTime } from './aiApplyHelpers';
import { SettingsSwitch } from './AIApplySettingsUI';
import { reviewBeforeSubmitOn } from './AIApplyReviewSettings';

const UNLIMITED_CREDITS = 100000;
const DAILY_LIMITS = [5, 10, 15, 20, 25, 35, 50, 75, 100] as const;
const COOLDOWNS = [0, 30, 60, 90, 180] as const;

interface AIApplyControlRailProps {
  overview: AIApplyOverview;
  bridgeState: CompanionBridgeState;
  busy: boolean;
  onSettings: (patch: AIApplySettingsPatch) => void;
  onToggleBrowserRunner: (enabled: boolean) => void;
  onOpenPreflight: () => void;
  onOpenSetup: () => void;
  className?: string | undefined;
}

function actionDestination(actionKey?: string): { to?: string; href?: string } | null {
  switch (actionKey) {
    case 'resumes':
      return { to: JOBS_PATHS.resumes };
    case 'profile':
      return { to: JOBS_PATHS.applyProfile };
    case 'answers':
      return { to: APPLY_CARDS.answers.to };
    case 'extension':
      return { to: APPLY_CARDS.extension.to };
    case 'ai-keys':
      return { to: `${JOBS_PATHS.settings}#ai-keys` };
    case 'credits':
      return { href: CREDIT_PLANS_HREF };
    case 'identity':
      return { to: `${JOBS_PATHS.applyAI}?view=setup#apply-identity` };
    default:
      return null;
  }
}

/**
 * Persistent Right Control Rail: houses all everyday automation controls,
 * pacing & credit telemetry, Chrome Companion controls, and live inline
 * Launch Readiness so Setup stays minimal.
 */
export function AIApplyControlRail({
  overview,
  bridgeState,
  busy,
  onSettings,
  onToggleBrowserRunner,
  onOpenPreflight,
  onOpenSetup,
  className,
}: AIApplyControlRailProps) {
  const { push: toast } = useToast();
  const [copiedEmail, setCopiedEmail] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const [allowNote, setAllowNote] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);
  const { settings, identity, pacing, credits, runner } = overview;

  const reviewOn = reviewBeforeSubmitOn(settings);
  const balance = credits.balance;
  const unlimited = balance != null && balance >= UNLIMITED_CREDITS;

  const readyBridge = bridgeState.installed && companionReady(bridgeState);
  const issue = readyBridge ? null : companionConnectionIssue(bridgeState);
  const issueTitle = issue?.title;
  const needsScope = readyBridge && aiApplyNeedsScope(bridgeState);
  const browserRunnerOn = readyBridge && !needsScope && bridgeState.aiApplyEnabled === true;

  // Merge server readiness checklist with real-time browser Companion state.
  const readinessItems = useMemo<AIApplyReadinessItem[]>(() => {
    const base = overview.readiness?.items ?? [];
    if (base.length === 0) return [];
    return base.map((item) => {
      if (item.id !== 'companion') return item;
      if (needsScope) {
        return { ...item, status: 'warn', detail: 'Needs your OK in this Chrome' };
      }
      if (issueTitle) return { ...item, status: 'warn', detail: issueTitle };
      if (readyBridge && browserRunnerOn) {
        return { ...item, status: 'ok', detail: 'Connected & runner on' };
      }
      if (readyBridge && !browserRunnerOn) {
        return { ...item, status: 'warn', detail: 'Connected · runner paused' };
      }
      return item;
    });
  }, [overview.readiness?.items, issueTitle, needsScope, readyBridge, browserRunnerOn]);

  const blockersCount = readinessItems.filter((i) => i.status === 'blocker').length;
  const okCount = readinessItems.filter((i) => i.status === 'ok').length;
  const readinessPct =
    readinessItems.length > 0 ? Math.round((okCount / readinessItems.length) * 100) : null;

  const pacingUsed = pacing
    ? Math.min(
        (pacing.personalDaily ?? 0) > 0 && (pacing.personalDaily ?? 0) <= pacing.limits.dailyMax
          ? Math.max(pacing.usedToday, pacing.usedTodayTotal)
          : pacing.usedToday,
        pacing.dailyLimit,
      )
    : 0;
  const pacingPct =
    pacing && pacing.dailyLimit > 0 ? Math.round((pacingUsed / pacing.dailyLimit) * 100) : 0;
  const nextAtMs = pacing?.nextStartAt ? Date.parse(pacing.nextStartAt) : NaN;
  const nextHoldActive = Number.isFinite(nextAtMs) && nextAtMs > Date.now();
  const dailyOptions = pacing
    ? [
        ...new Set([
          ...DAILY_LIMITS.filter((v) => v < pacing.maxDailyLimit),
          ...(pacing.personalDaily ? [pacing.personalDaily] : []),
        ]),
      ].sort((a, b) => a - b)
    : [];

  return (
    <aside aria-label="AI Apply controls" className={cn('ai-controls', className)}>
      {/* 1. Engine */}
      <section className="ai-controls__section" aria-label="Automation controls">
        <div className="ai-controls__heading">
          <span>Engine</span>
          <span
            className={cn('font-mono text-[12px]', settings.enabled ? 'text-good' : 'text-warn')}
          >
            {settings.enabled ? 'ACTIVE' : 'PAUSED'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-ink">AI Apply engine</span>
          <SettingsSwitch
            checked={settings.enabled}
            disabled={busy}
            label="Let AI Apply submit applications"
            onChange={(enabled) => onSettings({ enabled })}
          />
        </div>

        <p className="text-[12px] leading-4 text-ink3">{YOU_PICK_THE_JOBS}</p>

        {/* Chrome Companion live strip */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] pt-2 text-[12px]">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-ink2">
            <PuzzleIcon
              className={cn(
                'size-3.5 shrink-0',
                browserRunnerOn
                  ? 'text-good'
                  : readyBridge || (runner.connected && !issue)
                    ? 'text-ink3'
                    : 'text-warn',
              )}
              aria-hidden
            />
            <span className="truncate">
              {needsScope
                ? 'Chrome needs OK'
                : readyBridge
                  ? `Chrome v${bridgeState.version ?? '·'}`
                  : issue
                    ? issue.kind === 'pending'
                      ? 'Confirm in Companion'
                      : 'Needs reconnecting'
                    : runner.connected
                      ? 'Linked in another browser'
                      : 'No extension'}
            </span>
          </span>
          {needsScope ? (
            <AllowAiApplyButtonOwnBridge
              onResult={(note) => setAllowNote(note)}
              className={cn(APPLY_BTN_SOFT, '!h-6 !px-2 !text-[12px]')}
            />
          ) : readyBridge ? (
            <button
              tabIndex={busy ? -1 : 0}
              type="button"
              disabled={busy}
              onClick={() => onToggleBrowserRunner(!browserRunnerOn)}
              className={cn(APPLY_BTN_SOFT, '!h-6 !px-2 !text-[12px]')}
            >
              {browserRunnerOn ? 'Pause Chrome' : 'Enable'}
            </button>
          ) : (
            <Link
              to={APPLY_CARDS.extension.to}
              className={cn(APPLY_BTN_SOFT, '!h-6 !px-2 !text-[12px]')}
            >
              {issue ? issue.action : runner.connected ? 'Set up here' : 'Connect'}
            </Link>
          )}
        </div>
        {allowNote ? (
          <p role="status" className="text-[12px] text-ink3">
            {allowNote}
          </p>
        ) : null}
      </section>

      {/* 2. Guardrails */}
      <section className="ai-controls__section" aria-label="Guardrails">
        <div className="ai-controls__heading">
          <span>Guardrails</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span
            className="min-w-0 truncate text-ink2"
            title="Pause before Submit to review AI-written answers"
          >
            Review before Submit
          </span>
          <SettingsSwitch
            checked={reviewOn}
            disabled={busy}
            label="Review answers before Submit"
            onChange={(reviewBeforeSubmit) => onSettings({ reviewBeforeSubmit })}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span
            className="min-w-0 truncate text-ink2"
            title="Reorder résumé toward each posting and draft cover letter"
          >
            Auto-tailor résumé
          </span>
          <SettingsSwitch
            checked={settings.autoTailor === true}
            disabled={busy}
            label="Tailor my résumé for every application"
            onChange={(autoTailor) => onSettings({ autoTailor })}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span
            className="min-w-0 truncate text-ink2"
            title="Clear required privacy notices automatically"
          >
            Privacy notices
          </span>
          <SettingsSwitch
            checked={settings.acceptRequiredConsents}
            disabled={busy}
            label="Agree to required privacy notices for me"
            onChange={(acceptRequiredConsents) => onSettings({ acceptRequiredConsents })}
          />
        </div>
        <label className="flex items-center justify-between gap-2 text-[12px] text-ink2">
          <span>Re-apply cooldown</span>
          <select
            aria-label="Re-apply cooldown"
            className={cn(APPLY_INPUT, 'h-6 w-24 px-1.5 text-[12px]')}
            value={settings.reapplyCooldownDays ?? 90}
            disabled={busy}
            onChange={(e) => onSettings({ reapplyCooldownDays: Number(e.target.value) })}
          >
            {Array.from(new Set([...COOLDOWNS, settings.reapplyCooldownDays ?? 90]))
              .sort((a, b) => a - b)
              .map((days) => (
                <option key={days} value={days}>
                  {days === 0 ? 'Off' : `${days} days`}
                </option>
              ))}
          </select>
        </label>
      </section>

      {/* 3. Pacing, Credits & Apply Identity */}
      <section className="ai-controls__section" aria-label="Pacing and credits">
        <div className="ai-controls__heading">
          <span>Pacing &amp; credits</span>
          <span className="font-mono text-[12px] tabular-nums text-ink2">
            {balance == null ? '—' : unlimited ? 'UNL' : `${balance} cr`}
          </span>
        </div>

        {pacing ? (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
              <span className="text-ink2">
                {pacingUsed} / {pacing.dailyLimit} today
              </span>
              <select
                aria-label="Daily application cap"
                className={cn(APPLY_INPUT, 'h-6 w-24 px-1.5 text-[12px]')}
                value={pacing.personalDaily ?? 0}
                disabled={busy}
                onChange={(e) => onSettings({ dailyLimit: Number(e.target.value) })}
              >
                <option value={0}>Max ({pacing.limits.dailyMax})</option>
                {dailyOptions.map((v) => (
                  <option key={v} value={v}>
                    {v} / day
                  </option>
                ))}
              </select>
            </div>
            <div
              role="progressbar"
              aria-label="Daily pacing usage"
              aria-valuemin={0}
              aria-valuemax={pacing.dailyLimit}
              aria-valuenow={pacingUsed}
              className="h-1 w-full overflow-hidden rounded-full bg-[var(--jobs-muted-fill)]"
            >
              <span
                className={cn(
                  'block h-full rounded-full',
                  pacingPct >= 100 ? 'bg-warn' : 'bg-accent',
                )}
                style={{ width: `${Math.min(100, pacingPct)}%` }}
              />
            </div>
            <p className="font-mono text-[12px] tabular-nums text-ink3">
              {pacing.limits.hourlyMax}/h · {pacing.limits.perSiteDailyMax}/site ·{' '}
              {pacing.limits.minGapSeconds}s gap
              {nextHoldActive ? ` · next ${formatHoldTime(nextAtMs)}` : ''}
            </p>
          </div>
        ) : null}

        {!unlimited && balance != null ? (
          <div className="flex items-center justify-between text-[12px] text-ink3">
            <span>1 credit per submit</span>
            <a
              href={CREDIT_PLANS_HREF}
              className="font-medium text-ink2 hover:text-ink hover:underline"
            >
              Get credits
            </a>
          </div>
        ) : null}

        {identity.email ? (
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              void copyToClipboard(identity.email).then((ok) => {
                if (!ok) {
                  toast(`Copy did not work. Your apply email: ${identity.email}`, 'bad');
                  return;
                }
                setCopiedEmail(true);
                if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                copyTimerRef.current = window.setTimeout(() => {
                  copyTimerRef.current = null;
                  setCopiedEmail(false);
                }, 1500);
              });
            }}
            className="flex min-w-0 items-center gap-1.5 rounded bg-[var(--jobs-muted-fill)] px-2 py-1 text-left text-[12px] text-ink2 hover:text-ink"
            title="Copy private apply email"
          >
            <AtSignIcon className="size-3 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{identity.email}</span>
            {copiedEmail ? (
              <CheckCircle2Icon className="size-3 shrink-0 text-good" aria-hidden />
            ) : (
              <CopyIcon className="size-3 shrink-0 text-ink3" aria-hidden />
            )}
          </button>
        ) : null}
      </section>

      {/* 4. Live Launch Readiness */}
      <section className="ai-controls__section" aria-label="Launch readiness">
        <div className="ai-controls__heading">
          <span>Readiness</span>
          <div className="flex items-center gap-1.5">
            {readinessPct !== null ? (
              <span
                className={cn(
                  'font-mono text-[12px] tabular-nums',
                  blockersCount > 0 ? 'text-bad' : readinessPct === 100 ? 'text-good' : 'text-warn',
                )}
              >
                {blockersCount > 0
                  ? `${blockersCount} ${blockersCount === 1 ? 'blocker' : 'blockers'}`
                  : `${readinessPct}%`}
              </span>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              onClick={onOpenPreflight}
              className="inline-flex items-center gap-0.5 text-[12px] font-medium normal-case tracking-normal text-ink2 hover:text-ink hover:underline"
            >
              <ShieldCheckIcon className="size-3" aria-hidden />
              Pre-flight
            </button>
          </div>
        </div>

        {readinessItems.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {readinessItems.map((item) => {
              const dest = actionDestination(item.actionKey);
              const icon =
                item.status === 'ok' ? (
                  <CheckCircle2Icon className="mt-0.5 size-3 shrink-0 text-good" aria-hidden />
                ) : item.status === 'blocker' ? (
                  <XCircleIcon className="mt-0.5 size-3 shrink-0 text-bad" aria-hidden />
                ) : (
                  <AlertTriangleIcon className="mt-0.5 size-3 shrink-0 text-warn" aria-hidden />
                );
              const content = (
                <span className="flex min-w-0 flex-1 items-start gap-1.5">
                  {icon}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-medium leading-4 text-ink">
                      {item.label}
                    </span>
                    <span className="block text-[12px] leading-4 text-ink3">{item.detail}</span>
                  </span>
                </span>
              );
              return (
                <li key={item.id}>
                  {dest?.to ? (
                    <Link
                      to={dest.to}
                      className="flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[var(--jobs-muted-fill)]"
                    >
                      {content}
                      {item.status !== 'ok' ? (
                        <ArrowRightIcon className="size-3 shrink-0 text-ink3" aria-hidden />
                      ) : null}
                    </Link>
                  ) : dest?.href ? (
                    <a
                      href={dest.href}
                      className="flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-[var(--jobs-muted-fill)]"
                    >
                      {content}
                      {item.status !== 'ok' ? (
                        <ArrowRightIcon className="size-3 shrink-0 text-ink3" aria-hidden />
                      ) : null}
                    </a>
                  ) : (
                    <div className="flex items-center gap-1 px-1 py-0.5">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[12px] text-ink3">Run Pre-flight to inspect full profile readiness.</p>
        )}

        <button
          tabIndex={0}
          type="button"
          onClick={onOpenSetup}
          className="mt-1 inline-flex items-center justify-between gap-1 rounded-md border border-[var(--jobs-hairline)] bg-panel px-2 py-1.5 text-[12px] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
        >
          <span className="inline-flex items-center gap-1.5">
            <SlidersHorizontalIcon className="size-3" aria-hidden />
            Site accounts, AI keys &amp; filters
          </span>
          <ArrowRightIcon className="size-3" aria-hidden />
        </button>
      </section>
    </aside>
  );
}
