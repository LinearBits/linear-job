import type { FormEvent } from 'react';
import { MailPlusIcon, Trash2Icon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import {
  EMPLOYER_ROLES,
  type EmployerMembership,
  type EmployerRole,
} from '@jobs/platform/api/employerApi';
import {
  EmployerField,
  EmployerPanel,
  InlineAlert,
  Monogram,
  StatusPill,
  UpdatingNote,
  formatEmployerDate,
  inputClass,
} from './employerUi';
import { ROLE_LABELS } from './employerSettingsHelpers';

/** Row-shaped placeholders inside a panel while its list loads. */
export function PanelRowsSkeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <div role="status" aria-label={label} className="grid gap-2 border-b border-edge p-3">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-9 rounded-theme" />
      ))}
    </div>
  );
}

interface EmployerTeamPanelProps {
  members: EmployerMembership[];
  membersLoading: boolean;
  membersRefreshing: boolean;
  membersLoadError: string;
  inviteWarning: string;
  canManageTeam: boolean;
  inviteEmail: string;
  inviteRole: EmployerRole;
  saving: string;
  isSelf: (member: EmployerMembership) => boolean;
  onRetryMembers: () => void;
  onDismissInviteWarning: () => void;
  onInviteEmailChange: (value: string) => void;
  onInviteRoleChange: (role: EmployerRole) => void;
  onInvite: (event: FormEvent) => void;
  onResendInvite: (member: EmployerMembership) => void;
  onChangeRole: (member: EmployerMembership, role: EmployerRole) => void;
  onRemoveMember: (member: EmployerMembership) => void;
}

/** Team roster, role management, and email invitation controls. */
export function EmployerTeamPanel({
  members,
  membersLoading,
  membersRefreshing,
  membersLoadError,
  inviteWarning,
  canManageTeam,
  inviteEmail,
  inviteRole,
  saving,
  isSelf,
  onRetryMembers,
  onDismissInviteWarning,
  onInviteEmailChange,
  onInviteRoleChange,
  onInvite,
  onResendInvite,
  onChangeRole,
  onRemoveMember,
}: EmployerTeamPanelProps) {
  return (
    <EmployerPanel
      title="Team"
      description="Invites go by email; people join by signing in."
      action={<UpdatingNote active={membersRefreshing} />}
    >
      {membersLoadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-bad/20 bg-panel px-3 py-1.5 text-xs text-bad"
        >
          <span>{membersLoadError}</span>
          <Button size="xs" variant="quiet" onClick={onRetryMembers}>
            Retry team
          </Button>
        </div>
      ) : null}
      {membersLoading ? <PanelRowsSkeleton label="Loading team" rows={2} /> : null}
      {inviteWarning ? (
        <div className="border-b border-edge p-3">
          <InlineAlert
            tone="warn"
            action={
              <Button size="xs" variant="quiet" onClick={onDismissInviteWarning}>
                Dismiss
              </Button>
            }
          >
            {inviteWarning}
          </InlineAlert>
        </div>
      ) : null}
      {canManageTeam ? (
        <form
          className="grid gap-2 border-b border-edge p-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]"
          onSubmit={onInvite}
        >
          <EmployerField label="Work email">
            <input
              className={inputClass}
              type="email"
              value={inviteEmail}
              onChange={(event) => onInviteEmailChange(event.target.value)}
              placeholder="teammate@company.com"
              required
            />
          </EmployerField>
          <EmployerField label="Role">
            <select
              className={inputClass}
              value={inviteRole}
              onChange={(event) => onInviteRoleChange(event.target.value as EmployerRole)}
            >
              {EMPLOYER_ROLES.filter((role) => role !== 'owner').map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </select>
          </EmployerField>
          <Button
            type="submit"
            variant="primary"
            className="self-end"
            loading={saving === 'invite'}
            disabled={saving === 'invite' || !inviteEmail.trim()}
          >
            <MailPlusIcon className="size-4" aria-hidden />
            Invite
          </Button>
        </form>
      ) : null}
      <ul className="divide-y divide-edge">
        {members.map((member) => (
          <li key={member.id} className="flex flex-wrap items-center gap-2.5 px-3 py-2">
            <Monogram name={member.displayName || member.email || 'Team member'} />
            <div className="min-w-0 flex-1">
              <p
                title={member.displayName || member.email || undefined}
                className="truncate text-[13px] font-medium text-ink"
              >
                {member.displayName || member.email || 'Team member'}
                {isSelf(member) ? (
                  <span className="ml-1.5 font-normal text-ink3">(you)</span>
                ) : null}
              </p>
              <p className="truncate text-[length:var(--fs-xs)] text-ink3">
                {[
                  member.displayName ? member.email : null,
                  member.createdAt && formatEmployerDate(member.createdAt) !== '—'
                    ? `${member.status === 'pending' ? 'Invited' : 'Joined'} ${formatEmployerDate(member.createdAt)}`
                    : member.status === 'pending'
                      ? 'Invitation pending'
                      : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Active'}
              </p>
            </div>
            {member.status === 'pending' ? <StatusPill status="pending" /> : null}
            {canManageTeam && member.status === 'pending' && member.email ? (
              <Button
                size="xs"
                variant="quiet"
                className="max-sm:min-h-10"
                aria-label={`Resend invitation to ${member.email}`}
                loading={saving === `member:${member.id}`}
                disabled={saving === `member:${member.id}`}
                onClick={() => onResendInvite(member)}
              >
                Resend
              </Button>
            ) : null}
            {canManageTeam && member.role !== 'owner' ? (
              <>
                <select
                  aria-label={`Role for ${member.displayName || member.email || 'team member'}`}
                  className={cn(inputClass, 'min-h-8 w-auto py-1')}
                  value={member.role}
                  disabled={saving === `member:${member.id}`}
                  onChange={(event) => onChangeRole(member, event.target.value as EmployerRole)}
                >
                  {EMPLOYER_ROLES.filter((role) => role !== 'owner').map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
                <Button
                  size="icon"
                  variant="danger"
                  className="max-sm:size-10"
                  aria-label={`${member.status === 'pending' ? 'Revoke invitation for' : 'Remove'} ${
                    member.displayName || member.email || 'team member'
                  }`}
                  disabled={saving === `member:${member.id}`}
                  onClick={() => onRemoveMember(member)}
                >
                  <Trash2Icon className="size-4" aria-hidden />
                </Button>
              </>
            ) : (
              <span className="text-xs font-medium text-ink3">{ROLE_LABELS[member.role]}</span>
            )}
          </li>
        ))}
      </ul>
    </EmployerPanel>
  );
}
