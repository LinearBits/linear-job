import { useCallback, useEffect, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { CalendarPlus, Loader2, Mail, Pencil, Plus, Trash2, Unlink, XCircle } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { track } from '@/lib/analytics/track';
import { AuthButton } from '@/shell/auth/AuthButton';
import {
  createContact,
  createContactTouch,
  deleteContact,
  listContacts,
  listFollowUps,
  setApplicationContact,
  updateContact,
  type ContactRelationship,
  type FollowUp,
  type JobContact,
} from '@jobs/shell/jobs/data/jobsApi';

const RELATIONSHIPS: { value: ContactRelationship; label: string }[] = [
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
function localNowValue(now = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** contactId → the soonest follow-up scheduled against this application. */
function indexFollowUps(followUps: FollowUp[], applicationId: string): Map<string, string> {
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

function FollowUpLine({ at }: { at: string }) {
  const overdue = Date.parse(at) < Date.now();
  return (
    <p
      className={`mt-0.5 flex items-center gap-1 truncate text-[length:var(--fs-xs)] ${overdue ? 'font-medium text-warn' : 'text-ink2'}`}
    >
      <CalendarPlus className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
      Follow up {fmtFollowUp(at)}
      {overdue ? <span> · overdue</span> : null}
    </p>
  );
}

export function ApplicationContactsPanel({
  applicationId,
  companyName,
  enabled = true,
  canWrite = true,
  onFollowUpScheduled,
}: {
  applicationId: string;
  companyName: string;
  /** Signed in: contacts live on the account. */
  enabled?: boolean;
  /** False while an admin views the account as its member: contacts show, edits do not. */
  canWrite?: boolean;
  onFollowUpScheduled?: () => void;
}) {
  const [contacts, setContacts] = useState<JobContact[]>([]);
  const [followUps, setFollowUps] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [followUpsUnavailable, setFollowUpsUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [followUpContact, setFollowUpContact] = useState<JobContact | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState<ContactRelationship>('recruiter');
  const [summary, setSummary] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const pendingAttachment = useRef<{ contact: JobContact; draft: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const [nextContacts, nextFollowUps] = await Promise.allSettled([
      listContacts({ applicationId, requireFresh: true }),
      listFollowUps(applicationId, { requireFresh: true }),
    ]);
    if (nextContacts.status === 'fulfilled') setContacts(nextContacts.value);
    else
      setLoadError(
        nextContacts.reason instanceof Error ? nextContacts.reason.message : 'Try again.',
      );
    if (nextFollowUps.status === 'fulfilled') {
      setFollowUps(indexFollowUps(nextFollowUps.value, applicationId));
    }
    setFollowUpsUnavailable(nextFollowUps.status === 'rejected');
    setLoading(false);
  }, [applicationId]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void load();
  }, [enabled, load]);

  if (!enabled) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Sign in to add contacts and follow-up reminders.
        </p>
        <AuthButton variant="header" />
      </div>
    );
  }

  const addContact = async () => {
    if (!fullName.trim() || busy) return;
    setBusy(true);
    setError('');
    const input = {
      companyName,
      fullName: fullName.trim(),
      role: role.trim(),
      email: email.trim(),
      relationship,
    };
    const draft = JSON.stringify(input);
    try {
      const pending = pendingAttachment.current;
      const result = pending
        ? pending.draft === draft
          ? { ok: true as const, data: pending.contact }
          : await updateContact(pending.contact.id, input)
        : await createContact(input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      pendingAttachment.current = { contact: result.data, draft };
      const attached = await setApplicationContact(applicationId, result.data.id);
      if (!attached.ok) {
        setError(attached.error);
        return;
      }
      pendingAttachment.current = null;
      setContacts((current) => [
        result.data,
        ...current.filter((contact) => contact.id !== result.data.id),
      ]);
      setFullName('');
      setRole('');
      setEmail('');
      setShowAdd(false);
    } catch {
      setError('Could not save this contact. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const openAdd = () => {
    if (busy) return;
    pendingAttachment.current = null;
    setError('');
    if (!showAdd) closeEdit();
    setShowAdd((value) => !value);
  };

  const openEdit = (contact: JobContact) => {
    if (busy) return;
    pendingAttachment.current = null;
    setShowAdd(false);
    setError('');
    setEditingId(contact.id);
    setFullName(contact.fullName);
    setRole(contact.role);
    setEmail(contact.email);
    setRelationship(contact.relationship);
  };

  const closeEdit = () => {
    setEditingId(null);
    setFullName('');
    setRole('');
    setEmail('');
    setRelationship('recruiter');
  };

  const saveEdit = async () => {
    if (!editingId || !fullName.trim() || busy) return;
    setBusy(true);
    setError('');
    const result = await updateContact(editingId, {
      fullName: fullName.trim(),
      role: role.trim(),
      email: email.trim(),
      relationship,
    });
    if (result.ok) {
      setContacts((current) =>
        current.map((contact) => (contact.id === result.data.id ? result.data : contact)),
      );
      closeEdit();
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  const remove = async (contact: JobContact) => {
    if (busy) return;
    if (
      !(await requestConfirm({
        title: `Delete ${contact.fullName}?`,
        body: `Delete ${contact.fullName} from your contacts? They are removed from every application and their follow-ups go with them. This can’t be undone.`,
        confirmLabel: 'Delete contact',
      }))
    )
      return;
    setBusy(true);
    setError('');
    const result = await deleteContact(contact.id);
    if (result.ok) {
      setContacts((current) => current.filter((item) => item.id !== contact.id));
      setFollowUps((current) => {
        if (!current.has(contact.id)) return current;
        const next = new Map(current);
        next.delete(contact.id);
        return next;
      });
      if (editingId === contact.id) closeEdit();
      if (followUpContact?.id === contact.id) setFollowUpContact(null);
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  const detach = async (contactId: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await setApplicationContact(applicationId, contactId, 'detach');
    if (result.ok) setContacts((current) => current.filter((contact) => contact.id !== contactId));
    else setError(result.error);
    setBusy(false);
  };

  const saveFollowUp = async () => {
    if (!followUpContact || !summary.trim() || !followUpAt || busy) return;
    const parsed = new Date(followUpAt);
    if (Number.isNaN(parsed.getTime())) {
      setError('Choose a valid follow-up date and time.');
      return;
    }
    if (parsed.getTime() < Date.now() - 60_000) {
      setError('Pick a follow-up time that is still ahead.');
      return;
    }
    setBusy(true);
    setError('');
    const result = await createContactTouch(followUpContact.id, {
      applicationId,
      channel: 'email',
      direction: 'outbound',
      summary: summary.trim(),
      followUpAt: parsed.toISOString(),
    });
    if (result.ok) {
      // The reminder is only useful if it comes back on the row — otherwise the
      // form just closes and the date the user picked is gone for good.
      const scheduledAt = result.data.followUpAt || parsed.toISOString();
      // The row names the soonest follow-up, as the load does; a later one
      // must not hide an earlier reminder that is still due.
      setFollowUps((current) => {
        const existing = current.get(followUpContact.id);
        if (existing && Date.parse(existing) <= Date.parse(scheduledAt)) return current;
        return new Map(current).set(followUpContact.id, scheduledAt);
      });
      track('jobs_follow_up');
      onFollowUpScheduled?.();
      setFollowUpContact(null);
      setSummary('');
      setFollowUpAt('');
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  const contactFields = (
    <>
      <input
        autoFocus
        value={fullName}
        onChange={(event) => setFullName(event.target.value)}
        placeholder="Full name"
        aria-label="Contact full name"
        className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
      />
      <div className="grid grid-cols-2 gap-2">
        <input
          value={role}
          onChange={(event) => setRole(event.target.value)}
          placeholder="Role"
          aria-label="Contact role"
          className="h-9 min-w-0 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
        />
        <select
          value={relationship}
          onChange={(event) => setRelationship(event.target.value as ContactRelationship)}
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
        onChange={(event) => setEmail(event.target.value)}
        type="email"
        placeholder="Email (optional)"
        aria-label="Contact email"
        className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
      />
    </>
  );

  if (loading) {
    return (
      <div role="status" className="flex items-center gap-2 py-2 text-xs text-ink3">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading contacts…
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3">
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Contacts could not be loaded. {loadError}
        </p>
        <Button size="xs" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  const noContacts = contacts.length === 0 && !showAdd;
  return (
    <div className="space-y-2">
      {canWrite ? (
        // The detail panel's section header already names this block; with no
        // contacts yet, the hint and the button share one row.
        <div className="flex flex-wrap items-center justify-between gap-2">
          {noContacts ? (
            <p className="min-w-0 flex-1 text-[length:var(--fs-xs)] text-ink3">
              Add the recruiter, hiring manager, or referral attached to this application.
            </p>
          ) : null}
          <Button size="xs" className="ml-auto" onClick={openAdd} aria-expanded={showAdd}>
            <Plus className="h-3 w-3" aria-hidden />
            Add contact
          </Button>
        </div>
      ) : (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Read-only while viewing as this member.
        </p>
      )}

      {error ? (
        <Notice
          badge="Action needed"
          badgeTone="warning"
          title="Contact update failed"
          description={error}
          media={<XCircle className="h-4 w-4 text-bad" aria-hidden />}
        />
      ) : null}

      {showAdd ? (
        <form
          className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5"
          aria-label="Add a contact"
          onSubmit={(event) => {
            event.preventDefault();
            void addContact();
          }}
        >
          {contactFields}
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="primary"
              size="xs"
              disabled={!fullName.trim()}
              loading={busy}
            >
              Save contact
            </Button>
            <Button variant="quiet" size="xs" disabled={busy} onClick={openAdd}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {followUpsUnavailable ? (
        <div role="alert" className="flex items-center justify-between gap-3">
          <p className="text-[length:var(--fs-xs)] text-ink3">Follow-ups could not be loaded.</p>
          <Button size="xs" disabled={busy} onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : null}

      {noContacts && !canWrite ? (
        <p className="text-[length:var(--fs-xs)] text-ink3">No contacts on this application.</p>
      ) : null}

      {contacts.length > 0 ? (
        <ul aria-label="Contacts" className="divide-y divide-[var(--jobs-hairline)]">
          {contacts.map((contact) =>
            canWrite && editingId === contact.id ? (
              <li key={contact.id} className="py-2 first:pt-0.5">
                <form
                  className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5"
                  aria-label={`Edit ${contact.fullName}`}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveEdit();
                  }}
                >
                  {contactFields}
                  <div className="flex gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="xs"
                      disabled={!fullName.trim()}
                      loading={busy}
                    >
                      Save changes
                    </Button>
                    <Button variant="quiet" size="xs" onClick={closeEdit}>
                      Cancel
                    </Button>
                  </div>
                </form>
              </li>
            ) : (
              <li key={contact.id} className="flex items-start gap-2.5 py-2 first:pt-0.5">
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
                  {followUps.has(contact.id) ? (
                    <FollowUpLine at={followUps.get(contact.id) ?? ''} />
                  ) : null}
                </div>
                {canWrite ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setFollowUpContact(contact)}
                      aria-label={`Schedule follow-up with ${contact.fullName}`}
                      className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                    >
                      <CalendarPlus className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(contact)}
                      aria-label={`Edit ${contact.fullName}`}
                      title="Edit contact"
                      className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => void detach(contact.id)}
                      aria-label={`Detach ${contact.fullName}`}
                      title="Detach from this application"
                      className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad"
                    >
                      <Unlink className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(contact)}
                      aria-label={`Delete ${contact.fullName}`}
                      title="Delete contact everywhere"
                      className="grid h-7 w-7 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-bad"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </>
                ) : null}
              </li>
            ),
          )}
        </ul>
      ) : null}

      {followUpContact ? (
        <form
          className="grid gap-2 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5"
          aria-label={`Follow up with ${followUpContact.fullName}`}
          onSubmit={(event) => {
            event.preventDefault();
            void saveFollowUp();
          }}
        >
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Mail className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Follow up with {followUpContact.fullName}
          </p>
          <input
            autoFocus
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="What should you follow up about?"
            aria-label="Follow-up summary"
            className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
          />
          <input
            value={followUpAt}
            onChange={(event) => setFollowUpAt(event.target.value)}
            type="datetime-local"
            min={localNowValue()}
            aria-label="Follow-up date and time"
            className="h-9 rounded-theme border border-edge bg-panel px-2.5 text-xs text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none"
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="primary"
              size="xs"
              disabled={!summary.trim() || !followUpAt}
              loading={busy}
            >
              Schedule follow-up
            </Button>
            <Button variant="quiet" size="xs" onClick={() => setFollowUpContact(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
