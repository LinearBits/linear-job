/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHROME_EXTENSION_STORE_URL } from '@jobs/shell/hub/shared/extensionStoreLinks';
import { BrowserExtensionPrivacyPage } from './BrowserExtensionPrivacyPage';

describe('BrowserExtensionPrivacyPage', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });
  it('publishes the extension data, security, and control disclosures', () => {
    vi.stubEnv('VITE_JOB_EXTENSION_CHROME_URL', DEFAULT_CHROME_EXTENSION_STORE_URL);
    // Rendered with no router: the public page lives outside the Jobs app.
    render(<BrowserExtensionPrivacyPage />);

    // The home link is provided by the app's global public header now, not the
    // page itself (removed the double-header / duplicate "home" link).
    expect(screen.getByRole('heading', { name: 'Browser extension privacy policy' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Data the extension handles' })).toBeTruthy();
    expect(screen.getByText(/locally inferred job signals/i)).toBeTruthy();
    expect(screen.getByText(/five recent sanitized job summaries/i)).toBeTruthy();
    expect(screen.getByText(/never submit a form/i)).toBeTruthy();
    expect(screen.getByText(/revoke a browser connection/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'support@linearbits.com' }).getAttribute('href')).toBe(
      'mailto:support@linearbits.com',
    );
    expect(screen.getByRole('link', { name: 'support@linearbits.com' }).className).toContain(
      'color-mix(in_oklab,var(--accent)',
    );
    expect(screen.getByRole('link', { name: 'Chrome Web Store' }).getAttribute('href')).toBe(
      DEFAULT_CHROME_EXTENSION_STORE_URL,
    );
    expect(
      screen.getByRole('link', { name: 'Manage browser connections' }).getAttribute('href'),
    ).toBe('/jobs/apply/ai?view=setup#extension');
  });

  it('matches the extension policy on encryption, proof screenshots, tab import and change events', () => {
    render(<BrowserExtensionPrivacyPage />);

    expect(screen.getByText('December 15, 2026').getAttribute('datetime')).toBe('2026-12-15');
    expect(screen.getByRole('heading', { name: 'AI Apply (optional)' })).toBeTruthy();
    expect(screen.getByText(/encrypted with AES-GCM/i).textContent).toMatch(/non-extractable/);
    expect(screen.getByText(/single-use pairing code/i)).toBeTruthy();
    expect(screen.getByText(/extension version and build type/i)).toBeTruthy();
    expect(screen.getByText(/proof screenshots \(off by default\)/i).textContent).toMatch(
      /visible tab of the focused window/,
    );
    expect(screen.getByText(/requests access to all sites/i)).toBeTruthy();
    const storage = screen.getByText(
      /title and site name \(not the address\) of up to 20 open tabs/i,
    );
    expect(storage.textContent).toMatch(/which of your applications changed, by ID only/);
  });
});
