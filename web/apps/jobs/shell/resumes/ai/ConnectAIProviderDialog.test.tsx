/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileIntegrations } from '@/platform/api/profileIntegrationsApi';
import { ConnectAIProviderDialog } from './ConnectAIProviderDialog';

const access = vi.hoisted(() => ({
  canMark: true,
  needsSignIn: false,
  requireAccount: vi.fn(() => false),
}));
const api = vi.hoisted(() => ({
  getProfileIntegrations: vi.fn(),
  getIntegrationCatalog: vi.fn(),
  connectAIProvider: vi.fn(),
  activateAIProvider: vi.fn(),
}));

vi.mock('@/hooks/usePersonalizationAccess', () => ({
  usePersonalizationAccess: () => ({ ...access, planUnresolved: false, pending: false }),
}));
vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>()),
  ...api,
}));

function integrations(
  over: Partial<NonNullable<ProfileIntegrations['ai']>> = {},
): ProfileIntegrations {
  return { openai: { configured: false }, ai: { providers: [], disabledProviders: [], ...over } };
}

function renderDialog() {
  const onConnected = vi.fn();
  const onClose = vi.fn();
  render(
    <ConnectAIProviderDialog
      open
      onClose={onClose}
      onOpenSettings={vi.fn()}
      onConnected={onConnected}
    />,
  );
  return { onConnected, onClose, dialog: screen.getByRole('dialog', { name: 'Connect your LLM' }) };
}

describe('ConnectAIProviderDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.canMark = true;
    access.needsSignIn = false;
    api.getProfileIntegrations.mockResolvedValue({ ok: true, data: integrations() });
    api.getIntegrationCatalog.mockResolvedValue(null);
  });

  it('connects a pasted key in place, tested by the server, and says so', async () => {
    api.connectAIProvider.mockResolvedValue({
      ok: true,
      data: integrations({
        activeProvider: 'openai',
        providers: [{ provider: 'openai', configured: true, active: true, model: 'gpt-4o' }],
      }),
    });
    const { onConnected, dialog } = renderDialog();
    const key = await within(dialog).findByLabelText('Claude (Anthropic) API key');
    fireEvent.change(key, { target: { value: 'sk-proj-test-123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test and connect' }));

    expect(
      await screen.findByRole('heading', { name: 'ChatGPT (OpenAI) is connected' }),
    ).toBeTruthy();
    expect(api.connectAIProvider).toHaveBeenCalledWith({
      provider: 'openai',
      apiKey: 'sk-proj-test-123',
      model: 'gpt-4o',
      activate: true,
    });
    expect(onConnected).toHaveBeenCalledWith('ChatGPT (OpenAI)');
  });

  it('switches to the provider a pasted key belongs to', async () => {
    const { dialog } = renderDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: /^ChatGPT \(OpenAI\)/ }));
    const key = await within(dialog).findByLabelText('ChatGPT (OpenAI) API key');
    fireEvent.change(key, { target: { value: 'sk-ant-abc' } });
    expect(
      within(dialog)
        .getByRole('button', { name: /^Claude \(Anthropic\)/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(dialog).getByText(/looks like a Claude \(Anthropic\) key/)).toBeTruthy();
    expect(
      within(dialog)
        .getAllByText('claude-sonnet-4-6')
        .some((node) => node.tagName === 'CODE'),
    ).toBe(true);
  });

  it('switches on a key that is already saved with one click', async () => {
    api.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: integrations({
        providers: [
          {
            provider: 'anthropic',
            configured: true,
            active: false,
            model: 'claude-x',
            hint: '…9f2a',
          },
        ],
      }),
    });
    api.activateAIProvider.mockResolvedValue({ ok: true, data: integrations() });
    const { onConnected, dialog } = renderDialog();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Use it' }));
    await waitFor(() => expect(api.activateAIProvider).toHaveBeenCalledWith('anthropic'));
    expect(
      await screen.findByRole('heading', { name: 'Claude (Anthropic) is connected' }),
    ).toBeTruthy();
    expect(onConnected).toHaveBeenCalledWith('Claude (Anthropic)');
  });

  it('keeps the form and explains when the provider rejects the key', async () => {
    api.connectAIProvider.mockResolvedValue({
      ok: false,
      status: 422,
      error: 'The provider rejected this API key.',
    });
    const { onConnected, dialog } = renderDialog();
    fireEvent.change(await within(dialog).findByLabelText('Claude (Anthropic) API key'), {
      target: { value: 'sk-wrong' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test and connect' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('rejected');
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('allows signed-in Free members to connect their own BYOK AI key', async () => {
    access.canMark = false;
    api.connectAIProvider.mockResolvedValue({
      ok: true,
      data: integrations({
        activeProvider: 'openai',
        providers: [{ provider: 'openai', configured: true, active: true, model: 'gpt-4o' }],
      }),
    });
    const { onConnected, dialog } = renderDialog();
    fireEvent.change(await within(dialog).findByLabelText('Claude (Anthropic) API key'), {
      target: { value: 'sk-proj-free-user' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test and connect' }));
    expect(
      await screen.findByRole('heading', { name: 'ChatGPT (OpenAI) is connected' }),
    ).toBeTruthy();
    expect(api.connectAIProvider).toHaveBeenCalled();
    expect(onConnected).toHaveBeenCalledWith('ChatGPT (OpenAI)');
  });

  it('selects Custom OpenAI-Compatible without crashing or stealing Base URL focus', async () => {
    const { dialog } = renderDialog();
    fireEvent.click(
      await within(dialog).findByRole('button', { name: /^Custom OpenAI-Compatible/ }),
    );
    const urlInput = within(dialog).getByLabelText(
      'Base URL (OpenAI-compatible)',
    ) as HTMLInputElement;
    urlInput.focus();
    fireEvent.change(urlInput, { target: { value: 'https://api.together.xyz/v1' } });
    expect(document.activeElement).toBe(urlInput);
    expect(urlInput.value).toBe('https://api.together.xyz/v1');
  });

  it('asks before a typed address is thrown away, not only a key', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const { dialog, onClose } = renderDialog();
    fireEvent.click(
      await within(dialog).findByRole('button', { name: /^Custom OpenAI-Compatible/ }),
    );
    fireEvent.change(within(dialog).getByLabelText('Base URL (OpenAI-compatible)'), {
      target: { value: 'https://api.together.xyz/v1' },
    });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('asks guests to sign in before saving an AI key', async () => {
    access.canMark = false;
    access.needsSignIn = true;
    const { dialog } = renderDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign in' }));
    expect(access.requireAccount).toHaveBeenCalled();
    expect(api.connectAIProvider).not.toHaveBeenCalled();
  });

  it('greys out a provider the administrator turned off', async () => {
    api.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: integrations({ disabledProviders: ['groq'] }),
    });
    const { dialog } = renderDialog();
    await waitFor(() =>
      expect(
        (within(dialog).getByRole('button', { name: /^Groq/ }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
  });
});
