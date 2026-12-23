/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render as testingRender, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockRevoke = vi.fn();
const mockWriteText = vi.fn();

const siteConfig = vi.hoisted(() => ({ jobs: undefined as unknown }));
vi.mock('@/platform/config/siteConfigContext', () => ({
  useSiteConfig: () => ({ config: { jobs: siteConfig.jobs } }),
}));

vi.mock('./extensionApi', () => ({
  listExtensionDevices: (...args: unknown[]) => mockList(...args),
  createExtensionDevice: (...args: unknown[]) => mockCreate(...args),
  revokeExtensionDevice: (...args: unknown[]) => mockRevoke(...args),
}));

import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';
import { ExtensionPanel, trustedStoreHref } from './ExtensionPanel';
import {
  DEFAULT_CHROME_EXTENSION_STORE_URL,
  publishedExtensionStoreLinks,
} from './extensionStoreLinks';

const device = {
  id: 'device-1',
  name: 'Work Firefox',
  lastUsedAt: null,
  expiresAt: '2027-01-21T00:00:00Z',
  createdAt: '2026-07-21T00:00:00Z',
};

let runtime = createTestRuntime();

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>{children}</MemoryRouter>
    </RuntimeProvider>
  );
}

/** Panels link into the Jobs router, so every render needs one. */
function render(ui: ReactElement) {
  return testingRender(ui, { wrapper: Wrapper });
}

describe('ExtensionPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtime = createTestRuntime();
    // A key an earlier test kept for its next click must not reach this one.
    announceAccountStateCleared();
    siteConfig.jobs = undefined;
    mockList.mockResolvedValue([]);
    mockWriteText.mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mockWriteText },
    });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('creates a scoped browser connection and shows its one-time key', async () => {
    mockCreate.mockResolvedValue({ token: 'ljx_once-only', device });
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Browser name'), {
      target: { value: 'Work Firefox' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('Work Firefox'));
    expect(await screen.findByDisplayValue('ljx_once-only')).toBeTruthy();
    expect(screen.getByText('Work Firefox')).toBeTruthy();
  });

  it('asks for the AI Apply scope when the panel sits in AI Apply setup', async () => {
    mockCreate.mockResolvedValue({ token: 'ljx_once-only', device });
    render(<ExtensionPanel aiApply />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Browser name'), {
      target: { value: 'Worker' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('Worker', { aiApply: true }));
  });

  it('never mints a connection key from an impersonated session', async () => {
    testingRender(
      <AuthContext.Provider value={{ impersonating: true } as AuthApi}>
        <MemoryRouter>
          <ExtensionPanel />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    const create = screen.getByRole('button', { name: 'Create connection key' });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(create.closest('form')!);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('keeps the current one-time key visible when creating a replacement fails', async () => {
    mockCreate
      .mockResolvedValueOnce({ token: 'ljx_still-valid', device })
      .mockRejectedValueOnce(new Error('Could not reach the service'));
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));
    expect(await screen.findByDisplayValue('ljx_still-valid')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Browser name'), {
      target: { value: 'Backup browser' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));

    expect(await screen.findByText('Could not reach the service')).toBeTruthy();
    expect(screen.getByDisplayValue('ljx_still-valid')).toBeTruthy();
  });

  it('accepts only HTTPS links hosted by the matching browser marketplace', () => {
    expect(
      trustedStoreHref(
        'Chrome',
        'https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig',
      ),
    ).toContain('chromewebstore.google.com');
    expect(
      trustedStoreHref('Chrome', 'http://chromewebstore.google.com/detail/linear-job/id'),
    ).toBeUndefined();
    expect(
      trustedStoreHref('Chrome', 'https://addons.mozilla.org/firefox/addon/linear-job/'),
    ).toBeUndefined();
    expect(trustedStoreHref('Firefox', 'https://example.com/linear-job')).toBeUndefined();
  });

  it('leaves marketplace installs unlisted for an unconfigured installation', async () => {
    expect(publishedExtensionStoreLinks()).toEqual([]);
    render(<ExtensionPanel />);
    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Install for Chrome/i })).toBeNull();
    expect(screen.getByText(/No install link is available for this browser/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'find jobs' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
  });

  it('publishes the marketplace listings an operator set in Site Config → Jobs', async () => {
    const edge = 'https://microsoftedge.microsoft.com/addons/detail/linear-job-companion/abc';
    siteConfig.jobs = {
      extensionStores: {
        chrome: DEFAULT_CHROME_EXTENSION_STORE_URL,
        edge,
        firefox: 'http://addons.mozilla.org/firefox/addon/x/',
      },
    };
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Install for Chrome/i }).getAttribute('href')).toBe(
      DEFAULT_CHROME_EXTENSION_STORE_URL,
    );
    expect(screen.getByRole('link', { name: /Install for Edge/i }).getAttribute('href')).toBe(edge);
    // Not https: refused rather than published.
    expect(screen.queryByRole('link', { name: /Install for Firefox/i })).toBeNull();
  });

  it('offers a Firefox listing the operator publishes instead of the fallback in Firefox', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0',
    );
    const firefox = 'https://addons.mozilla.org/firefox/addon/linear-job-companion/';
    siteConfig.jobs = { extensionStores: { chrome: DEFAULT_CHROME_EXTENSION_STORE_URL, firefox } };
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Install for Firefox/i }).getAttribute('href')).toBe(
      firefox,
    );
    expect(screen.queryByRole('note', { name: 'Apply without the Companion' })).toBeNull();
  });

  it('loads and revokes a connected browser', async () => {
    mockList.mockResolvedValue([device]);
    mockRevoke.mockResolvedValue(undefined);
    render(<ExtensionPanel />);

    expect(await screen.findByText('Work Firefox')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Work Firefox' }));
    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('device-1'));
    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
  });

  it('hides a one-time key when its browser is revoked', async () => {
    mockCreate.mockResolvedValue({ token: 'ljx_once-only', device });
    mockRevoke.mockResolvedValue(undefined);
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));
    expect(await screen.findByDisplayValue('ljx_once-only')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Work Firefox' }));

    await waitFor(() => expect(screen.queryByDisplayValue('ljx_once-only')).toBeNull());
  });

  it('gives one friendly retry when the device endpoint is unavailable', async () => {
    mockList
      .mockRejectedValueOnce(new Error('Request failed (404)'))
      .mockResolvedValueOnce([device]);
    render(<ExtensionPanel />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'We couldn’t load your connected browsers.',
    );
    expect(screen.queryByText(/Request failed|404/)).toBeNull();
    expect(screen.queryByText('No browsers connected yet.')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh connected browsers' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading connected browsers' }));
    expect(await screen.findByText('Work Firefox')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('keeps known browsers available when a refresh fails', async () => {
    mockList.mockResolvedValueOnce([device]).mockRejectedValueOnce(new Error('offline'));
    render(<ExtensionPanel />);
    await screen.findByText('Work Firefox');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connected browsers' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Showing the last available list.',
    );
    expect(screen.getByText('Work Firefox')).toBeTruthy();
    expect(screen.queryByText('offline')).toBeNull();
  });

  it('keeps copy feedback separate and clears it after a successful retry', async () => {
    mockCreate.mockResolvedValue({ token: 'ljx_once-only', device });
    mockWriteText.mockRejectedValueOnce(new Error('denied'));
    render(<ExtensionPanel />);

    expect(await screen.findByText('No browsers connected yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create connection key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy key' }));
    expect(
      await screen.findByText('Could not copy the key. Select and copy it manually.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy key' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(screen.queryByText('Could not copy the key. Select and copy it manually.')).toBeNull();
  });

  it('submits with the connection form and lets the user hide the one-time key', async () => {
    mockCreate.mockResolvedValue({ token: 'ljx_once-only', device });
    render(<ExtensionPanel />);

    const name = await screen.findByLabelText('Browser name');
    fireEvent.change(name, { target: { value: 'Keyboard Chrome' } });
    fireEvent.submit(name.closest('form')!);

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('Keyboard Chrome'));
    expect(await screen.findByDisplayValue('ljx_once-only')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide key' }));
    expect(screen.queryByDisplayValue('ljx_once-only')).toBeNull();
  });

  it('links to the public privacy and support pages', async () => {
    render(<ExtensionPanel />);

    // One short line says what it does; the feature chips are gone.
    expect(await screen.findByText(/Captures postings, checks ATS fit/)).toBeTruthy();
    const link = await screen.findByRole('link', { name: 'Privacy & permissions' });
    expect(link.getAttribute('href')).toBe('/jobs/legal/browser-extension-privacy');
    expect(screen.getByRole('link', { name: 'Extension support' }).getAttribute('href')).toBe(
      '/jobs/support/browser-extension',
    );
  });

  it('detects the installed Chrome extension via the same-origin bridge and pairs in 1 click', async () => {
    document.documentElement.dataset.linearJobCompanion = '0.5.0';
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      if (msg.type === 'ping') {
        window.postMessage(
          {
            source: 'linearbits-extension',
            channel: 'linear-job-companion',
            requestId: msg.requestId,
            type: 'pong',
            ok: true,
            data: { installed: true, version: '0.5.0', connected: false },
          },
          window.location.origin,
        );
      } else if (msg.type === 'pair') {
        window.postMessage(
          {
            source: 'linearbits-extension',
            channel: 'linear-job-companion',
            requestId: msg.requestId,
            type: 'paired',
            ok: true,
            data: {
              installed: true,
              version: '0.5.0',
              connected: true,
              applyInboxAddress: 'alex@careers.linearbits.com',
            },
          },
          window.location.origin,
        );
      }
    };
    window.addEventListener('message', onMessage);
    mockCreate.mockResolvedValue({
      token: 'ljx_one-click-token',
      device: { ...device, name: 'This Chrome' },
    });

    try {
      render(<ExtensionPanel />);
      const pairBtn = await screen.findByRole('button', { name: /Connect this browser/i });
      fireEvent.click(pairBtn);

      await waitFor(() => expect(mockCreate).toHaveBeenCalledWith('This Chrome'));
      expect(await screen.findByText(/This browser is now connected to Linear Jobs/i)).toBeTruthy();
      expect(await screen.findByRole('button', { name: /Open Side Panel/i })).toBeTruthy();
      expect(screen.queryByDisplayValue('ljx_one-click-token')).toBeNull();
    } finally {
      window.removeEventListener('message', onMessage);
      delete document.documentElement.dataset.linearJobCompanion;
    }
  });
  it('revokes the new connection key when automatic pairing fails', async () => {
    document.documentElement.dataset.linearJobCompanion = '0.5.0';
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      const reply = (body: Record<string, unknown>) =>
        window.postMessage(
          {
            source: 'linearbits-extension',
            channel: 'linear-job-companion',
            requestId: msg.requestId,
            ...body,
          },
          window.location.origin,
        );
      if (msg.type === 'ping') {
        reply({ type: 'pong', ok: true, data: { installed: true, version: '0.5.0' } });
      } else if (msg.type === 'pair') {
        reply({ type: 'paired', ok: false, error: 'Pairing was refused' });
      }
    };
    window.addEventListener('message', onMessage);
    mockCreate.mockResolvedValue({
      token: 'ljx_lost-token',
      device: { ...device, id: 'device-orphan', name: 'Orphan Chrome' },
    });
    mockRevoke.mockResolvedValue(undefined);

    try {
      render(<ExtensionPanel />);
      fireEvent.click(await screen.findByRole('button', { name: /Connect this browser/i }));

      expect(await screen.findByText('Pairing was refused')).toBeTruthy();
      await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('device-orphan'));
      expect(screen.queryByText('Orphan Chrome')).toBeNull();
    } finally {
      window.removeEventListener('message', onMessage);
      delete document.documentElement.dataset.linearJobCompanion;
    }
  });

  it('keeps the new key for the next click when the extension does not answer the pairing in time', async () => {
    document.documentElement.dataset.linearJobCompanion = '0.5.0';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      // `pair` gets no answer in time: the extension is still checking the key with the API.
      if (msg.type !== 'ping') return;
      window.postMessage(
        {
          source: 'linearbits-extension',
          channel: 'linear-job-companion',
          requestId: msg.requestId,
          type: 'pong',
          ok: true,
          data: { installed: true, version: '0.5.0' },
        },
        window.location.origin,
      );
    };
    window.addEventListener('message', onMessage);
    mockCreate.mockResolvedValue({
      token: 'ljx_slow-pair',
      device: { ...device, id: 'device-slow', name: 'Slow Chrome' },
    });

    try {
      const posted = vi.spyOn(window, 'postMessage');
      render(<ExtensionPanel />);
      fireEvent.click(await screen.findByRole('button', { name: /Connect this browser/i }));
      await waitFor(() => expect(mockCreate).toHaveBeenCalled());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      expect(
        await screen.findByText(
          'Chrome did not answer in time. Click again to finish connecting it.',
        ),
      ).toBeTruthy();
      expect(screen.getByText('Slow Chrome')).toBeTruthy();
      expect(mockRevoke).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: /Connect this browser/i }));
      await waitFor(() =>
        expect(
          posted.mock.calls.filter(([msg]) => (msg as { type?: string }).type === 'pair'),
        ).toHaveLength(2),
      );
      const tokens = posted.mock.calls
        .map(([msg]) => msg as { type?: string; payload?: { token?: string } })
        .filter((msg) => msg.type === 'pair')
        .map((msg) => msg.payload?.token);
      expect(tokens).toEqual(['ljx_slow-pair', 'ljx_slow-pair']);
      expect(mockCreate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      window.removeEventListener('message', onMessage);
      delete document.documentElement.dataset.linearJobCompanion;
    }
  });

  it('drops the kept key when its browser is revoked, so the next connect makes a fresh one', async () => {
    document.documentElement.dataset.linearJobCompanion = '0.5.0';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      if (msg.type !== 'ping') return;
      window.postMessage(
        {
          source: 'linearbits-extension',
          channel: 'linear-job-companion',
          requestId: msg.requestId,
          type: 'pong',
          ok: true,
          data: { installed: true, version: '0.5.0' },
        },
        window.location.origin,
      );
    };
    window.addEventListener('message', onMessage);
    mockCreate
      .mockResolvedValueOnce({
        token: 'ljx_revoked',
        device: { ...device, id: 'device-held', name: 'Held Chrome' },
      })
      .mockResolvedValueOnce({
        token: 'ljx_fresh',
        device: { ...device, id: 'device-fresh', name: 'Fresh Chrome' },
      });
    mockRevoke.mockResolvedValue(undefined);

    try {
      const posted = vi.spyOn(window, 'postMessage');
      render(<ExtensionPanel />);
      fireEvent.click(await screen.findByRole('button', { name: /Connect this browser/i }));
      await waitFor(() => expect(mockCreate).toHaveBeenCalled());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Revoke Held Chrome' }));
      await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('device-held'));
      await waitFor(() => expect(screen.queryByText('Held Chrome')).toBeNull());

      fireEvent.click(screen.getByRole('button', { name: /Connect this browser/i }));
      await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(
          posted.mock.calls
            .map(([msg]) => msg as { type?: string; payload?: { token?: string } })
            .filter((msg) => msg.type === 'pair')
            .map((msg) => msg.payload?.token),
        ).toEqual(['ljx_revoked', 'ljx_fresh']),
      );
    } finally {
      vi.useRealTimers();
      window.removeEventListener('message', onMessage);
      delete document.documentElement.dataset.linearJobCompanion;
    }
  });

  it.each([
    ['a Companion that shares its week', true],
    ['an older Companion without capabilities', false],
  ])('shows the Companion week only for %s', async (_label, modern) => {
    document.documentElement.dataset.linearJobCompanion = modern ? '0.7.0' : '0.6.0';
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      if (msg.type !== 'ping') return;
      window.postMessage(
        {
          source: 'linearbits-extension',
          channel: 'linear-job-companion',
          requestId: msg.requestId,
          type: 'pong',
          ok: true,
          data: {
            installed: true,
            version: modern ? '0.7.0' : '0.6.0',
            connected: true,
            ...(modern
              ? {
                  capabilities: ['openJob', 'companionStats', 'themeSync'],
                  companion: {
                    weekApplied: 4,
                    weeklyGoal: 10,
                    appliedToday: 0,
                    streak: 3,
                    followUpsDue: 2,
                    snippets: 1,
                    outbox: 0,
                  },
                }
              : {}),
          },
        },
        window.location.origin,
      );
    };
    window.addEventListener('message', onMessage);

    try {
      render(<ExtensionPanel />);
      expect(await screen.findByText('Companion active in this browser')).toBeTruthy();
      if (modern) {
        const week = await screen.findByRole('group', { name: 'Companion week' });
        expect(week.textContent).toContain('4 of 10 this week');
        expect(week.textContent).toContain('3-day streak');
        expect(week.textContent).toContain('2 follow-ups due');
      } else {
        expect(screen.queryByRole('group', { name: 'Companion week' })).toBeNull();
      }
    } finally {
      window.removeEventListener('message', onMessage);
      delete document.documentElement.dataset.linearJobCompanion;
    }
  });
});
