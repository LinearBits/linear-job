// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AnalysisDebugFooter } from './AnalysisDebugFooter';

vi.mock('@jobs/lib/analysisDebug', () => ({
  isAnalysisDebug: vi.fn(() => true),
}));

import { isAnalysisDebug } from '@jobs/lib/analysisDebug';

afterEach(() => {
  cleanup();
  vi.mocked(isAnalysisDebug).mockReturnValue(true);
});

describe('AnalysisDebugFooter', () => {
  it('shows only the debug row until hover reveals the detail popover', async () => {
    render(
      <AnalysisDebugFooter
        method="Heuristic · Go ingest"
        detail="Ghost risk climbs with days since last content change."
      />,
    );

    expect(screen.getByText(/Heuristic · Go ingest/)).toBeTruthy();
    expect(screen.queryByText(/Ghost risk climbs/)).toBeNull();
    expect(document.querySelector('[data-analysis-debug="true"]')).toBeTruthy();

    fireEvent.mouseEnter(screen.getByRole('button', { name: /Debug/i }));

    await waitFor(() => {
      expect(screen.getByRole('tooltip')).toBeTruthy();
      expect(screen.getByText(/Ghost risk climbs/)).toBeTruthy();
    });
  });

  it('renders nothing when analysis debug is off', () => {
    vi.mocked(isAnalysisDebug).mockReturnValue(false);
    const { container } = render(
      <AnalysisDebugFooter method="Heuristic · Go ingest" detail="Hidden detail." />,
    );
    expect(container.firstChild).toBeNull();
    expect(document.querySelector('[data-analysis-debug="true"]')).toBeNull();
  });
});
