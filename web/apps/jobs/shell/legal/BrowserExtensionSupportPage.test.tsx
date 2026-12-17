/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHROME_EXTENSION_STORE_URL } from '@jobs/shell/hub/shared/extensionStoreLinks';
import { BrowserExtensionSupportPage } from './BrowserExtensionSupportPage';

describe('BrowserExtensionSupportPage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('names the matching Edge store when Chrome and Edge listings are published', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/131.0 Safari/537.36 Edg/131.0');
    const edge = 'https://microsoftedge.microsoft.com/addons/detail/linear-job-companion/abc';
    vi.stubEnv('VITE_JOB_EXTENSION_CHROME_URL', DEFAULT_CHROME_EXTENSION_STORE_URL);
    vi.stubEnv('VITE_JOB_EXTENSION_EDGE_URL', edge);
    render(<BrowserExtensionSupportPage />);
    const install = screen.getByRole('link', { name: 'Install from Microsoft Edge Add-ons' });
    expect(install.getAttribute('href')).toBe(edge);
    expect(screen.queryByText(/Chrome Web Store/)).toBeNull();
  });

  it('publishes actionable connection, queue, permission, and contact help', () => {
    vi.stubEnv('VITE_JOB_EXTENSION_CHROME_URL', DEFAULT_CHROME_EXTENSION_STORE_URL);
    // Rendered with no router: the public page lives outside the Jobs app.
    render(<BrowserExtensionSupportPage />);

    // The home link is provided by the app's global public header now, not the
    // page itself (removed the double-header / duplicate "home" link).
    expect(screen.getByRole('heading', { name: 'Browser extension support' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Connect or reconnect' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Recover queued updates' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Manage site access' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Review smart capture' })).toBeTruthy();
    expect(screen.getByText(/Never include your connection key/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'support@linearbits.com' }).getAttribute('href')).toBe(
      'mailto:support@linearbits.com',
    );
    // Accent as text is deepened toward the ink (4.5:1), mixed in oklab, never oklch.
    const mail = screen.getByRole('link', { name: 'support@linearbits.com' }).className;
    expect(mail).toContain('color-mix(in_oklab,var(--accent)');
    expect(mail).not.toContain('oklch');
    // The setup path names today's pages.
    expect(screen.getByText(/AI Apply → Setup/)).toBeTruthy();
    expect(screen.queryByText(/Auto-apply/)).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Install from Chrome Web Store' }).getAttribute('href'),
    ).toBe(DEFAULT_CHROME_EXTENSION_STORE_URL);
    expect(
      screen.getByRole('link', { name: 'Manage browser connections' }).getAttribute('href'),
    ).toBe('/jobs/apply/ai?view=setup#extension');
    expect(screen.getByRole('link', { name: 'Privacy & permissions' }).getAttribute('href')).toBe(
      '/jobs/legal/browser-extension-privacy',
    );
  });
});
