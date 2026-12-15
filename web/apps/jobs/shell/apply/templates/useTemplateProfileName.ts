import { useEffect, useState } from 'react';
import { useAuth } from '@/platform/session/authContext';
import { getApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';

/**
 * The applicant profile's full name, to sign drafts. Empty for guests, on
 * failure, and while impersonating: staff never load a member's private profile.
 */
export function useTemplateProfileName(): string {
  const signedIn = useSignedIn();
  const { impersonating } = useAuth();
  const [name, setName] = useState('');
  useEffect(() => {
    if (!signedIn || impersonating) return;
    let alive = true;
    void getApplicantProfile()
      .then((profile) => {
        if (alive && profile?.fullName) setName(profile.fullName.trim());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [signedIn, impersonating]);
  return name;
}
