/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ProfileIntegrations } from '@/platform/api/profileIntegrationsApi';

const api = vi.hoisted(() => ({
  getProfileIntegrations: vi.fn(),
  getIntegrationCatalog: vi.fn(),
}));
const account = vi.hoisted(() => ({
  scope: 'account-a',
  providerOnChange: null as null | ((next: ProfileIntegrations) => void),
}));
vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>()),
  ...api,
}));
vi.mock('@/hooks/usePersonalizationAccess', () => ({
  usePersonalizationAccess: () => ({
    accountScope: account.scope,
    canMark: true,
    planUnresolved: false,
    requireAccount: () => true,
  }),
}));
vi.mock('@/surfaces/account/settings/AiProvidersPanel', () => ({
  AiProvidersPanel: ({ onChange }: { onChange: (next: ProfileIntegrations) => void }) => {
    account.providerOnChange = onChange;
    return (
      <button
        tabIndex={0}
        type="button"
        onClick={() =>
          onChange({
            openai: { configured: true },
            ai: {
              activeProvider: 'openai',
              providers: [{ provider: 'openai', configured: true, active: true, model: 'gpt-new' }],
            },
          })
        }
      >
        Save provider
      </button>
    );
  },
}));

import { AIApplyProvidersCard } from './AIApplyProvidersCard';

const oldStatus: ProfileIntegrations = {
  openai: { configured: true },
  ai: {
    activeProvider: 'openai',
    providers: [{ provider: 'openai', configured: true, active: true, model: 'gpt-old' }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  account.scope = 'account-a';
  account.providerOnChange = null;
  api.getIntegrationCatalog.mockResolvedValue(null);
});
afterEach(cleanup);

describe('AI Apply provider status', () => {
  it('shows saved connections before the optional provider catalog finishes', async () => {
    let finishCatalog!: (value: null) => void;
    api.getIntegrationCatalog.mockReturnValueOnce(
      new Promise<null>((resolve) => {
        finishCatalog = resolve;
      }),
    );
    api.getProfileIntegrations.mockResolvedValue({ ok: true, data: oldStatus });

    render(<AIApplyProvidersCard />);
    expect(await screen.findByText(/gpt-old/)).toBeTruthy();
    expect(screen.queryByText('Loading providers…')).toBeNull();
    await act(async () => finishCatalog(null));
  });

  it('says plainly when no AI is available and no provider is connected', async () => {
    api.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: { openai: { configured: false }, ai: { providers: [] } },
    });
    render(<AIApplyProvidersCard aiAvailable={false} />);
    expect(await screen.findByText('No LLM connected')).toBeTruthy();
    expect(screen.getByText(/pauses on questions they do not cover/)).toBeTruthy();
    expect(screen.queryByText('LinearBits AI')).toBeNull();
  });

  it('shows a legacy OpenAI key as the active runtime', async () => {
    api.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: { openai: { configured: true }, ai: { providers: [] } },
    });
    render(<AIApplyProvidersCard />);
    expect(await screen.findByText('ChatGPT (OpenAI) · saved key')).toBeTruthy();
    expect(screen.getByText('1 connected provider')).toBeTruthy();
    expect(screen.queryByText('LinearBits AI')).toBeNull();
  });

  it('shows every configured provider in the compact summary', async () => {
    api.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: {
        openai: { configured: true },
        ai: {
          activeProvider: 'openai',
          providers: [
            { provider: 'openai', configured: true, active: true, model: 'gpt-old' },
            { provider: 'gemini', configured: true, active: false, model: 'gemini-test' },
          ],
        },
      },
    });
    render(<AIApplyProvidersCard />);
    const providers = await screen.findByRole('list', { name: 'Connected AI providers' });
    expect(within(providers).getAllByRole('listitem')).toHaveLength(2);
    expect(within(providers).getByText('ChatGPT (OpenAI) · active')).toBeTruthy();
    expect(within(providers).getByText('Google Gemini')).toBeTruthy();
  });

  it('keeps a saved provider change when an older refresh finishes later', async () => {
    let finishRefresh!: (value: { ok: true; data: ProfileIntegrations }) => void;
    const staleRefresh = new Promise<{ ok: true; data: ProfileIntegrations }>((resolve) => {
      finishRefresh = resolve;
    });
    api.getProfileIntegrations
      .mockResolvedValueOnce({ ok: true, data: oldStatus })
      .mockReturnValueOnce(staleRefresh);

    render(<AIApplyProvidersCard />);
    expect(await screen.findByText(/gpt-old/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Manage providers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save provider' }));
    expect(screen.getByText(/gpt-new/)).toBeTruthy();

    await act(async () => finishRefresh({ ok: true, data: oldStatus }));
    expect(screen.getByText(/gpt-new/)).toBeTruthy();
    expect(screen.queryByText(/gpt-old/)).toBeNull();
  });

  it('ignores a provider save from the previous account after switching accounts', async () => {
    let finishAccountB!: (value: { ok: true; data: ProfileIntegrations }) => void;
    const accountBStatus = new Promise<{ ok: true; data: ProfileIntegrations }>((resolve) => {
      finishAccountB = resolve;
    });
    api.getProfileIntegrations
      .mockResolvedValueOnce({ ok: true, data: oldStatus })
      .mockReturnValueOnce(accountBStatus);

    const view = render(<AIApplyProvidersCard />);
    expect(await screen.findByText(/gpt-old/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Manage providers' }));
    const oldAccountSave = account.providerOnChange;
    expect(oldAccountSave).toBeTruthy();

    account.scope = 'account-b';
    view.rerender(<AIApplyProvidersCard />);
    expect(screen.getByText('Checking AI…')).toBeTruthy();
    expect(screen.queryByText(/gpt-old/)).toBeNull();

    await act(async () => oldAccountSave?.(oldStatus));
    expect(screen.getByText('Checking AI…')).toBeTruthy();
    expect(screen.queryByText(/gpt-old/)).toBeNull();

    await act(async () =>
      finishAccountB({
        ok: true,
        data: { openai: { configured: false }, ai: { providers: [] } },
      }),
    );
    expect(screen.getByText('Connect your LLM')).toBeTruthy();
    expect(screen.getByText('0 connected providers')).toBeTruthy();
    expect(screen.queryByText(/gpt-old/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save provider' })).toBeNull();
  });
});
