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
import { JobsAiApplyPacingPanel } from './JobsAiApplyPacingPanel';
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
});
