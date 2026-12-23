import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BellRingIcon, CircleSlashIcon, PenLineIcon, SendIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { FollowUpDraftButton } from './FollowUpDraftButton';
import { clearDraft, readDraft, writeDraft } from './mailDrafts';
import {
  TemplateInserter,
  fillTemplate,
  unfilledPlaceholders,
  type QuickTemplate,
} from './TemplateInserter';
import { MOD_KEY_LABEL, NUDGE_AFTER_DAYS } from './mailUi';

/** A short, polite nudge for a conversation that went quiet. */
export function nudgeBody(recipient: string, sender: string, days: number): string {
  const hello = recipient ? `Hi ${recipient},` : 'Hi,';
  const weeks = Math.round(days / 7);
  const when = days >= 7 ? `${weeks} week${weeks === 1 ? '' : 's'} ago` : `${days} days ago`;
  return `${hello}\n\nI wanted to follow up on my note from ${when}. I’m still very interested and happy to share anything else that would help.\n\nThanks for your time,\n${sender || '[My Name]'}`;
}

export function appendSignature(body: string, signature: string): string {
  const sig = signature.trim();
  if (!sig || body.includes(sig)) return body;
  return `${body.trimEnd()}\n\n${sig}`;
}

const SMART_REPLY_CHIPS: readonly {
  id: string;
  label: string;
  build: (recipient: string, sender: string) => string;
}[] = [
  {
    id: 'confirm',
    label: 'Confirm interview',
    build: (recipient, sender) =>
      `${recipient ? `Hi ${recipient},` : 'Hi,'}\n\nThank you for reaching out — I’d love to connect for the interview. I’m available Tuesday through Thursday between 10:00 AM and 4:00 PM local time, or feel free to suggest a slot that works best for your team.\n\nBest regards,\n${sender || '[My Name]'}`,
  },
  {
    id: 'comp-jd',
    label: 'Ask salary & JD',
    build: (recipient, sender) =>
      `${recipient ? `Hi ${recipient},` : 'Hi,'}\n\nThanks for getting in touch! Before we schedule a call, could you share the full job description and the target compensation range for this role so I can confirm we’re aligned?\n\nBest,\n${sender || '[My Name]'}`,
  },
  {
    id: 'checkin',
    label: 'Polite check-in',
    build: (recipient, sender) =>
      `${recipient ? `Hi ${recipient},` : 'Hi,'}\n\nI hope your week is going well. I wanted to briefly check in on next steps and timeline for the role — I remain very excited about the opportunity.\n\nThank you,\n${sender || '[My Name]'}`,
  },
  {
    id: 'decline',
    label: 'Decline gracefully',
    build: (recipient, sender) =>
      `${recipient ? `Hi ${recipient},` : 'Hi,'}\n\nThank you so much for your time and consideration. I’ve decided to focus on opportunities that align more closely with my current direction, so I’d like to step out of the process, and I hope our paths cross again.\n\nWarm regards,\n${sender || '[My Name]'}`,
  },
];

/**
 * The reply box under a conversation. The draft saves on this device as you
 * type (per conversation), placeholders left by a template hold the first
 * Send, and ⌘/Ctrl+Enter sends. Sending hands the body to the host, which
 * queues it in the undo-send outbox and clears the draft.
 */
export function MailComposer({
  draftKey,
  placeholder,
  recipientName,
  senderName,
  signature,
  applicationId,
  awaitingDays,
  focusToken,
  reloadToken,
  error,
  blocked,
  onSend,
}: {
  draftKey: string;
  placeholder: string;
  /** First name for a template's [Name], when the sender looks like a person. */
  recipientName: string;
  senderName: string;
  signature: string;
  /** Linked application: offers an AI-drafted follow-up. */
  applicationId?: string | undefined;
  /** Days the candidate has waited on a reply; offers a nudge past NUDGE_AFTER_DAYS. */
  awaitingDays?: number | undefined;
  /** Bumped by the `r` shortcut to focus the box. */
  focusToken?: number;
  /** Bumped when the host restored a draft (Undo send) so the box re-reads it. */
  reloadToken?: number;
  error?: string | null;
  /**
   * Why a reply cannot go out right now (sending is off, or the apply address
   * is not set up). Writing still works and saves as a draft; Send waits.
   */
  blocked?: ReactNode;
  onSend: (body: string) => void;
}) {
  const [reply, setReply] = useState(() => readDraft(draftKey));
  const [useSignature, setUseSignature] = useState(true);
  const [armed, setArmed] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const placeholders = useMemo(() => unfilledPlaceholders(reply), [reply]);
  const hasSignature = Boolean(signature.trim());

  useEffect(() => {
    setReply(readDraft(draftKey));
    setArmed(false);
  }, [draftKey, reloadToken]);

  useEffect(() => {
    if (focusToken) ref.current?.focus();
  }, [focusToken]);

  // Undo send hands the reply back: put the writer in it, where the outbox bar's focus went away.
  useEffect(() => {
    if (reloadToken) ref.current?.focus();
  }, [reloadToken]);

  const update = (next: string) => {
    setReply(next);
    setArmed(false);
    writeDraft(draftKey, next);
  };

  // A follow-up draft lands seconds after its click; it joins what was typed meanwhile.
  const latestReply = useRef(reply);
  latestReply.current = reply;
  const insert = (text: string) => {
    const current = latestReply.current;
    const next = current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
    latestReply.current = next;
    update(next);
    requestAnimationFrame(() => ref.current?.focus());
  };

  const send = () => {
    const body = reply.trim();
    if (!body || blocked) return;
    if (placeholders.length > 0 && !armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    const finalBody = hasSignature && useSignature ? appendSignature(body, signature) : body;
    setReply('');
    clearDraft(draftKey);
    onSend(finalBody);
  };

  const showNudge = awaitingDays != null && awaitingDays >= NUDGE_AFTER_DAYS && !reply.trim();

  return (
    <div className="mx-composer mx-composer--reply">
      {showNudge ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px]"
          data-hue="orange"
          style={{ background: 'color-mix(in oklab, var(--jh) 10%, var(--surface))' }}
        >
          <BellRingIcon className="h-3.5 w-3.5 text-[var(--jh)]" aria-hidden />
          <span className="min-w-0 flex-1 text-ink2">
            No reply in {awaitingDays} days. A short nudge often gets one.
          </span>
          <button
            tabIndex={0}
            type="button"
            className="mx-text-btn"
            onClick={() => insert(nudgeBody(recipientName, senderName, awaitingDays ?? 0))}
          >
            Write a nudge
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <TemplateInserter
          onSelect={(tpl: QuickTemplate) =>
            insert(fillTemplate(tpl.body, { recipient: recipientName, sender: senderName }))
          }
        />
        {applicationId ? (
          // Per conversation: threads sharing an application never get each other's draft.
          <FollowUpDraftButton
            key={`${draftKey}:${applicationId}`}
            applicationId={applicationId}
            onDraft={insert}
          />
        ) : null}
        {hasSignature ? (
          <button
            tabIndex={0}
            type="button"
            className="mx-chip"
            aria-pressed={useSignature}
            data-hue={useSignature ? 'teal' : undefined}
            title={
              useSignature
                ? 'Your signature is added when you send'
                : 'Sending without your signature'
            }
            onClick={() => setUseSignature((value) => !value)}
          >
            <PenLineIcon className="h-3 w-3" aria-hidden />
            Signature
          </button>
        ) : null}
        {/* Quick replies share the tools row: one line above the box, not two. */}
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="1-click smart recruiter reply chips"
        >
          {SMART_REPLY_CHIPS.map((chip) => (
            <button
              tabIndex={0}
              key={chip.id}
              type="button"
              onClick={() => insert(chip.build(recipientName, senderName))}
              className="mx-chip text-[11px]"
            >
              {chip.label}
            </button>
          ))}
        </div>
        {reply.trim() ? (
          <span className="ml-auto text-[11px] text-ink3" aria-live="polite">
            Draft saved
          </span>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-[11.5px] text-bad">
          {error}
        </p>
      ) : null}
      {placeholders.length > 0 ? (
        <p role={armed ? 'alert' : undefined} className="text-[11.5px] text-warn">
          {armed
            ? `Still has ${placeholders.join(', ')}. Send again to send it as is.`
            : `Fill in ${placeholders.join(', ')} before sending.`}
        </p>
      ) : null}
      <textarea
        ref={ref}
        value={reply}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            send();
          }
        }}
        rows={3}
        placeholder={placeholder}
        aria-label="Reply body"
      />
      {/* Send leads the row, where a mail client puts it — the bottom-right corner
          is shared with the page's floating feedback button, which covered it. */}
      <div className="flex items-center gap-2">
        <button
          tabIndex={0}
          type="button"
          className={cn('jobs-btn-hue', (!reply.trim() || blocked) && 'opacity-50')}
          disabled={!reply.trim() || Boolean(blocked)}
          title={`Send (${MOD_KEY_LABEL}+Enter)`}
          onClick={send}
        >
          <SendIcon className="h-3.5 w-3.5" aria-hidden />
          Send reply
        </button>
        {blocked ? (
          // Beside the disabled Send, where the reader looks: one line, not a box above the reply.
          <p
            role="status"
            className="flex min-w-0 flex-1 items-start gap-1.5 text-[11.5px] leading-snug text-ink2 [&_a]:font-semibold [&_a]:text-ink [&_a]:underline"
          >
            <CircleSlashIcon className="mt-px h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0">{blocked}</span>
          </p>
        ) : (
          <span className="hidden items-center gap-0.5 text-[11px] text-ink3 sm:inline-flex">
            <span className="mx-kbd">{MOD_KEY_LABEL}</span>
            <span className="mx-kbd">↵</span>
          </span>
        )}
        {hasSignature && useSignature && !blocked ? (
          <span className="hidden min-w-0 flex-1 truncate text-[11px] text-ink3 sm:block">
            Signs off with: {signature.trim().split('\n')[0]}
          </span>
        ) : null}
      </div>
    </div>
  );
}
