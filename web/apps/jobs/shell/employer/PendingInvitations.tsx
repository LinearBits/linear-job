import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Button } from '@linearbits/shared/ui/formControls';
import {
  acceptEmployerInvitation,
  declineEmployerInvitation,
  listEmployerInvitations,
  type EmployerInvitation,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import { useJobsPrivateSurface } from '@jobs/hooks/useJobsPrivateSurface';
import { ROLE_LABELS } from './employerSettingsHelpers';
import { EmployerPanel, InlineAlert, compactError, formatEmployerDate } from './employerUi';

/**
 * Hiring-team invitations waiting for the signed-in account. Nobody joins a
 * team until they accept; an impersonated session cannot answer for them, so
 * the card stays out of it.
 */
export function PendingInvitations({
  onAccepted,
  className,
}: {
  onAccepted: (organization: EmployerOrganization) => void;
  className?: string;
}) {
  const { queryClient } = useAppRuntime();
  const { hidden } = useJobsPrivateSurface();
  const invitationsQuery = useQuery(
    {
      queryKey: ['jobs', 'employerInvitations'],
      enabled: !hidden,
      staleTime: 0,
      queryFn: () => listEmployerInvitations(),
    },
    queryClient,
  );
  const invitations = hidden ? [] : (invitationsQuery.data ?? []);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const answer = useCallback(
    async (invitation: EmployerInvitation, accept: boolean) => {
      setBusyId(invitation.id);
      setError('');
      try {
        if (accept) onAccepted(await acceptEmployerInvitation(invitation.id));
        else await declineEmployerInvitation(invitation.id);
        queryClient.setQueryData<EmployerInvitation[]>(['jobs', 'employerInvitations'], (current) =>
          (current ?? []).filter((item) => item.id !== invitation.id),
        );
      } catch (nextError) {
        setError(compactError(nextError));
      } finally {
        setBusyId('');
      }
    },
    [onAccepted, queryClient],
  );

  if (hidden || !invitations.length) return null;
  return (
    <EmployerPanel
      className={className ?? ''}
      title={invitations.length === 1 ? 'Team invitation' : 'Team invitations'}
      description="Accept to join the company's hiring team."
    >
      <ul className="divide-y divide-[var(--jobs-hairline)]">
        {invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{invitation.organizationName}</p>
              <p className="truncate text-[length:var(--fs-xs)] text-ink3">
                {ROLE_LABELS[invitation.role] ?? invitation.role}
                {invitation.invitedBy ? ` · invited by ${invitation.invitedBy}` : ''}
                {` · ${formatEmployerDate(invitation.invitedAt)}`}
              </p>
            </div>
            <Button
              size="xs"
              variant="quiet"
              disabled={busyId !== ''}
              onClick={() => void answer(invitation, false)}
            >
              Decline
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={busyId !== ''}
              onClick={() => void answer(invitation, true)}
            >
              Accept
            </Button>
          </li>
        ))}
      </ul>
      {error ? (
        <div className="px-3.5 pb-2.5">
          <InlineAlert>{error}</InlineAlert>
        </div>
      ) : null}
    </EmployerPanel>
  );
}
