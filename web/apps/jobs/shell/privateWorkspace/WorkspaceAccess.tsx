import { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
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

export function WorkspaceLink({ close }: { close: () => void }) {
  const identity = useWorkspaceIdentity();
  const [allowed, setAllowed] = useState<string | null>(null);
  useEffect(() => {
    setAllowed(null);
    if (!identity) return;
    const request = new AbortController();
    checkAccess(request.signal)
      .then((data) => {
        if (!request.signal.aborted && data?.available === true) setAllowed(identity);
      })
      .catch(() => {
        /* Hide the link if the server cannot confirm access. */
      });
    return () => request.abort();
  }, [identity]);

  if (!identity || allowed !== identity) return null;
  return (
    <MenuItem
      label="Private workspace"
      icon={LockKeyhole}
      to={JOBS_PATHS.privateWorkspace}
      close={close}
    />
  );
}
