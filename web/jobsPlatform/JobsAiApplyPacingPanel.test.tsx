/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasTestUnsavedChanges as hasAdminUnsavedChanges,
  resetTestUnsavedChanges,
  TestJobsAdminHostProvider,
} from './testHost.testSupport';
import { clampPacingNumber, JobsAiApplyPacingPanel } from './JobsAiApplyPacingPanel';
import * as api from './adminAiApplyPacingApi';
import type { AdminPacingResponse, PacingConfig, PacingMode } from './adminAiApplyPacingApi';

function config(dailyMax: number): PacingConfig {
  const mode = (id: PacingMode) => ({
    mode: id,
    dailyMax,
    hourlyMax: 10,
    perSiteDailyMax: 2,
    minGapSeconds: 60,
    queueMax: 100,
  });
  return {
    modes: { manual: mode('manual'), hybrid: mode('hybrid'), auto: mode('auto') },
    site: {
      siteMinGapSeconds: 60,
      siteMaxRunning: 5,
      providerMaxRunning: 50,
      captchaCooldownMins: 30,
      maxCooldownMins: 600,
    },
  };
}

function response(dailyMax: number): { ok: true; status: number; data: AdminPacingResponse } {
  return {
    ok: true,
    status: 200,
    data: { config: config(dailyMax), defaults: config(25), cooldowns: [] },
  };
}

afterEach(() => {
  cleanup();
  resetTestUnsavedChanges();
  vi.restoreAllMocks();
});

describe('JobsAiApplyPacingPanel', () => {
  it('registers an edit as unsaved and keeps a value typed while a save was in flight', async () => {
    vi.spyOn(api, 'fetchAIApplyPacing').mockResolvedValue(response(40));
    let finishSave!: (value: ReturnType<typeof response>) => void;
    vi.spyOn(api, 'saveAIApplyPacing').mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    render(
      <TestJobsAdminHostProvider>
        <JobsAiApplyPacingPanel />
      </TestJobsAdminHostProvider>,
    );
    const manualDaily = (await screen.findByLabelText('Manual Per day')) as HTMLInputElement;
    expect(hasAdminUnsavedChanges()).toBe(false);

    fireEvent.change(manualDaily, { target: { value: '41' } });
    expect(hasAdminUnsavedChanges()).toBe(true);

    const saveButton = screen.getByRole('button', { name: 'Save pacing' }) as HTMLButtonElement;
    fireEvent.click(saveButton);
    expect(api.saveAIApplyPacing).toHaveBeenCalledTimes(1);
    fireEvent.change(manualDaily, { target: { value: '42' } });
    finishSave(response(41));

    await waitFor(() => expect(saveButton.disabled).toBe(false));
    expect((screen.getByLabelText('Manual Per day') as HTMLInputElement).value).toBe('42');
    expect(hasAdminUnsavedChanges()).toBe(true);
  });

  it('guards against "-" and non-numeric input so NaN never enters state or serializes null limits', async () => {
    expect(clampPacingNumber('-', 500, 40)).toBe(40);
    expect(clampPacingNumber('abc', 120, 10)).toBe(10);
    expect(clampPacingNumber('1e999', 500, 25)).toBe(25);
    expect(clampPacingNumber('', 500, 40)).toBe(0);
    expect(clampPacingNumber('9999', 500, 40)).toBe(500);

    // Also guard non-finite initial state values on controlled inputs.
    const malformed = config(40);
    malformed.modes.manual.dailyMax = Number.NaN;
    malformed.site.siteMinGapSeconds = Number.NaN;
    vi.spyOn(api, 'fetchAIApplyPacing').mockResolvedValue({
      ok: true,
      status: 200,
      data: { config: malformed, defaults: config(25), cooldowns: [] },
    });
    const saveSpy = vi.spyOn(api, 'saveAIApplyPacing').mockResolvedValue(response(40));

    render(
      <TestJobsAdminHostProvider>
        <JobsAiApplyPacingPanel />
      </TestJobsAdminHostProvider>,
    );

    const manualDaily = (await screen.findByLabelText('Manual Per day')) as HTMLInputElement;
    const siteGap = screen.getByLabelText(/Gap at one employer/) as HTMLInputElement;
    expect(manualDaily.value).toBe('0');
    expect(siteGap.value).toBe('0');

    fireEvent.change(manualDaily, { target: { value: '45' } });
    expect(manualDaily.value).toBe('45');

    // Simulate non-numeric raw value "-" (both when raw "-" reaches onChange and
    // under HTML5 number-input sanitization) and verify state stays finite.
    manualDaily.type = 'text';
    fireEvent.change(manualDaily, { target: { value: '-' } });
    expect(manualDaily.value).toBe('45');
    manualDaily.type = 'number';

    fireEvent.change(siteGap, { target: { value: '30' } });
    siteGap.type = 'text';
    fireEvent.change(siteGap, { target: { value: '--' } });
    expect(siteGap.value).toBe('30');
    siteGap.type = 'number';

    fireEvent.click(screen.getByRole('button', { name: 'Save pacing' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    const savedPayload = saveSpy.mock.calls[0]?.[0];
    expect(savedPayload?.modes.manual.dailyMax).toBe(45);
    expect(savedPayload?.site.siteMinGapSeconds).toBe(30);
    const serialized = JSON.stringify(savedPayload);
    expect(serialized).not.toContain('null');
  });

  it('disables edits and hides write actions without Site Config manage permission', async () => {
    vi.spyOn(api, 'fetchAIApplyPacing').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        config: config(40),
        defaults: config(25),
        cooldowns: [
          {
            siteKey: 'greenhouse.io',
            reason: 'CAPTCHA',
            strikes: 2,
            until: '2027-01-02T00:00:00.000Z',
          },
        ],
      },
    });

    render(
      <TestJobsAdminHostProvider
        profile={
          {
            id: 'admin-readonly',
            email: 'viewer@linearbits.com',
            is_admin: true,
            admin_role: 'admin',
            admin_modules: { config: 'view' },
          } as never
        }
      >
        <JobsAiApplyPacingPanel />
      </TestJobsAdminHostProvider>,
    );

    const manualDaily = (await screen.findByLabelText('Manual Per day')) as HTMLInputElement;
    const siteGap = screen.getByLabelText(/Gap at one employer/) as HTMLInputElement;
    expect(manualDaily.disabled).toBe(true);
    expect(siteGap.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Defaults' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save pacing' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lift rest' })).toBeNull();
    expect(screen.getByText('greenhouse.io')).toBeTruthy();
  });
});
