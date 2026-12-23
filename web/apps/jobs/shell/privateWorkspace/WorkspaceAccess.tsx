import { useQuery } from '@tanstack/react-query';
import { LockKeyholeIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { useAuthOptional } from '@/platform/session/authContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { MenuItem } from '@jobs/shell/hub/shared/JobsCondense';
import { checkAccess } from './workspaceApi';

// Local eligibility only suppresses requests. The server decides whether the
// verified account may see the link and authorizes every read independently.
export function useWorkspaceIdentity() {
  const auth = useAuthOptional();
  const profile = auth?.profile;
  if (
    !auth?.configured ||
    auth.loading ||
    auth.authUnavailable ||
    !auth.userId ||
    auth.isAnonymous ||
    auth.impersonating ||
    profile?.id !== auth.userId ||
    profile.account_status === 'suspended' ||
    !profile.email_verified_at
  )
    return null;
  const admin = profile.admin_role
    ? ['owner', 'admin'].includes(profile.admin_role)
    : profile.is_admin;
  return admin
    ? JSON.stringify([auth.identityEpoch, auth.userId, profile.email, profile.admin_role])
    : null;
}

export function usePrivateWorkspaceAccessState(): 'hidden' | 'loading' | 'available' {
  const { queryClient } = useAppRuntime();
  const identity = useWorkspaceIdentity();
  const accessQuery = useQuery(
    {
      queryKey: ['jobs', 'privateWorkspaceAccess', identity],
      enabled: Boolean(identity),
      staleTime: 0,
      gcTime: 0,
      queryFn: async ({ signal }) => (await checkAccess(signal))?.available === true,
    },
    queryClient,
  );
  if (!identity) return 'hidden';
  if (accessQuery.isPending) return 'loading';
  return accessQuery.data === true ? 'available' : 'hidden';
}

export function usePrivateWorkspaceAvailable(): boolean {
  return usePrivateWorkspaceAccessState() === 'available';
}

export function WorkspaceLink({ close }: { close: () => void }) {
  if (!usePrivateWorkspaceAvailable()) return null;
  return (
    <MenuItem
      label="Private workspace"
      icon={LockKeyholeIcon}
      to={JOBS_PATHS.privateWorkspace}
      close={close}
    />
  );
}
