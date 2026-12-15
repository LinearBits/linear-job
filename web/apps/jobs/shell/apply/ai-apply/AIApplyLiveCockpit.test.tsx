// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIApplyLiveCockpit } from './AIApplyLiveCockpit';

const { getTelemetry } = vi.hoisted(() => ({ getTelemetry: vi.fn() }));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: { connected: true, aiApplyEnabled: false },
    getTelemetry,
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  getTelemetry.mockReset();
});

describe('runner telemetry', () => {
  it('shows that a connected runner is off and avoids overlapping slow polls', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    let resolve!: (value: unknown) => void;
    getTelemetry.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { unmount } = render(
      <AIApplyLiveCockpit
        activeRun={null}
        queuedCount={1}
        isEngineActive
        onToggleEngine={vi.fn()}
      />,
    );
    expect(screen.getByText('Browser runner off')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(36_000));
    expect(getTelemetry).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ active: null, enabled: true, recentEvents: [] }));
    expect(screen.getByText('Watching the queue')).toBeTruthy();
    getTelemetry.mockResolvedValue(null);
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(screen.getByText('Browser runner off')).toBeTruthy();
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(getTelemetry).toHaveBeenCalledTimes(2);
  });
});
