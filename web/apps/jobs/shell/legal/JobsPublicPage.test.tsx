/**
 * @vitest-environment happy-dom
 */
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { pushAppUrl } from '@/lib/navigation/appRoute';
import { JobsPublicPage } from './JobsPublicPage';

vi.mock('@jobs/shell/resumes/share/PublicResumePage', () => ({
  PublicResumeView: ({ preview }: { preview: boolean }) => (preview ? 'Preview' : 'Shared résumé'),
}));

describe('JobsPublicPage', () => {
  it('serves each public extension page without a router or the Jobs app', () => {
    const { unmount } = render(<JobsPublicPage subpath="/support/browser-extension" />);
    expect(screen.getByRole('heading', { name: 'Browser extension support' })).toBeTruthy();
    unmount();
    render(<JobsPublicPage subpath="/legal/browser-extension-privacy" />);
    expect(screen.getByRole('heading', { name: 'Browser extension privacy policy' })).toBeTruthy();
  });

  it('updates preview mode when navigation keeps the same résumé link', () => {
    const path = '/jobs/r/abc123def4';
    const original = window.location.href;
    window.history.replaceState(null, '', `${path}?preview=1`);
    try {
      render(<JobsPublicPage subpath="/r/abc123def4" />);
      expect(screen.getByText('Preview')).toBeTruthy();

      act(() => pushAppUrl(path));

      expect(screen.getByText('Shared résumé')).toBeTruthy();
    } finally {
      window.history.replaceState(null, '', original);
    }
  });
});
