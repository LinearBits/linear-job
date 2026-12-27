/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AIApplyPreflightModal } from './AIApplyPreflightModal';
import { getAIApplyPreflight } from './aiApplyApi';
import { autofixAIApplyPreflight, checkReapplyConflicts } from '@jobs/shell/jobs/data/featuresApi';

const state = vi.hoisted(() => ({
  installed: true,
  connected: true,
  aiApplyEnabled: false,
  needsReconnect: false,
}));
vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({ state }),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  getAIApplyATSHealth: vi.fn().mockResolvedValue({ providers: [], cooldowns: [] }),
  checkReapplyConflicts: vi.fn().mockResolvedValue({ ok: false }),
  autofixAIApplyPreflight: vi.fn(),
}));
vi.mock('./aiApplyApi', () => ({
  getAIApplyPreflight: vi.fn(async () => ({
    ready: true,
    score: 100,
    targetJobs: 1,
    warnings: [],
    blockers: [],
    checks: [
      {
        id: 'resume',
        label: 'Résumé',
        category: 'Documents',
        passed: true,
        detail: 'Attached',
        severity: 'blocker',
      },
    ],
    estimatedMinutes: 2,
    atsCompatibility: {},
    targetSummary: {
      total: 1,
      browserCount: 1,
      emailCount: 0,
      missingApplyUrlCount: 0,
      providers: ['greenhouse'],
    },
  })),
}));

describe('preflight live browser readiness', () => {
  beforeEach(() => {
    state.connected = true;
    state.aiApplyEnabled = false;
    state.needsReconnect = false;
  });

  it('blocks on a Companion whose key stopped working', async () => {
    state.aiApplyEnabled = true;
    state.needsReconnect = true;
    render(
      <MemoryRouter>
        <AIApplyPreflightModal isOpen onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(screen.getAllByText(/Job Companion needs to reconnect/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Connected and enabled in this browser')).toBeNull();
  });

  it('blocks an offline runner and updates when the runner becomes enabled', async () => {
    const view = () => (
      <MemoryRouter>
        <AIApplyPreflightModal isOpen onClose={() => {}} />
      </MemoryRouter>
    );
    const { rerender } = render(view());
    expect(await screen.findByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(screen.getByText('1 of 2 checks passed')).toBeTruthy();
    expect(screen.queryByText('Ready to apply')).toBeNull();
    state.aiApplyEnabled = true;
    rerender(view());
    expect(screen.getByText('Ready to apply')).toBeTruthy();
    expect(screen.getByText('2 of 2 checks passed')).toBeTruthy();
    state.connected = false;
    rerender(view());
    expect(screen.getByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(
      screen.getAllByText('Connect Companion in this browser before starting applications.').length,
    ).toBeGreaterThan(0);
  });

  it('reads an offline Companion once, as the blocker, not again as a warning', async () => {
    state.connected = false;
    vi.mocked(getAIApplyPreflight).mockResolvedValueOnce({
      ready: true,
      score: 50,
      targetJobs: 1,
      warnings: ['Connect the Linear Jobs Companion extension and turn on its AI Apply runner'],
      blockers: [],
      checks: [
        {
          id: 'runner-connected',
          label: 'Companion extension',
          category: 'Runner',
          passed: false,
          detail: 'Not connected; browser applications wait in the queue',
          severity: 'warning',
        },
      ],
      estimatedMinutes: 2,
      atsCompatibility: {},
      targetSummary: {
        total: 1,
        browserCount: 1,
        emailCount: 0,
        missingApplyUrlCount: 0,
        providers: ['greenhouse'],
      },
    } as never);
    render(
      <MemoryRouter>
        <AIApplyPreflightModal isOpen onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(screen.queryByText(/Linear Jobs Companion extension/)).toBeNull();
    expect(screen.queryByText('Companion extension')).toBeNull();
    expect(screen.getByText('0 of 1 checks passed')).toBeTruthy();
  });

  it('checks and fixes more than 50 applications in requests the server takes', async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `app-${index}`);
    vi.mocked(getAIApplyPreflight).mockResolvedValue({
      ready: false,
      score: 50,
      targetJobs: 60,
      warnings: [],
      blockers: [],
      checks: [
        {
          id: 'resume-coverage',
          label: 'Résumé',
          category: 'Documents',
          passed: false,
          detail: '60 applications need a résumé',
          severity: 'blocker',
        },
      ],
      estimatedMinutes: 0,
      atsCompatibility: {},
    } as never);
    vi.mocked(checkReapplyConflicts).mockResolvedValue({
      ok: true,
      data: { conflicts: [] },
    } as never);
    vi.mocked(autofixAIApplyPreflight).mockImplementation(
      async ({ applicationIds = [] }) =>
        ({ ok: true, data: { assignedCount: applicationIds.length, stillMissing: [] } }) as never,
    );
    render(
      <MemoryRouter>
        <AIApplyPreflightModal isOpen onClose={() => {}} applicationIds={ids} />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(
        vi.mocked(checkReapplyConflicts).mock.calls.map(([body]) => body.applicationIds?.length),
      ).toEqual([50, 10]),
    );
    fireEvent.click(await screen.findByRole('button', { name: /résumé/i }));
    expect(
      await screen.findByText('Assigned best matching résumé to 60 applications.'),
    ).toBeTruthy();
  });
});
