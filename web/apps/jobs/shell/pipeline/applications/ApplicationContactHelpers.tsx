import { CalendarPlusIcon, PencilIcon, Trash2Icon, UnlinkIcon } from 'lucide-react';
import type { ContactRelationship, FollowUp, JobContact } from '@jobs/shell/jobs/data/jobsApi';

export const RELATIONSHIPS: { value: ContactRelationship; label: string }[] = [
  { value: 'recruiter', label: 'Recruiter' },
  { value: 'hiring_manager', label: 'Hiring manager' },
  { value: 'referral', label: 'Referral' },
  { value: 'colleague', label: 'Colleague' },
  { value: 'alum', label: 'Alumni contact' },
  { value: 'friend', label: 'Friend' },
  { value: 'unknown', label: 'Other' },
];

/** Follow-ups carry a time the user picked, so the date alone would lose it. */
function fmtFollowUp(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Now as a `datetime-local` value, the earliest a new follow-up may be set for. */
export function localNowValue(now = new Date()): string {
  if (Number.isNaN(now.getTime())) return '';
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** contactId → the soonest follow-up scheduled against this application. */
export function indexFollowUps(followUps: FollowUp[], applicationId: string): Map<string, string> {
  const soonest = new Map<string, string>();
  for (const followUp of followUps) {
    // Require an exact match — a missing applicationId means "not bound to this
    // application", so an unbound follow-up must not leak onto every card.
    if (followUp.applicationId !== applicationId) continue;
    const current = soonest.get(followUp.contactId);
    if (!current || followUp.followUpAt < current)
      soonest.set(followUp.contactId, followUp.followUpAt);
  }
  return soonest;
}

export function FollowUpLine({ at }: { at: string }) {
  const overdue = Date.parse(at) < Date.now();
  return (
    <p
      className={`mt-0.5 flex items-center gap-1 truncate text-[length:var(--fs-xs)] ${overdue ? 'font-medium text-warn' : 'text-ink2'}`}
    >
      <CalendarPlusIcon className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
      Follow up {fmtFollowUp(at)}
      {overdue ? <span> · overdue</span> : null}
    </p>
  );
}

export function ContactFields({
  fullName,
  role,
  email,
  relationship,
  onFullName,
  onRole,
  onEmail,
  onRelationship,
}: {
  fullName: string;
  role: string;
  email: string;
  relationship: ContactRelationship;
  onFullName: (value: string) => void;
  onRole: (value: string) => void;
  onEmail: (value: string) => void;
  onRelationship: (value: ContactRelationship) => void;
}) {
  return (
    <>
      <input
        autoFocus
        value={fullName}
        onChange={(event) => onFullName(event.target.value)}
        placeholder="Full name"
        aria-label="Contact full name"
        className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
      />
      <div className="grid grid-cols-2 gap-2">
        <input
          value={role}
          onChange={(event) => onRole(event.target.value)}
          placeholder="Role"
          aria-label="Contact role"
          className="h-9 min-w-0 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
        />
        <select
          value={relationship}
          onChange={(event) => onRelationship(event.target.value as ContactRelationship)}
          aria-label="Relationship"
          className="h-9 min-w-0 rounded-theme border border-edge bg-panel px-2 text-xs text-ink focus:border-edge2 focus:outline-none"
        >
          {RELATIONSHIPS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <input
        value={email}
        onChange={(event) => onEmail(event.target.value)}
        type="email"
        placeholder="Email (optional)"
        aria-label="Contact email"
        className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
      />
    </>
  );
}

export function ContactRowItem({
  contact,
  followUpAt,
  canWrite,
  onFollowUp,
  onEdit,
  onDetach,
  onRemove,
}: {
  contact: JobContact;
  followUpAt: string | undefined;
  canWrite: boolean;
  onFollowUp: () => void;
  onEdit: () => void;
  onDetach: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-start gap-2.5 py-2 first:pt-0.5">
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--jobs-muted-fill)] text-[length:var(--fs-xs)] font-medium text-ink2"
      >
        {contact.fullName.trim().charAt(0).toUpperCase() || '?'}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink">{contact.fullName}</p>
        <p className="truncate text-[length:var(--fs-xs)] text-ink3">
          {[contact.role, contact.email].filter(Boolean).join(' · ') ||
            RELATIONSHIPS.find((item) => item.value === contact.relationship)?.label}
        </p>
        {followUpAt !== undefined ? <FollowUpLine at={followUpAt} /> : null}
      </div>
      {canWrite ? (
        <>
          <button
            tabIndex={0}
            type="button"
            onClick={onFollowUp}
            aria-label={`Schedule follow-up with ${contact.fullName}`}
            className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
          >
            <CalendarPlusIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${contact.fullName}`}
            title="Edit contact"
            className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
          >
            <PencilIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={onDetach}
            aria-label={`Detach ${contact.fullName}`}
            title="Detach from this application"
            className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad"
          >
            <UnlinkIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={onRemove}
            aria-label={`Delete ${contact.fullName}`}
            title="Delete contact everywhere"
            className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad"
          >
            <Trash2Icon className="h-3.5 w-3.5" aria-hidden />
          </button>
        </>
      ) : null}
    </li>
  );
}
