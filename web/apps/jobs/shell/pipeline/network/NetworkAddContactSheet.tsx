import { useId, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  createContact,
  type ContactLeadStatus,
  type ContactRelationship,
} from '@jobs/shell/jobs/data/jobsApi';
import { followUpInstant } from '../followUpDay';
import { SideSheet } from '../SideSheet';
import { FIELD, LEAD_STATUS_OPTIONS, RELATIONSHIP_OPTIONS } from './networkCrmOptions';

interface ContactDraft {
  fullName: string;
  companyName: string;
  role: string;
  email: string;
  linkedinUrl: string;
  relationship: ContactRelationship;
  leadStatus: ContactLeadStatus;
  nextFollowUpAt: string;
  tags: string;
}

const EMPTY_DRAFT: ContactDraft = {
  fullName: '',
  companyName: '',
  role: '',
  email: '',
  linkedinUrl: '',
  relationship: 'referral',
  leadStatus: 'new',
  nextFollowUpAt: '',
  tags: '',
};

export function AddContactSheet({
  initialCompany,
  onClose,
  onSaved,
}: {
  initialCompany: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { push } = useToast();
  const formId = useId();
  const [draft, setDraft] = useState<ContactDraft>({ ...EMPTY_DRAFT, companyName: initialCompany });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ContactDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const ready = Boolean(draft.fullName.trim() && draft.companyName.trim());

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const tags = draft.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const followUpAt = followUpInstant(draft.nextFollowUpAt);
    const res = await createContact({
      fullName: draft.fullName.trim(),
      companyName: draft.companyName.trim(),
      relationship: draft.relationship,
      ...(draft.leadStatus !== 'new' ? { leadStatus: draft.leadStatus } : {}),
      ...(followUpAt ? { nextFollowUpAt: followUpAt } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(draft.role.trim() ? { role: draft.role.trim() } : {}),
      ...(draft.email.trim() ? { email: draft.email.trim() } : {}),
      ...(draft.linkedinUrl.trim() ? { linkedinUrl: draft.linkedinUrl.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      push(res.error || 'Could not add contact.', 'bad');
      return;
    }
    push(`Added ${draft.fullName.trim()}.`, 'good');
    onSaved();
  };

  return (
    <SideSheet
      title="Add contact"
      subtitle="Someone who can refer you or tell you about the team"
      icon={UserPlus}
      onClose={onClose}
      footer={
        <>
          <Button type="button" size="sm" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!ready}
          >
            Save contact
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3 text-[length:var(--fs-xs)]"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="grid gap-1">
          <span className="font-medium text-ink2">Full name</span>
          <input
            required
            autoFocus
            value={draft.fullName}
            onChange={(e) => set({ fullName: e.target.value })}
            placeholder="Sam Lee"
            className={FIELD}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Company</span>
            <input
              required
              value={draft.companyName}
              onChange={(e) => set({ companyName: e.target.value })}
              placeholder="Stripe"
              className={FIELD}
            />
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Title or team</span>
            <input
              value={draft.role}
              onChange={(e) => set({ role: e.target.value })}
              placeholder="Engineering manager"
              className={FIELD}
            />
          </label>
        </div>
        <label className="grid gap-1">
          <span className="font-medium text-ink2">Relationship</span>
          <select
            value={draft.relationship}
            onChange={(e) => set({ relationship: e.target.value as ContactRelationship })}
            className={FIELD}
          >
            {RELATIONSHIP_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="font-medium text-ink2">
              Email <span className="font-normal text-ink3">(optional)</span>
            </span>
            <input
              type="email"
              value={draft.email}
              onChange={(e) => set({ email: e.target.value })}
              className={FIELD}
            />
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">
              LinkedIn URL <span className="font-normal text-ink3">(optional)</span>
            </span>
            <input
              type="url"
              value={draft.linkedinUrl}
              onChange={(e) => set({ linkedinUrl: e.target.value })}
              placeholder="https://linkedin.com/in/…"
              className={FIELD}
            />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="font-medium text-ink2">Lead status</span>
            <select
              value={draft.leadStatus}
              onChange={(e) => set({ leadStatus: e.target.value as ContactLeadStatus })}
              className={FIELD}
            >
              {LEAD_STATUS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="font-medium text-ink2">
              Next follow-up <span className="font-normal text-ink3">(optional)</span>
            </span>
            <input
              type="date"
              value={draft.nextFollowUpAt}
              onChange={(e) => set({ nextFollowUpAt: e.target.value })}
              className={FIELD}
            />
          </label>
        </div>
        <label className="grid gap-1">
          <span className="font-medium text-ink2">
            Tags <span className="font-normal text-ink3">(optional, comma separated)</span>
          </span>
          <input
            value={draft.tags}
            onChange={(e) => set({ tags: e.target.value })}
            placeholder="e.g. w2-contract, golang, recruiter"
            className={FIELD}
          />
        </label>
      </form>
    </SideSheet>
  );
}
