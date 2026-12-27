/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const auth = { impersonating: false };
const getApplicantProfile = vi.fn();

vi.mock('@/platform/session/authContext', () => ({ useAuthOptional: () => auth }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplicantProfile: () => getApplicantProfile(),
}));

import { useTemplateProfile } from './useTemplateProfile';
import { useTemplateProfileName } from './useTemplateProfileName';
import { EMPTY_PROFILE, profileValues } from './writingContext';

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

  it('fills the writer’s own facts, and only the ones the profile has', async () => {
    getApplicantProfile.mockResolvedValue({
      fullName: 'Sam Lee',
      phone: ' ',
      githubUrl: 'https://github.com/sam',
      noticePeriod: '1 month',
      salaryExpectation: '$90,000',
    });
    const { result } = renderHook(() => useTemplateProfile());
    await waitFor(() => expect(result.current.noticePeriod).toBe('1 month'));
    // The salary is kept apart: it is offered as an answer, never written in.
    expect(profileValues(result.current)).toEqual({
      myName: 'Sam Lee',
      my_portfolio: 'https://github.com/sam',
      notice_period: '1 month',
    });
  });

  it('signs nothing when the profile cannot be read', async () => {
    getApplicantProfile.mockRejectedValue(new Error('Request failed (500)'));
    const { result } = renderHook(() => useTemplateProfile());
    await waitFor(() => expect(getApplicantProfile).toHaveBeenCalled());
    expect(result.current).toEqual(EMPTY_PROFILE);
  });

  it('never loads the member profile while staff impersonate', () => {
    auth.impersonating = true;
    const { result } = renderHook(() => useTemplateProfileName());
    expect(result.current).toBe('');
    expect(getApplicantProfile).not.toHaveBeenCalled();
  });
});
