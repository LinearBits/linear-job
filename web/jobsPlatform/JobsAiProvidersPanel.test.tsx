/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobsAiProvidersPanel } from './JobsAiProvidersPanel';
import * as api from './adminAiProvidersApi';
import { TestJobsAdminHostProvider } from './testHost.testSupport';

const CATALOG = ['openai', 'anthropic', 'gemini', 'xai', 'mistral', 'groq', 'openrouter'].map(
  (id) => ({ id, label: id, description: `${id} models` }),
);
const STATS = {
  totalProfilesWithKeys: 0,
  byProvider: {},
  usage24h: { totalCalls: 0, totalErrors: 0, byProvider: {} },
};

describe('JobsAiProvidersPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders provider controls and saves updates', async () => {
    vi.spyOn(api, 'fetchAdminAIProviders').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        platformFallbackEnabled: false,
        disabledProviders: [],
        catalog: CATALOG,
        stats: {
          totalProfilesWithKeys: 2,
          byProvider: { openai: 5 },
          usage24h: {
            totalCalls: 10,
            totalErrors: 1,
            byProvider: { openai: { calls: 10, errors: 1 } },
          },
        },
      },
    });

    const updateSpy = vi.spyOn(api, 'updateAdminAIProviders').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        platformFallbackEnabled: false,
        disabledProviders: ['groq'],
        catalog: CATALOG,
        stats: {
          totalProfilesWithKeys: 2,
          byProvider: { openai: 5 },
          usage24h: {
            totalCalls: 10,
            totalErrors: 1,
            byProvider: { openai: { calls: 10, errors: 1 } },
          },
        },
      },
    });

    render(
      <TestJobsAdminHostProvider>
        <JobsAiProvidersPanel />
      </TestJobsAdminHostProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('AI Provider Controls & Adoption')).toBeTruthy();
    });

    // Platform AI is a read-only policy note now, not a toggle.
    expect(screen.getByText('Platform AI is staff-only')).toBeTruthy();
    expect(screen.queryByText('Platform AI Fallback (Phase 2 Preview)')).toBeNull();
    expect(screen.getByText('Supported AI Providers')).toBeTruthy();
    expect(screen.getByText('5 keys · 10 calls in 24h')).toBeTruthy();
    expect(screen.getByText('10%')).toBeTruthy();

    const checkboxes = screen.getAllByRole('switch') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(7);

    // Disable Groq (sixth in the catalog)
    const groqSwitch = checkboxes[5]!;
    expect(screen.getByRole('switch', { name: 'Let members use groq' })).toBe(groqSwitch);
    expect(groqSwitch.checked).toBe(true);
    fireEvent.click(groqSwitch);
    expect(groqSwitch.checked).toBe(false);

    // Save changes
    const saveButton = screen.getByRole('button', { name: /save changes/i }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    // A switch flipped while the save is in flight would be reset by its response.
    expect(checkboxes.every((box) => box.disabled)).toBe(true);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({
        platformFallbackEnabled: false,
        disabledProviders: ['groq'],
      });
    });
    await waitFor(() => expect(checkboxes.every((box) => !box.disabled)).toBe(true));
  });

  it('lists the server’s providers and offers no Save without Site Config manage', async () => {
    vi.spyOn(api, 'fetchAdminAIProviders').mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        platformFallbackEnabled: false,
        disabledProviders: [],
        catalog: [{ id: 'deepseek', label: 'DeepSeek', description: 'DeepSeek chat models' }],
        stats: STATS,
      },
    });
    render(
      <TestJobsAdminHostProvider
        profile={
          {
            id: 'admin-2',
            email: 'ops@linearbits.com',
            is_admin: true,
            admin_role: 'admin',
            admin_modules: { config: 'view' },
          } as never
        }
      >
        <JobsAiProvidersPanel />
      </TestJobsAdminHostProvider>,
    );
    expect(await screen.findByText('DeepSeek')).toBeTruthy();
    expect(screen.queryByText('OpenAI')).toBeNull();
    expect(screen.queryByRole('button', { name: /save changes/i })).toBeNull();
    expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(true);
  });
});
