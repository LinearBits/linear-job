// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIApplyLiveCockpit } from './AIApplyLiveCockpit';

const { getTelemetry, bridgeState, allowAiApplyOnThisChrome } = vi.hoisted(() => ({
  getTelemetry: vi.fn(),
  bridgeState: {
    installed: true,
    connected: true,
    needsReconnect: false,
    aiApplyEnabled: false,
    aiApplyPauseReason: null as string | null,
  },
  allowAiApplyOnThisChrome: vi.fn(),
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: bridgeState,
    getTelemetry,
    pairBrowser: vi.fn(),
    setAiApplyRunner: vi.fn(),
  }),
}));
vi.mock('@jobs/shell/hub/shared/quickPairCompanion', () => ({
  allowAiApplyOnThisChrome: (...args: unknown[]) => allowAiApplyOnThisChrome(...args),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  getTelemetry.mockReset();
  bridgeState.aiApplyPauseReason = null;
  bridgeState.needsReconnect = false;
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
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Watching the queue')).toBeTruthy();
    getTelemetry.mockResolvedValue(null);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText('Browser runner off')).toBeTruthy();
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(getTelemetry).toHaveBeenCalledTimes(2);
  });
});

describe('a Companion key that stopped working', () => {
  it('asks to reconnect instead of offering a runner that cannot start', () => {
    bridgeState.needsReconnect = true;
    render(
      <MemoryRouter>
        <AIApplyLiveCockpit
          activeRun={null}
          queuedCount={1}
          isEngineActive
          onToggleEngine={vi.fn()}
          onEnableRunner={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Reconnect Companion')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enable in Chrome|Start next/ })).toBeNull();
    // The sentence wraps beside the buttons on a phone instead of shrinking to nothing.
    const sentence = screen.getByText(/applications start once the extension is ready/);
    expect(sentence.className).not.toContain('truncate');
    expect(sentence.parentElement?.className).toContain('flex-[1_1_16rem]');
  });
});

describe('AI Apply scope', () => {
  it('offers to allow AI Apply instead of turning on a runner the key cannot use', async () => {
    bridgeState.aiApplyPauseReason = 'scope';
    getTelemetry.mockResolvedValue(null);
    allowAiApplyOnThisChrome.mockResolvedValue({
      ok: false,
      paired: true,
      error: 'Click the button again to confirm',
    });
    render(
      <AIApplyLiveCockpit
        activeRun={null}
        queuedCount={1}
        isEngineActive
        onToggleEngine={vi.fn()}
      />,
    );

    expect(screen.getByText('Not allowed in this Chrome yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enable in Chrome/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Allow AI Apply on this Chrome' }));

    expect(await screen.findByText('Click the button again to confirm')).toBeTruthy();
  });
});
