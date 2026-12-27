import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuthOptional } from '@/platform/session/authContext';
import { getApplicantProfile } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { EMPTY_PROFILE, type WriterProfile } from './writingContext';

const text = (value: string | null | undefined) => value?.trim() ?? '';

/**
 * The writer's own facts, to sign and fill drafts. Empty for guests, on failure,
 * and while impersonating: staff never load a member's private profile.
 */
export function useTemplateProfile(): WriterProfile {
  const signedIn = useSignedIn();
  const impersonating = useAuthOptional()?.impersonating ?? false;
  const { queryClient } = useAppRuntime();
  const enabled = signedIn && !impersonating;
  const { data } = useQuery(
    {
      queryKey: ['jobs', 'apply', 'template-profile'],
      enabled,
      staleTime: 0,
      queryFn: async (): Promise<WriterProfile> => {
        try {
          const profile = await getApplicantProfile();
          if (!profile) return EMPTY_PROFILE;
          return {
            name: text(profile.fullName),
            email: text(profile.email),
            phone: text(profile.phone),
            location: text(profile.location),
            linkedin: text(profile.linkedinUrl),
            portfolio: text(profile.portfolioUrl) || text(profile.githubUrl),
            noticePeriod: text(profile.noticePeriod),
            salary: text(profile.salaryExpectation),
          };
        } catch {
          return EMPTY_PROFILE;
        }
      },
    },
    queryClient,
  );
  return useMemo(() => (enabled ? (data ?? EMPTY_PROFILE) : EMPTY_PROFILE), [data, enabled]);
}
