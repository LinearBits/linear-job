export type AnalyticsEvent = string;
export type AnalyticsLanguage = 'go' | 'java' | 'javascript' | 'python' | 'rust' | 'typescript';
export type AnalyticsPlan = 'free' | 'starter' | 'pro';
export type AnalyticsParams = Record<string, string | number | boolean | null | undefined>;

export function track(event: AnalyticsEvent, params?: AnalyticsParams): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { dataLayer?: Array<Record<string, unknown>> };
  if (!Array.isArray(w.dataLayer)) return;
  w.dataLayer.push({ event, ...(params ?? {}) });
}

export function trackOnce(event: AnalyticsEvent, params?: AnalyticsParams): void {
  track(event, params);
}

export function resetAnalyticsForTests(): void {}
