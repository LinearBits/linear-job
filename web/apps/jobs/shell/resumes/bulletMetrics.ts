import { hasImpactMetric } from '@/lib/resume/resumeGrade';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';

/** Min trimmed length before the quantification nudge appears. */
const METRIC_NUDGE_MIN_LEN = 12;

/** Tip display debounce while the user is still typing (ms). */
export const METRIC_NUDGE_DEBOUNCE_MS = 300;

/** True when the bullet is long enough to coach and has no metric. */
export function lacksMetric(s: string): boolean {
  const trimmed = s.trim();
  return trimmed.length >= METRIC_NUDGE_MIN_LEN && !hasImpactMetric(trimmed);
}

type TipCategory = 'eng' | 'sales' | 'ops' | 'general';

const TIPS: Record<TipCategory, string[]> = {
  eng: [
    'Add time saved or latency if relevant',
    'Add scale: users, tickets, or $ impact',
    'Add a % change (up/down) if you know it',
  ],
  sales: [
    'Add a % change (up/down) if you know it',
    'Add scale: users, tickets, or $ impact',
    'Add a number / % / $',
  ],
  ops: [
    'Add scale: users, tickets, or $ impact',
    'Add time saved or latency if relevant',
    'Add a % change (up/down) if you know it',
  ],
  general: [
    'Add a number / % / $',
    'Add scale: users, tickets, or $ impact',
    'Add a % change (up/down) if you know it',
  ],
};

const ENG_RE =
  /\b(engineer|developer|software|sre|devops|backend|frontend|full[- ]?stack|architect|data|ml|platform|qa|test)\b/i;
const SALES_RE = /\b(sales|account executive|ae\b|sdr|bdr|revenue|business development|quota)\b/i;
const OPS_RE =
  /\b(operations|ops|support|customer success|csm|analyst|coordinator|program manager|project manager)\b/i;

export function tipCategoryForRole(role?: string): TipCategory {
  const r = role?.trim() ?? '';
  if (!r) return 'general';
  if (ENG_RE.test(r)) return 'eng';
  if (SALES_RE.test(r)) return 'sales';
  if (OPS_RE.test(r)) return 'ops';
  return 'general';
}

/** Stable tip for a bullet: role category + light hash of text so copy rotates without flicker. */
export function quantificationTip(text: string, role?: string): string {
  const tips = TIPS[tipCategoryForRole(role)];
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return tips[h % tips.length]!;
}

export const QUANT_TIP_TITLE =
  'Recruiters scan for impact — numbers, %, or $ make this line stick.';

/** Per-runtime dismiss keys (cleared on account reset or page reload). */
const DISMISSED_NUDGES_TOKEN = createRuntimeToken<Set<string>>('jobs/dismissed-metric-nudges');

function dismissedKeys(runtime: AppRuntime): Set<string> {
  return runtime.get(DISMISSED_NUDGES_TOKEN, (rt) => {
    const keys = new Set<string>();
    rt.onAccountReset(() => keys.clear());
    return keys;
  });
}

export function isMetricNudgeDismissed(
  key: string,
  runtime: AppRuntime = currentAppRuntime(),
): boolean {
  return dismissedKeys(runtime).has(key);
}

export function dismissMetricNudge(key: string, runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) dismissedKeys(runtime).add(key);
}

/** Test helper — clears session dismissals on the given runtime. */
export function resetMetricNudgeDismissals(runtime: AppRuntime = currentAppRuntime()): void {
  if (runtime) dismissedKeys(runtime).clear();
}

export function metricNudgeKey(text: string): string {
  return text.trim().toLowerCase();
}
