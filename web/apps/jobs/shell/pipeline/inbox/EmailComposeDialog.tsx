import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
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
import type { WritingPayload } from '@jobs/shell/apply/templates/jobTemplateTypes';
import { letterPlaceholderFields } from '@jobs/shell/apply/cover-letters/letterPlaceholders';
import { PipelineDialog, PipelineDialogCancel } from '../PipelineDialog';
import { getMailSignature } from './mailActionsApi';
import { queueMailSend, restoreComposeDraft } from './mailOutbox';
import { MOD_KEY_LABEL } from './mailUi';
import { MAIL_SIGNATURE_QUERY_KEY, appendSignature, nameFromSignature } from './mailSignature';
import { TemplateInserter, recipientFirstName, type InsertRequest } from './TemplateInserter';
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
  /** Signs a template; loaded with the address when omitted. */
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

/** The signature is added to every mail, so a template should not hold it. */
function leaveOutSignature(body: string, signature: string): string {
  const sig = signature.trim();
  return (sig ? body.replace(sig, '') : body).trim();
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
  const runtime = useAppRuntime();
  const ids = useId();
  const [seed] = useState<ComposeInitial>(() => initial ?? {});
  const restoredDraft = seed.restored === true;
  const [to, setTo] = useState(seed.to ?? '');
  const [subject, setSubject] = useState(seed.subject ?? '');
  const [body, setBody] = useState(seed.body ?? '');
  const [applicationId, setApplicationId] = useState(seed.applicationId ?? '');
  const [error, setError] = useState<string | null>(null);
  const placeholders = useMemo(
    () => letterPlaceholderFields(`${subject}\n${body}`),
    [body, subject],
  );
  const [templateRequest, setTemplateRequest] = useState<InsertRequest | null>(null);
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

  const healthQuery = useQuery(
    {
      queryKey: ['jobs', 'apply-inbox-health'],
      queryFn: () => getApplyInboxHealth(),
      enabled: !senderAddress,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const identity = {
    address: senderAddress ?? healthQuery.data?.address ?? '',
    name: senderName ?? healthQuery.data?.name ?? '',
  };
  const checkedOff = !senderAddress && healthQuery.data?.checks?.outboundSender === false;
  // A send here would only come back refused; say so before anything is written.
  const sendingOff = sendingUnavailable ?? checkedOff;

  const signatureQuery = useQuery(
    {
      queryKey: MAIL_SIGNATURE_QUERY_KEY,
      queryFn: ({ signal }) => getMailSignature(signal),
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const loadedSignature = signatureQuery.data ?? '';
  useEffect(() => {
    if (!loadedSignature.trim() || touchedBody.current) return;
    setBody((prev) => withSignature(prev, loadedSignature));
    // Writing starts above the signature, not under it.
    requestAnimationFrame(() => {
      const el = bodyRef.current;
      if (el && document.activeElement === el && !touchedBody.current) el.setSelectionRange(0, 0);
    });
  }, [loadedSignature]);

  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'applications-page', 100],
      queryFn: async () => (await fetchApplicationsPage(100))?.applications ?? [],
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const apps: Application[] | null = appsQuery.isPending ? null : (appsQuery.data ?? []);

  const app = apps?.find((item) => item.id === applicationId) ?? null;
  const name = senderName || identity.name;
  const address = senderAddress || identity.address;

  const known = useMemo(
    () => ({
      contact: recipientFirstName(to.replace(/<.*$/, ''), to),
      myName: name || nameFromSignature(loadedSignature),
      role: app?.jobTitle,
      company: app?.jobCompany,
    }),
    [app, loadedSignature, name, to],
  );

  const insertTemplate = (text: WritingPayload) => {
    if (text.subject && !subject.trim()) setSubject(text.subject);
    setPlaceholderSendArmed(false);
    touchedBody.current = true;
    setBody((prev) => {
      // The template goes under what is written and above the signature.
      const sig = loadedSignature.trim();
      const signed = sig !== '' && prev.trimEnd().endsWith(sig);
      const written = (signed ? prev.trimEnd().slice(0, -sig.length) : prev).trim();
      const next = written ? `${written}\n\n${text.body}` : text.body;
      return signed ? appendSignature(next, sig) : next;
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
    if (!cleanBody || !leaveOutSignature(body, loadedSignature)) {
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
    queueMailSend(
      {
        label: `To ${cleanTo}`,
        run: () => sendMail(payload),
        onSent: (sent) => onSent?.(sent.thread?.id ? sent.thread : undefined),
        onUndo: () => {
          // The outbox bar reopens it (this dialog and its host may be gone by
          // now), as written and under this application, never another's prefill.
          restoreComposeDraft(
            {
              to,
              subject,
              body,
              ...(applicationId ? { applicationId } : {}),
              ...(payload.jobId ? { jobId: payload.jobId } : {}),
            },
            runtime,
          );
        },
        ...(sendDelayMs != null ? { delayMs: sendDelayMs } : {}),
      },
      runtime,
    );
    onClose();
  };

  return (
    <PipelineDialog
      title="New message"
      hue="amber"
      loading={healthQuery.isFetching || signatureQuery.isFetching}
      description={
        app
          ? `About ${app.jobTitle || 'a role'}${app.jobCompany ? ` at ${app.jobCompany}` : ''}`
          : undefined
      }
      icon={PenSquareIcon}
      onClose={onClose}
      dirty={dirty}
      discardBody="This message has not been sent."
      padded
      bodyClassName="!p-0 flex flex-col"
      className="max-w-2xl"
      shortcutHint={
        <TemplateInserter
          request={templateRequest}
          onRequest={setTemplateRequest}
          channel="email"
          stage={app?.status}
          known={known}
          contextLabel={app ? 'From this application' : 'From this message'}
          withSubject
          current={() => ({ subject, body: leaveOutSignature(body, loadedSignature) })}
          onInsert={insertTemplate}
        />
      }
      footer={
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1 text-[12px] text-ink3 sm:inline-flex">
            <kbd className="jobs-kbd">{MOD_KEY_LABEL}</kbd>
            <kbd className="jobs-kbd">↵</kbd>
          </span>
          <PipelineDialogCancel />
          <button
            tabIndex={sendingOff ? -1 : 0}
            type="submit"
            form={`${ids}-form`}
            onClick={(event) => {
              if (event.detail > 1) event.preventDefault();
            }}
            className={cn('jobs-btn-hue', sendingOff && 'opacity-50')}
            disabled={sendingOff}
          >
            <InboxDirectIcon className="h-3.5 w-3.5" />
            <span>Send message</span>
          </button>
        </div>
      }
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
      <form
        id={`${ids}-form`}
        onSubmit={handleSend}
        onKeyDown={(event) => {
          // Enter held down in a field would send again before the warning is read.
          if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
          }
        }}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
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
            name="to"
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
            name="subject"
            type="text"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setPlaceholderSendArmed(false);
            }}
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
            name="applicationId"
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
          name="body"
          value={body}
          onChange={(e) => {
            touchedBody.current = true;
            setBody(e.target.value);
            setPlaceholderSendArmed(false);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              if (!event.repeat) handleSend();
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
            className="px-4 pb-2 text-[12px] text-warn"
          >
            {placeholderSendArmed
              ? `Still has ${placeholders.join(', ')}. Send again to send it as is.`
              : `Fill in ${placeholders.join(', ')} before sending.`}
          </p>
        ) : null}
      </form>
    </PipelineDialog>
  );
}
