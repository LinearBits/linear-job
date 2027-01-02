import { useMemo, useState } from 'react';
import { Loader2Icon, SendIcon, SparklesIcon } from 'lucide-react';
import {
  DialogShortcutHint,
  PillChoiceGroup,
  QuickFillChips,
  SyntaxClauseChip,
} from '@linearbits/design/ui/DialogStudio';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  actOnFollowUp,
  quickContactOutreach,
  type NetworkContactOverview,
} from '@jobs/shell/jobs/data/featuresApi';
import { useEdited } from '@jobs/hooks/useEdited';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { letterPlaceholderFields } from '@jobs/shell/apply/cover-letters/letterPlaceholders';
import { useTemplateProfileName } from '@jobs/shell/apply/templates/useTemplateProfileName';
import { TemplateInserter, type InsertRequest } from '../inbox/TemplateInserter';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import { FIELD, RELATIONSHIP_LABELS } from './networkCrmOptions';

export function OutreachDialog({
  contact,
  onClose,
  onLogged,
}: {
  contact: NetworkContactOverview;
  onClose: () => void;
  onLogged: () => void;
}) {
  const { push } = useToast();
  const [channel, setChannel] = useState<'linkedin' | 'email' | 'call'>(
    contact.email ? 'email' : 'linkedin',
  );
  const [appId, setAppId] = useState(contact.matchingApplications[0]?.applicationId ?? '');
  const [summary, setSummary] = useState(contact.suggestedMessage);
  // Raw text while typing: clamping each keystroke turned a cleared field into 7.
  const [followDays, setFollowDays] = useState('7');
  const followUpDays = Math.min(90, Math.max(1, Math.round(Number(followDays)) || 7));
  const edited = useEdited(channel, appId, summary, followDays);
  const [polishing, setPolishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [templateRequest, setTemplateRequest] = useState<InsertRequest | null>(null);
  const myName = useTemplateProfileName();
  const matched = contact.matchingApplications.find((m) => m.applicationId === appId);
  const known = useMemo(
    () => ({
      contact: contact.fullName.trim().split(/\s+/)[0],
      company: contact.companyName,
      role: matched?.title,
      myName,
    }),
    [contact.companyName, contact.fullName, matched?.title, myName],
  );
  const gaps = letterPlaceholderFields(summary);

  const polish = async () => {
    if (!summary.trim() || polishing) return;
    setPolishing(true);
    const res = await actOnFollowUp({
      action: 'polish_ai',
      body: summary,
      company: contact.companyName,
      jobTitle: matched?.title || contact.role || 'opportunity',
    });
    setPolishing(false);
    if (!res.ok || !res.data) {
      push(res.ok ? 'Could not polish message.' : res.error || 'Could not polish message.', 'bad');
      return;
    }
    const data = res.data;
    if (data.body) setSummary(data.body);
    push(
      data.polished
        ? 'Message polished with AI.'
        : 'Using ready-to-send draft (connect an AI key in Settings for AI polish).',
      data.polished ? 'good' : 'info',
    );
  };

  // The suggested message is only a start; words the person typed are kept.
  const insertTemplate = ({ body }: { readonly body: string }) =>
    setSummary((current) => {
      const typed = current.trim();
      return typed && typed !== contact.suggestedMessage.trim() ? `${typed}\n\n${body}` : body;
    });

  const submit = async () => {
    if (!summary.trim() || busy) return;
    setBusy(true);
    const res = await quickContactOutreach(contact.id, {
      ...(appId ? { applicationId: appId } : {}),
      channel,
      summary: summary.trim(),
      followUpDays,
    });
    setBusy(false);
    if (!res.ok) {
      push(res.error || 'Could not log outreach.', 'bad');
      return;
    }
    push(`Outreach logged for ${contact.fullName}.`, 'good');
    onLogged();
  };

  return (
    <PipelineDialog
      title={`Reach out to ${contact.fullName}`}
      description={`${contact.companyName} · ${RELATIONSHIP_LABELS[contact.relationship] ?? contact.relationship}`}
      icon={SendIcon}
      hue="amber"
      loading={busy || polishing}
      onClose={onClose}
      onSubmitShortcut={summary.trim() && !busy ? () => void submit() : undefined}
      dirty={edited}
      discardBody="This outreach has not been logged."
      busy={busy}
    >
      <form
        className="grid text-[length:var(--fs-xs)]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="jobs-dialog__body grid gap-2.5">
          <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <div className="grid gap-1">
              <span id="outreach-channel-label" className="font-medium text-ink2">
                Channel
              </span>
              <PillChoiceGroup
                aria-labelledby="outreach-channel-label"
                value={channel}
                onChange={setChannel}
                showIndicator={false}
                options={[
                  { value: 'linkedin', label: 'LinkedIn' },
                  { value: 'email', label: 'Email' },
                  { value: 'call', label: 'Call' },
                ]}
              />
            </div>
            <div className="grid gap-1">
              <div className="flex items-center gap-1.5 font-medium text-ink2">
                <label htmlFor="outreach-follow-days">Follow up in (days)</label>
                <SyntaxClauseChip>days</SyntaxClauseChip>
              </div>
              <input
                id="outreach-follow-days"
                type="number"
                min={1}
                max={90}
                value={followDays}
                onChange={(e) => setFollowDays(e.target.value)}
                onBlur={() => setFollowDays(String(followUpDays))}
                className={FIELD}
              />
              <QuickFillChips
                label="Follow-up days"
                activeValue={followDays}
                onPick={setFollowDays}
                options={[
                  { label: '3d', value: '3' },
                  { label: '7d', value: '7' },
                  { label: '14d', value: '14' },
                  { label: '30d', value: '30' },
                ]}
              />
            </div>
          </div>
          {contact.matchingApplications.length > 0 ? (
            <label className="grid gap-1">
              <span className="font-medium text-ink2">Application (optional)</span>
              <select value={appId} onChange={(e) => setAppId(e.target.value)} className={FIELD}>
                <option value="">None</option>
                {contact.matchingApplications.map((m) => (
                  <option key={m.applicationId} value={m.applicationId}>
                    {m.title} · {statusLabel(m.status as ApplicationStatus)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink2">Message or note</span>
              <Button
                type="button"
                size="xs"
                variant="quiet"
                disabled={polishing || !summary.trim()}
                onClick={() => void polish()}
              >
                {polishing ? (
                  <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />
                ) : (
                  <SparklesIcon className="h-3 w-3" aria-hidden />
                )}
                Polish with AI
              </Button>
            </div>
            <textarea
              required
              rows={6}
              aria-label="Message or note"
              placeholder={
                channel === 'call'
                  ? 'Talked for 15 minutes about the team. She will pass on my résumé.'
                  : 'Hi Sara, it has been a while since we worked together…'
              }
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="rounded-theme border border-edge bg-panel p-2 text-[length:var(--fs-xs)] leading-5 text-ink"
            />
            {gaps.length > 0 ? (
              <p role="status" className="text-[12px] text-warn">
                Fill in {gaps.join(', ')} before you send this.
              </p>
            ) : null}
          </div>
        </div>
        <div className="jobs-dialog__foot">
          <div className="me-auto">
            <TemplateInserter
              request={templateRequest}
              onRequest={setTemplateRequest}
              channel="outreach"
              known={known}
              contextLabel="From this contact"
              current={() => ({ subject: '', body: summary })}
              onInsert={insertTemplate}
            />
          </div>
          <DialogShortcutHint label="to log" className="hidden md:inline-flex" />
          <PipelineDialogCancel />
          <Button
            type="submit"
            size="sm"
            variant="primary"
            loading={busy}
            disabled={!summary.trim()}
          >
            Log outreach
          </Button>
        </div>
      </form>
    </PipelineDialog>
  );
}
