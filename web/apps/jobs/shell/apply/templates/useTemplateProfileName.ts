import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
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
  const { queryClient } = useAppRuntime();
  const enabled = signedIn && !impersonating;
  const { data } = useQuery(
    {
      queryKey: ['jobs', 'apply', 'template-profile-name'],
      enabled,
      staleTime: 0,
      queryFn: async () => {
        try {
          const profile = await getApplicantProfile();
          return profile?.fullName ? profile.fullName.trim() : '';
        } catch {
          return '';
        }
      },
    },
    queryClient,
  );
  return enabled ? (data ?? '') : '';
}
