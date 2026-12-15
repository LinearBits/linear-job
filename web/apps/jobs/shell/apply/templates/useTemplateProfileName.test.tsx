/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const auth = { impersonating: false };
const getApplicantProfile = vi.fn();

vi.mock('@/platform/session/authContext', () => ({ useAuth: () => auth }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplicantProfile: () => getApplicantProfile(),
}));

import { useTemplateProfileName } from './useTemplateProfileName';

afterEach(() => {
  auth.impersonating = false;
  getApplicantProfile.mockReset();
});

describe('useTemplateProfileName', () => {
  it('signs drafts with the applicant profile name', async () => {
    getApplicantProfile.mockResolvedValue({ fullName: '  Sam Lee ' });
    const { result } = renderHook(() => useTemplateProfileName());
    await waitFor(() => expect(result.current).toBe('Sam Lee'));
  });

  it('never loads the member profile while staff impersonate', () => {
    auth.impersonating = true;
    const { result } = renderHook(() => useTemplateProfileName());
    expect(result.current).toBe('');
    expect(getApplicantProfile).not.toHaveBeenCalled();
  });
});
