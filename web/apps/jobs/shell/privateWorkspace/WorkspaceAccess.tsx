import { useEffect, useState } from 'react';
import { LockKeyholeIcon } from 'lucide-react';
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
  const identity = useWorkspaceIdentity();
  const [state, setState] = useState<{ identity: string; available: boolean } | null>(null);
  useEffect(() => {
    setState(null);
    if (!identity) return;
    const request = new AbortController();
    checkAccess(request.signal)
      .then((data) => {
        if (!request.signal.aborted) {
          setState({ identity, available: data?.available === true });
        }
      })
      .catch(() => {
        if (!request.signal.aborted) setState({ identity, available: false });
      });
    return () => request.abort();
  }, [identity]);
  if (!identity) return 'hidden';
  if (state?.identity !== identity) return 'loading';
  return state.available ? 'available' : 'hidden';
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
