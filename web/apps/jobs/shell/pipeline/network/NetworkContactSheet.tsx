import { useId, useMemo, useState } from 'react';
import { PencilIcon, UserPlusIcon } from 'lucide-react';
import {
  DialogShortcutHint,
  DialogStepFooter,
  DialogStepTabs,
  dialogTabPanelProps,
  QuickFillChips,
  SyntaxClauseChip,
  useDialogTabs,
  type DialogStepTabItem,
} from '@linearbits/design/ui/DialogStudio';
import { useToast } from '@linearbits/shared/ui/toast';
import type { NetworkContactOverview } from '@jobs/shell/jobs/data/featuresApi';
import {
  createContact,
  updateContact,
  type ContactLeadStatus,
  type ContactRelationship,
} from '@jobs/shell/jobs/data/jobsApi';
import { followUpInstant, localDay } from '../followUpDay';
import { JobsRecordNav } from '@jobs/design/components/JobsRecordNav';
import { SideSheet, SideSheetCancel } from '../SideSheet';
import {
  FIELD,
  LEAD_STATUS_OPTIONS,
  RELATIONSHIP_LABELS,
  RELATIONSHIP_OPTIONS,
} from './networkCrmOptions';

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

function draftFrom(contact: NetworkContactOverview): ContactDraft {
  return {
    fullName: contact.fullName,
    companyName: contact.companyName,
    role: contact.role,
    email: contact.email,
    linkedinUrl: contact.linkedinUrl,
    relationship: contact.relationship as ContactRelationship,
    leadStatus: (contact.leadStatus || 'new') as ContactLeadStatus,
    nextFollowUpAt: localDay(contact.nextFollowUpAt),
    tags: (contact.tags ?? []).join(', '),
  };
}

function tagList(tags: string): string[] {
  return tags
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/** Only what was edited: a field another tab changed meanwhile keeps its newer value. */
function changedFields(from: ContactDraft, to: ContactDraft): Parameters<typeof updateContact>[1] {
  const changed = (key: keyof ContactDraft) => to[key].trim() !== from[key].trim();
  return {
    ...(changed('fullName') ? { fullName: to.fullName.trim() } : {}),
    ...(changed('companyName') ? { companyName: to.companyName.trim() } : {}),
    ...(changed('role') ? { role: to.role.trim() } : {}),
    ...(changed('email') ? { email: to.email.trim() } : {}),
    ...(changed('linkedinUrl') ? { linkedinUrl: to.linkedinUrl.trim() } : {}),
    ...(changed('relationship') ? { relationship: to.relationship } : {}),
    ...(changed('leadStatus') ? { leadStatus: to.leadStatus } : {}),
    ...(changed('nextFollowUpAt') ? { nextFollowUpAt: followUpInstant(to.nextFollowUpAt) } : {}),
    ...(changed('tags') ? { tags: tagList(to.tags) } : {}),
  };
}

/** Adds a contact, or edits the one given. */
export function ContactSheet({
  contact,
  initialCompany = '',
  pagination,
  onClose,
  onSaved,
}: {
  contact?: NetworkContactOverview;
  initialCompany?: string;
  pagination?:
    | {
        readonly currentIndex: number;
        readonly total: number;
        readonly onPrev: () => void;
        readonly onNext: () => void;
      }
    | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { push } = useToast();
  const formId = useId();
  const [initial] = useState<ContactDraft>(() =>
    contact ? draftFrom(contact) : { ...EMPTY_DRAFT, companyName: initialCompany },
  );
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ContactDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const dirty = Object.keys(changedFields(initial, draft)).length > 0;
  const ready = Boolean(draft.fullName.trim() && draft.companyName.trim());
  const relationships = RELATIONSHIP_OPTIONS.some(([value]) => value === initial.relationship)
    ? RELATIONSHIP_OPTIONS
    : ([
        [initial.relationship, RELATIONSHIP_LABELS[initial.relationship] ?? initial.relationship],
        ...RELATIONSHIP_OPTIONS,
      ] as typeof RELATIONSHIP_OPTIONS);

  const create = () => {
    const tags = tagList(draft.tags);
    const followUpAt = followUpInstant(draft.nextFollowUpAt);
    return createContact({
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
  };

  const save = async () => {
    if (!ready || busy) return;
    const patch = contact ? changedFields(initial, draft) : null;
    if (patch && Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    const res = await (contact && patch ? updateContact(contact.id, patch) : create());
    setBusy(false);
    if (!res.ok) {
      push(res.error || (contact ? 'Could not save contact.' : 'Could not add contact.'), 'bad');
      return;
    }
    push(`${contact ? 'Saved' : 'Added'} ${draft.fullName.trim()}.`, 'good');
    onSaved();
  };

  const tabIds = useMemo(() => ['person', 'followup'] as const, []);
  const tabs = useDialogTabs(tabIds, { resetKey: contact?.id ?? initialCompany });
  const followUpCount =
    [draft.email, draft.linkedinUrl, draft.nextFollowUpAt, draft.tags].filter(
      (v) => v.trim() !== '',
    ).length + (draft.leadStatus !== 'new' ? 1 : 0);
  const stepTabItems: readonly DialogStepTabItem<'person' | 'followup'>[] = [
    {
      id: 'person',
      label: 'Person & Role',
      description: ready ? draft.companyName.trim() : 'Required',
      status: ready ? 'complete' : 'pending',
    },
    {
      id: 'followup',
      label: 'Reach & Follow-up',
      description: followUpCount > 0 ? `${followUpCount} set` : 'Optional',
      status: followUpCount > 0 ? 'complete' : 'optional',
    },
  ];

  return (
    <SideSheet
      title={contact ? `Edit ${contact.fullName}` : 'Add contact'}
      subtitle={
        contact
          ? 'Changes show on every application they are on'
          : 'Someone who can refer you or tell you about the team'
      }
      icon={contact ? PencilIcon : UserPlusIcon}
      hue="amber"
      loading={busy}
      actions={
        pagination ? (
          <JobsRecordNav
            currentIndex={pagination.currentIndex}
            total={pagination.total}
            onPrev={pagination.onPrev}
            onNext={pagination.onNext}
            label="Contact pagination"
            prevLabel="Previous contact"
            nextLabel="Next contact"
            disabled={busy || dirty}
          />
        ) : undefined
      }
      onClose={onClose}
      onSubmitShortcut={ready && !busy ? () => void save() : undefined}
      dirty={dirty}
      discardBody="This contact has not been saved."
      busy={busy}
      scrollResetKey={tabs.activeTab}
      tabs={
        <DialogStepTabs
          idPrefix={formId}
          surface="studio"
          aria-label="Contact sections"
          items={stepTabItems}
          value={tabs.activeTab}
          onChange={tabs.setActiveTab}
        />
      }
      shortcutHint={null}
      footer={
        <DialogStepFooter
          stepIndex={tabs.stepIndex}
          stepCount={tabs.stepCount}
          nextStepLabel={tabs.nextTabId === 'followup' ? 'Reach & Follow-up' : undefined}
          onBack={tabs.goBack}
          onNext={tabs.goNext}
          cancel={<SideSheetCancel />}
          leading={<DialogShortcutHint label="to save" />}
          formId={formId}
          submitLabel="Save contact"
          submitDisabled={!ready}
          submitting={busy}
          allowEarlySubmit={ready}
        />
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
        {tabs.activeTab === 'person' ? (
          <div className="grid gap-3" {...dialogTabPanelProps(formId, 'person')}>
            <label className="grid gap-1">
              <span className="font-medium text-ink2">Full name</span>
              <input
                name="fullName"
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
                  name="companyName"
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
                  name="role"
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
                name="relationship"
                value={draft.relationship}
                onChange={(e) => set({ relationship: e.target.value as ContactRelationship })}
                className={FIELD}
              >
                {relationships.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <div className="grid gap-3" {...dialogTabPanelProps(formId, 'followup')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1">
                <span className="font-medium text-ink2">
                  Email <span className="font-normal text-ink3">(optional)</span>
                </span>
                <input
                  name="email"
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
                  name="linkedinUrl"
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
                  name="leadStatus"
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
              <div className="grid gap-1">
                <div className="flex items-center gap-1.5 font-medium text-ink2">
                  <label htmlFor={`${formId}-followup`}>Next follow-up</label>
                  <SyntaxClauseChip>optional</SyntaxClauseChip>
                </div>
                <input
                  id={`${formId}-followup`}
                  name="nextFollowUpAt"
                  type="date"
                  value={draft.nextFollowUpAt}
                  onChange={(e) => set({ nextFollowUpAt: e.target.value })}
                  className={FIELD}
                />
                <QuickFillChips
                  label="Quick follow-up date"
                  activeValue={draft.nextFollowUpAt}
                  onPick={(value) => set({ nextFollowUpAt: value })}
                  options={[3, 7, 14, 30].map((days) => {
                    const d = new Date();
                    d.setDate(d.getDate() + days);
                    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                    return { label: `+${days}d`, value: iso };
                  })}
                />
              </div>
            </div>
            <label className="grid gap-1">
              <span className="font-medium text-ink2">
                Tags <span className="font-normal text-ink3">(optional, comma separated)</span>
              </span>
              <input
                name="tags"
                value={draft.tags}
                onChange={(e) => set({ tags: e.target.value })}
                placeholder="e.g. w2-contract, golang, recruiter"
                className={FIELD}
              />
            </label>
          </div>
        )}
      </form>
    </SideSheet>
  );
}
