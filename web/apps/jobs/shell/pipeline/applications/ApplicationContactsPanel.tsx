import { useCallback, useEffect, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { Loader2Icon, MailIcon, PlusIcon, XCircleIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Notice } from '@linearbits/design/components';
import { track } from '@/lib/analytics/track';
import { AuthButton } from '@/shell/auth/AuthButton';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import {
  createContact,
  createContactTouch,
  deleteContact,
  listContacts,
  listFollowUps,
  setApplicationContact,
  updateContact,
  type ContactRelationship,
  type JobContact,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  ContactFields,
  ContactRowItem,
  indexFollowUps,
  localNowValue,
} from './ApplicationContactHelpers';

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
  const saved = contacts.find((contact) => contact.id === editingId);
  const contactEdited =
    fullName !== (saved?.fullName ?? '') ||
    role !== (saved?.role ?? '') ||
    email !== (saved?.email ?? '') ||
    relationship !== (saved?.relationship ?? 'recruiter');
  useUnsavedGuard(
    ((showAdd || Boolean(editingId)) && contactEdited) ||
      Boolean(followUpContact && (summary.trim() || followUpAt)),
  );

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

  const clearContactFields = () => {
    setFullName('');
    setRole('');
    setEmail('');
    setRelationship('recruiter');
  };

  const clearFollowUp = () => {
    setFollowUpContact(null);
    setSummary('');
    setFollowUpAt('');
  };

  const closeAdd = () => {
    pendingAttachment.current = null;
    setError('');
    clearContactFields();
    setShowAdd(false);
  };

  const openAdd = () => {
    if (busy) return;
    const toggle = () => {
      if (showAdd) {
        closeAdd();
      } else {
        pendingAttachment.current = null;
        setError('');
        closeEdit();
        setShowAdd(true);
      }
    };
    if ((showAdd && contactEdited) || (!showAdd && editingId && contactEdited)) {
      leaveUnsaved(toggle);
    } else {
      toggle();
    }
  };

  const openEdit = (contact: JobContact) => {
    if (busy || editingId === contact.id) return;
    const start = () => {
      pendingAttachment.current = null;
      setShowAdd(false);
      setError('');
      setEditingId(contact.id);
      setFullName(contact.fullName);
      setRole(contact.role);
      setEmail(contact.email);
      setRelationship(contact.relationship);
    };
    if ((showAdd || Boolean(editingId)) && contactEdited) leaveUnsaved(start);
    else start();
  };

  const closeEdit = () => {
    setEditingId(null);
    clearContactFields();
  };

  const openFollowUp = (contact: JobContact) => {
    if (busy || followUpContact?.id === contact.id) return;
    const start = () => {
      setError('');
      setFollowUpContact(contact);
      setSummary('');
      setFollowUpAt('');
    };
    if (followUpContact && (summary.trim() || followUpAt)) leaveUnsaved(start);
    else start();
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
      if (followUpContact?.id === contact.id) clearFollowUp();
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
    if (result.ok) {
      setContacts((current) => current.filter((contact) => contact.id !== contactId));
      if (editingId === contactId) closeEdit();
      if (followUpContact?.id === contactId) clearFollowUp();
    } else setError(result.error);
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
      clearFollowUp();
    } else {
      setError(result.error);
    }
    setBusy(false);
  };

  const contactFields = (
    <ContactFields
      fullName={fullName}
      role={role}
      email={email}
      relationship={relationship}
      onFullName={setFullName}
      onRole={setRole}
      onEmail={setEmail}
      onRelationship={setRelationship}
    />
  );

  if (loading) {
    return (
      <div role="status" className="flex items-center gap-2 py-2 text-xs text-ink3">
        <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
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
            <PlusIcon className="h-3 w-3" aria-hidden />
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
          media={<XCircleIcon className="h-4 w-4 text-bad" aria-hidden />}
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
            <Button variant="quiet" size="xs" disabled={busy} onClick={closeAdd}>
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
              <ContactRowItem
                key={contact.id}
                contact={contact}
                followUpAt={
                  followUps.has(contact.id) ? (followUps.get(contact.id) ?? '') : undefined
                }
                canWrite={canWrite}
                onFollowUp={() => openFollowUp(contact)}
                onEdit={() => openEdit(contact)}
                onDetach={() => void detach(contact.id)}
                onRemove={() => void remove(contact)}
              />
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
            <MailIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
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
            <Button variant="quiet" size="xs" onClick={clearFollowUp}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
