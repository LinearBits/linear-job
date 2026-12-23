import { afterEach, describe, expect, it } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import {
  dismissMetricNudge,
  isMetricNudgeDismissed,
  lacksMetric,
  metricNudgeKey,
  quantificationTip,
  resetMetricNudgeDismissals,
  tipCategoryForRole,
} from './bulletMetrics';

describe('bulletMetrics', () => {
  const runtime = createTestRuntime();
  afterEach(() => resetMetricNudgeDismissals(runtime));

  it('requires min length before lacking a metric', () => {
    expect(lacksMetric('Short')).toBe(false);
    expect(lacksMetric('Led the migration')).toBe(true);
    expect(lacksMetric('Cut latency by 40%')).toBe(false);
  });

  it('classifies roles for tip categories', () => {
    expect(tipCategoryForRole('Software Engineer')).toBe('eng');
    expect(tipCategoryForRole('Account Executive')).toBe('sales');
    expect(tipCategoryForRole('Operations Manager')).toBe('ops');
    expect(tipCategoryForRole('Designer')).toBe('general');
  });

  it('returns a stable tip for the same text + role', () => {
    const a = quantificationTip('Led the migration project', 'Software Engineer');
    const b = quantificationTip('Led the migration project', 'Software Engineer');
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it('tracks session dismissals by key', () => {
    const key = metricNudgeKey('Led the migration');
    expect(isMetricNudgeDismissed(key, runtime)).toBe(false);
    dismissMetricNudge(key, runtime);
    expect(isMetricNudgeDismissed(key, runtime)).toBe(true);
  });
});
