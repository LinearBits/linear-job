import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { BriefcaseIcon, CircleSlashIcon, PenSquareIcon, ShieldCheckIcon } from 'lucide-react';
import { fetchApplicationsPage } from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import {
  getApplyInboxHealth,
  sendMail,
  type EmailThread,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { InboxDirectIcon } from '@jobs/design/components/InboxIcons';
import { cn } from '@/lib/utils/cn';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { PipelineDialog } from '../PipelineDialog';
import { getMailSignature } from './mailActionsApi';
import { queueMailSend, restoreComposeDraft } from './mailOutbox';
import { MOD_KEY_LABEL } from './mailUi';
import {
  TemplateInserter,
  fillTemplate,
  unfilledPlaceholders,
  type QuickTemplate,
} from './TemplateInserter';
import './inbox.css';

/** What a caller can prefill: a role sheet files the mail under its application. */
export interface ComposeInitial {
  to?: string;
  subject?: string;
  body?: string;
  applicationId?: string;
  jobId?: string;
  /** A draft Undo (or Edit on a refused send) gave back: closing it asks first. */
  restored?: boolean;
}

export interface EmailComposeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The thread the sent mail started, so the inbox can open it. */
  onSent?: (thread?: EmailThread) => void;
  /** Loaded from the apply-inbox health check when omitted. */
  senderAddress?: string;
  /** Fills a template's [My Name]; loaded with the address when omitted. */
  senderName?: string;
  initial?: ComposeInitial;
  /** Overrides the undo-send window (ms); tests pass 0. */
  sendDelayMs?: number;
  /**
   * The host already knows this deployment cannot send mail. Without it the
   * dialog reads that from the health check it loads for the sender.
   */
  sendingUnavailable?: boolean;
}

const FIELD_ROW = 'flex items-center gap-2 border-b border-[var(--jobs-hairline)] px-4 py-1.5';
const FIELD_LABEL = 'w-14 shrink-0 text-[12px] font-medium text-ink3';
const FIELD_INPUT =
  'min-w-0 flex-1 bg-transparent py-1 text-[13px] text-ink outline-none placeholder:text-ink3';

function withSignature(body: string, signature: string): string {
  const sig = signature.trim();
  if (!sig || body.includes(sig)) return body;
  return body.trim() ? `${body.trimEnd()}\n\n${sig}` : `\n\n${sig}`;
}

export function EmailComposeDialog(props: EmailComposeDialogProps) {
  if (!props.isOpen) return null;
  return <ComposeForm {...props} />;
}

function ComposeForm({
  onClose,
  onSent,
  senderAddress,
  senderName,
  initial,
  sendDelayMs,
  sendingUnavailable,
}: EmailComposeDialogProps) {
  const ids = useId();
  const [seed] = useState<ComposeInitial>(() => initial ?? {});
  const restoredDraft = seed.restored === true;
  const [to, setTo] = useState(seed.to ?? '');
  const [subject, setSubject] = useState(seed.subject ?? '');
  const [body, setBody] = useState(seed.body ?? '');
  const [applicationId, setApplicationId] = useState(seed.applicationId ?? '');
  const [apps, setApps] = useState<Application[] | null>(null);
  const [identity, setIdentity] = useState({
    address: senderAddress ?? '',
    name: senderName ?? '',
  });
  const [checkedOff, setCheckedOff] = useState(false);
  // A send here would only come back refused; say so before anything is written.
  const sendingOff = sendingUnavailable ?? checkedOff;
  const [error, setError] = useState<string | null>(null);
  const placeholders = useMemo(() => unfilledPlaceholders(body), [body]);
  // Placeholders left in the draft hold the first Send; a second sends as is.
  const [placeholderSendArmed, setPlaceholderSendArmed] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const touchedBody = useRef(Boolean(seed.body));
  const dirty =
    restoredDraft ||
    to.trim() !== (seed.to ?? '').trim() ||
    subject.trim() !== (seed.subject ?? '').trim() ||
    (touchedBody.current && body.trim() !== '' && body !== (seed.body ?? ''));
  useReportUnsavedEdits(dirty);

  const requestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    void requestConfirm({
      title: 'Discard message?',
      body: 'Discard this message?',
      confirmLabel: 'Discard',
    }).then((accepted) => {
      if (accepted) onClose();
    });
  };

  useEffect(() => {
    if (senderAddress) return;
    let alive = true;
    getApplyInboxHealth()
      .then((health) => {
        if (!alive) return;
        setIdentity({ address: health?.address ?? '', name: health?.name ?? '' });
        setCheckedOff(health?.checks?.outboundSender === false);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [senderAddress]);

  useEffect(() => {
    const ctrl = new AbortController();
    getMailSignature(ctrl.signal)
      .then((signature) => {
        if (ctrl.signal.aborted || !signature.trim() || touchedBody.current) return;
        setBody((prev) => withSignature(prev, signature));
        // Writing starts above the signature, not under it.
        requestAnimationFrame(() => {
          const el = bodyRef.current;
          if (el && document.activeElement === el && !touchedBody.current)
            el.setSelectionRange(0, 0);
        });
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    let alive = true;
    fetchApplicationsPage(100)
      .then((page) => {
        if (alive) setApps(page?.applications ?? []);
      })
      .catch(() => {
        if (alive) setApps([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const app = apps?.find((item) => item.id === applicationId) ?? null;
  const name = senderName || identity.name;
  const address = senderAddress || identity.address;

  const handleTemplateSelect = (tpl: QuickTemplate) => {
    if (tpl.subject && !subject.trim()) {
      setSubject(
        app && tpl.subject ? `${tpl.subject} — ${app.jobTitle || 'my application'}` : tpl.subject,
      );
    }
    const filled = fillTemplate(tpl.body, { sender: name });
    touchedBody.current = true;
    setBody((prev) => {
      // Put the template above a signature-only draft, not after it.
      if (!prev.trim() || prev.startsWith('\n\n')) return `${filled}${prev}`;
      return `${prev.trimEnd()}\n\n${filled}`;
    });
    requestAnimationFrame(() => bodyRef.current?.focus());
  };

  const handleSend = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (sendingOff) return;
    const cleanTo = to.trim();
    const cleanSubject = subject.trim();
    const cleanBody = body.trim();
    if (!cleanTo) {
      setError('Add who this goes to.');
      toRef.current?.focus();
      return;
    }
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(cleanTo.replace(/^.*<([^>]+)>\s*$/, '$1'))) {
      setError('That recipient address does not look right.');
      toRef.current?.focus();
      return;
    }
    if (!cleanSubject) {
      setError('Add a subject line.');
      subjectRef.current?.focus();
      return;
    }
    if (!cleanBody) {
      setError('Write a message first.');
      bodyRef.current?.focus();
      return;
    }
    if (placeholders.length > 0 && !placeholderSendArmed) {
      setPlaceholderSendArmed(true);
      return;
    }
    setPlaceholderSendArmed(false);
    setError(null);
    const payload = {
      to: cleanTo,
      subject: cleanSubject,
      body: cleanBody,
      ...(applicationId ? { applicationId } : {}),
      ...(initial?.jobId && (!applicationId || applicationId === initial.applicationId)
        ? { jobId: initial.jobId }
        : {}),
    };
    queueMailSend({
      label: `To ${cleanTo}`,
      run: () => sendMail(payload),
      onSent: (sent) => onSent?.(sent.thread?.id ? sent.thread : undefined),
      onUndo: () => {
        // The outbox bar reopens it (this dialog and its host may be gone by
        // now), as written and under this application, never another's prefill.
        restoreComposeDraft({
          to,
          subject,
          body,
          ...(applicationId ? { applicationId } : {}),
          ...(payload.jobId ? { jobId: payload.jobId } : {}),
        });
      },
      ...(sendDelayMs != null ? { delayMs: sendDelayMs } : {}),
    });
    onClose();
  };

  return (
    <PipelineDialog
      title="New message"
      description={
        app
          ? `About ${app.jobTitle || 'a role'}${app.jobCompany ? ` at ${app.jobCompany}` : ''}`
          : undefined
      }
      icon={PenSquareIcon}
      onClose={requestClose}
      className="max-w-2xl"
    >
      <div className="flex items-center justify-between gap-3 border-y border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-4 py-1.5 text-[12px] text-ink2">
        <span className="flex min-w-0 items-center gap-1.5">
          <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
          <span className="truncate">
            From {name ? <strong className="font-semibold text-ink">{name} </strong> : null}
            <span className="font-mono text-ink">
              {address ? (name ? `<${address}>` : address) : 'your apply address'}
            </span>
          </span>
        </span>
        <span className="hidden shrink-0 text-ink3 sm:inline">Replies come back to this inbox</span>
      </div>
      {sendingOff ? (
        <p role="status" className="mx-composer__notice mx-4 mt-2">
          <CircleSlashIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            Sending mail isn’t available right now, so this message can’t go out yet. Copy anything
            you want to keep before you close it.
          </span>
        </p>
      ) : null}
      <form onSubmit={handleSend} noValidate className="flex min-h-0 flex-col">
        {error ? (
          <p
            role="alert"
            className="mx-4 mt-2 rounded-md bg-[var(--jobs-muted-fill)] px-2.5 py-1.5 text-[12px] text-bad"
          >
            {error}
          </p>
        ) : null}
        <div className={FIELD_ROW}>
          <label htmlFor={`${ids}-to`} className={FIELD_LABEL}>
            To
          </label>
          <input
            ref={toRef}
            id={`${ids}-to`}
            type="email"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="recruiter@company.com"
            className={FIELD_INPUT}
            autoFocus={!seed.to}
            autoComplete="email"
          />
        </div>
        <div className={FIELD_ROW}>
          <label htmlFor={`${ids}-subject`} className={FIELD_LABEL}>
            Subject
          </label>
          <input
            ref={subjectRef}
            id={`${ids}-subject`}
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Following up on my application"
            className={FIELD_INPUT}
            autoFocus={Boolean(seed.to) && !seed.subject}
          />
        </div>
        <div className={FIELD_ROW}>
          <label htmlFor={`${ids}-role`} className={FIELD_LABEL}>
            <span className="inline-flex items-center gap-1">
              <BriefcaseIcon className="h-3 w-3" aria-hidden />
              Role
            </span>
          </label>
          <select
            id={`${ids}-role`}
            value={applicationId}
            onChange={(e) => setApplicationId(e.target.value)}
            disabled={apps === null}
            className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-ink outline-none"
          >
            <option value="">Not about a tracked role</option>
            {applicationId && apps !== null && !app ? (
              <option value={applicationId}>This role</option>
            ) : null}
            {(apps ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.jobTitle || 'Untitled role'}
                {item.jobCompany ? ` · ${item.jobCompany}` : ''}
              </option>
            ))}
          </select>
        </div>
        <label htmlFor={`${ids}-body`} className="sr-only">
          Message
        </label>
        <textarea
          ref={bodyRef}
          id={`${ids}-body`}
          value={body}
          onChange={(e) => {
            touchedBody.current = true;
            setBody(e.target.value);
            setPlaceholderSendArmed(false);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              handleSend();
            }
          }}
          placeholder="Write your message, or start from a template."
          className="min-h-[220px] w-full flex-1 resize-y bg-transparent px-4 py-3 text-[13.5px] leading-relaxed text-ink outline-none placeholder:text-ink3"
          rows={10}
          autoFocus={Boolean(seed.to && seed.subject)}
        />
        {placeholders.length > 0 ? (
          <p
            role={placeholderSendArmed ? 'alert' : undefined}
            className="px-4 pb-1 text-[11.5px] text-warn"
          >
            {placeholderSendArmed
              ? `Still has ${placeholders.join(', ')}. Send again to send it as is.`
              : `Fill in ${placeholders.join(', ')} before sending.`}
          </p>
        ) : null}
        <div className="jobs-dialog__foot !justify-between">
          <TemplateInserter onSelect={handleTemplateSelect} />
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 text-[11.5px] text-ink3 sm:inline-flex">
              <span className="mx-kbd">{MOD_KEY_LABEL}</span>
              <span className="mx-kbd">↵</span>
            </span>
            <button tabIndex={0} type="button" onClick={requestClose} className="jobs-btn-soft">
              Cancel
            </button>
            <button
              tabIndex={sendingOff ? -1 : 0}
              type="submit"
              className={cn('jobs-btn-hue', sendingOff && 'opacity-50')}
              disabled={sendingOff}
            >
              <InboxDirectIcon className="h-3.5 w-3.5" />
              <span>Send message</span>
            </button>
          </div>
        </div>
      </form>
    </PipelineDialog>
  );
}
