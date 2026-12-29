/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getAdminSiteConfig, putAdminSiteConfig } from '@linearbits/shared/api/adminUsersApi';
import type { Profile } from '@linearbits/shared/api/types';
import { JobsSettingsPanel, storeUrlError } from './JobsSettingsPanel';
import { TestJobsAdminHostProvider } from './testHost.testSupport';
import type { JobsHealth } from './useJobsHealth';

const authState = {
  profile: {
    id: 'owner-1',
    email: 'admin@linearbits.com',
    is_admin: true,
    admin_role: 'owner',
  } as Record<string, unknown>,
};
vi.mock('@linearbits/shared/api/adminUsersApi', () => ({
  getAdminSiteConfig: vi.fn(),
  putAdminSiteConfig: vi.fn(),
}));
const refreshSiteConfig = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/platform/config/siteConfigContext', () => ({
  useSiteConfig: () => ({ refresh: refreshSiteConfig }),
}));

const health: JobsHealth = {
  kpis: null,
  loading: false,
  error: '',
  refresh: () => {},
};

function renderPanel(onOpenTab = vi.fn()) {
  render(
    <TestJobsAdminHostProvider profile={authState.profile as unknown as Profile}>
      <JobsSettingsPanel health={health} onOpenTab={onOpenTab} />
    </TestJobsAdminHostProvider>,
  );
  return onOpenTab;
}

beforeEach(() => {
  authState.profile = {
    id: 'owner-1',
    email: 'admin@linearbits.com',
    is_admin: true,
    admin_role: 'owner',
  };
  vi.mocked(getAdminSiteConfig).mockResolvedValue({
    jobs: { extensionStores: {} },
    configVersion: 'v1',
  } as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('storeUrlError', () => {
  it('accepts an empty listing or one on the store’s own marketplace', () => {
    expect(storeUrlError('chrome', '')).toBe('');
    expect(
      storeUrlError('chrome', 'https://chromewebstore.google.com/detail/job-companion/abc'),
    ).toBe('');
  });

  it('refuses another host or plain http', () => {
    expect(storeUrlError('edge', 'https://chromewebstore.google.com/detail/x')).toMatch(
      /microsoftedge\.microsoft\.com/,
    );
    expect(storeUrlError('firefox', 'http://addons.mozilla.org/x')).toMatch(/https/);
  });
});

describe('JobsSettingsPanel', () => {
  it('saves the Jobs block with the loaded config version', async () => {
    vi.mocked(putAdminSiteConfig).mockResolvedValue({
      ok: true,
      data: {
        jobs: {
          extensionStores: {
            chrome: 'https://chromewebstore.google.com/detail/job-companion/abc',
          },
        },
        configVersion: 'v2',
      },
    } as never);
    renderPanel();

    const input = await screen.findByLabelText('Chrome listing');
    expect(screen.queryByRole('region', { name: 'Featured roles on Jobs Home' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Job board defaults' })).toBeNull();
    fireEvent.change(input, {
      target: { value: 'https://chromewebstore.google.com/detail/job-companion/abc' },
    });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    await waitFor(() => expect(putAdminSiteConfig).toHaveBeenCalledTimes(1));
    expect(vi.mocked(putAdminSiteConfig).mock.calls[0]?.[0]).toEqual({
      jobs: {
        extensionStores: {
          chrome: 'https://chromewebstore.google.com/detail/job-companion/abc',
          edge: '',
          firefox: '',
          safari: '',
        },
      },
      expectedVersion: 'v1',
    });
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
    expect(refreshSiteConfig).toHaveBeenCalled();
  });

  it('holds the save when a listing is off its marketplace', async () => {
    renderPanel();
    const input = await screen.findByLabelText('Edge listing');
    fireEvent.change(input, { target: { value: 'https://example.com/extension' } });
    expect(screen.getByText(/microsoftedge\.microsoft\.com/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Save settings' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('reports a conflict instead of overwriting another save', async () => {
    vi.mocked(putAdminSiteConfig).mockResolvedValue({
      ok: false,
      status: 409,
      error: 'conflict',
    } as never);
    renderPanel();
    const input = await screen.findByLabelText('Chrome listing');
    fireEvent.change(input, {
      target: { value: 'https://chromewebstore.google.com/detail/job-companion/abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('is view-only without Site Config manage', async () => {
    authState.profile = {
      id: 'admin-2',
      email: 'ops@linearbits.com',
      is_admin: true,
      admin_role: 'admin',
      admin_modules: { config: 'view' },
    };
    renderPanel();
    expect(await screen.findByText('You can view these settings')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Save settings' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('opens extension and AI settings from module configuration', async () => {
    const onOpenTab = renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /Manage extension connections/ }));
    fireEvent.click(screen.getByRole('button', { name: /AI providers and apply pacing/ }));
    expect(onOpenTab).toHaveBeenCalledWith('extension');
    expect(onOpenTab).toHaveBeenCalledWith('ai');
  });
});
