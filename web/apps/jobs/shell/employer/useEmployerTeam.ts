import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import {
  EMPLOYER_ROLES,
  inviteEmployerMember,
  listEmployerMembers,
  removeEmployerMember,
  resendEmployerInvite,
  updateEmployerMember,
  type EmployerMembership,
  type EmployerOrganization,
  type EmployerRole,
} from '@jobs/platform/api/employerApi';
import { compactError } from './employerUi';
import { inviteNotice, type InviteNotice } from './teamInvites';
import { ROLE_LABELS } from './employerSettingsHelpers';

export function useEmployerTeam({
  organization,
  selfProfileId,
  saving,
  setSaving,
  setError,
  setSuccess,
  focusSuccessRef,
}: {
  organization: EmployerOrganization;
  selfProfileId: string | null;
  saving: string;
  setSaving: (value: string) => void;
  setError: (value: string) => void;
  setSuccess: (value: string) => void;
  focusSuccessRef: MutableRefObject<boolean>;
}) {
  const [members, setMembers] = useState<EmployerMembership[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersRefreshing, setMembersRefreshing] = useState(false);
  const [membersLoadError, setMembersLoadError] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<EmployerRole>('recruiter');
  // An invitation that was saved but not emailed stays in the Team panel.
  const [inviteWarning, setInviteWarning] = useState('');
  const membersRequestRef = useRef(0);
  // After the first load, live refreshes keep the team and toggles on screen and enabled.
  const membersLoadedRef = useRef(false);
  const actionInFlightRef = useRef(false);
  const savingRef = useRef(saving);
  savingRef.current = saving;

  const isSelf = (member: EmployerMembership) =>
    Boolean(selfProfileId && member.profileId && member.profileId === selfProfileId);

  const loadMembers = useCallback(async () => {
    const requestId = ++membersRequestRef.current;
    if (membersLoadedRef.current) setMembersRefreshing(true);
    else setMembersLoading(true);
    setMembersLoadError('');
    try {
      const next = await listEmployerMembers(organization.id);
      if (requestId === membersRequestRef.current) {
        setMembers(next);
        membersLoadedRef.current = true;
      }
    } catch (nextError) {
      if (requestId === membersRequestRef.current) {
        setMembersLoadError(compactError(nextError));
      }
    } finally {
      if (requestId === membersRequestRef.current) {
        setMembersLoading(false);
        setMembersRefreshing(false);
      }
    }
  }, [organization.id]);

  function showInviteNotice(notice: InviteNotice) {
    if (notice.tone === 'warn') setInviteWarning(notice.text);
    else setSuccess(notice.text);
  }

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!inviteEmail.trim() || saving || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    savingRef.current = 'invite';
    setSaving('invite');
    setError('');
    setSuccess('');
    setInviteWarning('');
    try {
      const result = await inviteEmployerMember(organization.id, {
        email: inviteEmail.trim().toLowerCase(),
        role: inviteRole,
      });
      const { member } = result;
      setMembers((current) => [...current.filter((item) => item.id !== member.id), member]);
      setInviteEmail('');
      showInviteNotice(inviteNotice(result, ROLE_LABELS[member.role], 'invite'));
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      actionInFlightRef.current = false;
      savingRef.current = '';
      setSaving('');
    }
  }

  async function resendInvite(member: EmployerMembership) {
    if (saving || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    savingRef.current = `member:${member.id}`;
    setSaving(`member:${member.id}`);
    setError('');
    setSuccess('');
    setInviteWarning('');
    try {
      const result = await resendEmployerInvite(organization.id, member.id);
      setMembers((current) =>
        current.map((item) => (item.id === member.id ? result.member : item)),
      );
      const notice = inviteNotice(result, ROLE_LABELS[result.member.role], 'resend');
      // Resend stays focused on its row; the status still announces the outcome.
      if (notice.tone === 'success') focusSuccessRef.current = false;
      showInviteNotice(notice);
    } catch (nextError) {
      setInviteWarning(compactError(nextError));
    } finally {
      actionInFlightRef.current = false;
      savingRef.current = '';
      setSaving('');
    }
  }

  async function changeRole(member: EmployerMembership, role: EmployerRole) {
    if (saving || actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    let started = false;
    try {
      // Demoting yourself takes effect at once and can lock you out of this page.
      if (
        isSelf(member) &&
        role !== 'admin' &&
        !(await requestConfirm({
          title: `Change your own role to ${ROLE_LABELS[role]}?`,
          body: `Change your own role to ${ROLE_LABELS[role]}? You lose team and company settings until an owner or admin changes it back.`,
          confirmLabel: 'Change role',
        }))
      ) {
        return;
      }
      if (savingRef.current) return;
      started = true;
      savingRef.current = `member:${member.id}`;
      setSaving(`member:${member.id}`);
      setError('');
      setSuccess('');
      setInviteWarning('');
      const updated = await updateEmployerMember(organization.id, member.id, { role });
      setMembers((current) => current.map((item) => (item.id === member.id ? updated : item)));
      focusSuccessRef.current = false;
      setSuccess(
        `${member.displayName || member.email || 'Team member'} is now ${ROLE_LABELS[updated.role] ?? ROLE_LABELS[role]}.`,
      );
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      actionInFlightRef.current = false;
      if (started) {
        savingRef.current = '';
        setSaving('');
      }
    }
  }

  async function removeMember(member: EmployerMembership) {
    if (saving || actionInFlightRef.current) return;
    const memberLabel = member.displayName || member.email || 'this member';
    const isPending = member.status === 'pending';
    actionInFlightRef.current = true;
    let started = false;
    try {
      if (
        !(await requestConfirm({
          title: isPending
            ? 'Revoke invitation?'
            : isSelf(member)
              ? `Leave ${organization.name}?`
              : 'Remove team member?',
          body: isPending
            ? `Revoke the pending invitation for ${memberLabel}?`
            : isSelf(member)
              ? `Leave ${organization.name}? You lose access to its roles, candidates and inbox until someone invites you again.`
              : `Remove ${memberLabel} from the organization?`,
          confirmLabel: isPending ? 'Revoke' : isSelf(member) ? 'Leave' : 'Remove',
        }))
      ) {
        return;
      }
      if (savingRef.current) return;
      started = true;
      savingRef.current = `member:${member.id}`;
      setSaving(`member:${member.id}`);
      setError('');
      setSuccess('');
      setInviteWarning('');
      await removeEmployerMember(organization.id, member.id);
      setMembers((current) => current.filter((item) => item.id !== member.id));
      setSuccess(isPending ? `Invitation for ${memberLabel} revoked.` : `${memberLabel} removed.`);
    } catch (nextError) {
      setError(compactError(nextError));
    } finally {
      actionInFlightRef.current = false;
      if (started) {
        savingRef.current = '';
        setSaving('');
      }
    }
  }

  const membersByRole = useMemo(
    () =>
      [...members].sort(
        (a, b) =>
          EMPLOYER_ROLES.indexOf(a.role) - EMPLOYER_ROLES.indexOf(b.role) ||
          (a.displayName || a.email || '').localeCompare(b.displayName || b.email || ''),
      ),
    [members],
  );

  return {
    membersLoading,
    membersRefreshing,
    membersLoadError,
    inviteEmail,
    setInviteEmail,
    inviteRole,
    setInviteRole,
    inviteWarning,
    setInviteWarning,
    isSelf,
    loadMembers,
    invite,
    resendInvite,
    changeRole,
    removeMember,
    membersByRole,
  };
}
