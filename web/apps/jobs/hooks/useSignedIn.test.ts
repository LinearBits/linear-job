/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';

const mockUseAuth = vi.fn();
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => mockUseAuth(),
}));

import { useSignedIn } from './useSignedIn';

describe('useSignedIn', () => {
  it('is false for anonymous guests even when a guest profile id exists', () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      userId: 'guest-1',
      isAnonymous: true,
    });
    expect(useSignedIn()).toBe(false);
  });

  it('is true only for a configured, loaded, non-anonymous session', () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: false,
      userId: 'user-1',
      isAnonymous: false,
    });
    expect(useSignedIn()).toBe(true);
  });

  it('is false while auth is still loading', () => {
    mockUseAuth.mockReturnValue({
      configured: true,
      loading: true,
      userId: 'user-1',
      isAnonymous: false,
    });
    expect(useSignedIn()).toBe(false);
  });
});
