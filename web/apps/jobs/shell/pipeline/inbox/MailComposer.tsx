import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BellRingIcon, CircleSlashIcon, PenLineIcon, SendIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { cn } from '@/lib/utils/cn';
import { letterPlaceholderFields } from '@jobs/shell/apply/cover-letters/letterPlaceholders';
import { FollowUpDraftButton } from './FollowUpDraftButton';
import { clearDraft, readDraft, writeDraft } from './mailDrafts';
import { appendSignature, nameFromSignature } from './mailSignature';
import { TemplateInserter, type InsertRequest } from './TemplateInserter';
import { MOD_KEY_LABEL, NUDGE_AFTER_DAYS } from './mailUi';

/** How long ago they wrote, in the words a person would use. */
export function waitingFor(days: number): string {
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  const weeks = Math.round(days / 7);
  return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
}

const NUDGE_TEMPLATE_ID = 'reply/check-in';

/** One-click replies. Each is a template of the shared library. */
const SMART_REPLIES = [
  { id: 'reply/confirm-time', label: 'Confirm interview' },
  { id: 'reply/ask-pay', label: 'Ask about pay' },
  { id: NUDGE_TEMPLATE_ID, label: 'Ask for an update' },
  { id: 'reply/not-interested', label: 'Decline politely' },
] as const;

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
  role = '',
  company = '',
  stage,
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
  /** First name for a template's greeting, when the sender looks like a person. */
  recipientName: string;
  senderName: string;
  /** The role and company this conversation is about, when it is linked to one. */
  role?: string | undefined;
  company?: string | undefined;
  /** The stage of that application: its templates come first. */
  stage?: string | undefined;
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
  const [templateRequest, setTemplateRequest] = useState<InsertRequest | null>(null);
  const placeholders = useMemo(() => letterPlaceholderFields(reply), [reply]);
  const known = useMemo(
    () => ({
      contact: recipientName,
      myName: senderName || nameFromSignature(signature),
      role,
      company,
    }),
    [company, recipientName, role, senderName, signature],
  );
  const hasSignature = Boolean(signature.trim());

  useEffect(() => {
    setReply(readDraft(draftKey));
    setArmed(false);
    setTemplateRequest(null);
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
  const latestKey = useRef(draftKey);
  latestKey.current = draftKey;
  const insert = (text: string) => {
    const current = latestReply.current;
    const next = current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
    latestReply.current = next;
    update(next);
    requestAnimationFrame(() => ref.current?.focus());
  };

  // A template that needs an answer, such as when you are free, asks for it first.
  const fillReply = async (id: string, extra: TemplateValues = {}) => {
    const { quickReply } = await import('@jobs/shell/apply/templates/quickFill');
    // Another conversation may have been opened while the library loaded.
    if (latestKey.current !== draftKey) return;
    const filled = quickReply(id, { ...known, ...extra });
    if (filled) insert(filled.body);
    else setTemplateRequest({ kind: 'fill', id, known: extra });
  };
  const checkIn = () =>
    void fillReply(
      NUDGE_TEMPLATE_ID,
      awaitingDays ? { waiting: waitingFor(awaitingDays) } : undefined,
    );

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
          <button tabIndex={0} type="button" className="mx-text-btn" onClick={checkIn}>
            Write a nudge
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <TemplateInserter
          request={templateRequest}
          onRequest={setTemplateRequest}
          channel="reply"
          stage={stage}
          known={known}
          contextLabel="From this conversation"
          current={() => ({ subject: '', body: latestReply.current })}
          onInsert={(text) => insert(text.body)}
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
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick replies">
          {SMART_REPLIES.map((chip) => (
            <button
              tabIndex={0}
              key={chip.id}
              type="button"
              onClick={() => (chip.id === NUDGE_TEMPLATE_ID ? checkIn() : void fillReply(chip.id))}
              className="mx-chip text-[12px]"
            >
              {chip.label}
            </button>
          ))}
        </div>
        {reply.trim() ? (
          <span className="ms-auto text-[12px] text-ink3" aria-live="polite">
            Draft saved
          </span>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-bad">
          {error}
        </p>
      ) : null}
      {placeholders.length > 0 ? (
        <p role={armed ? 'alert' : undefined} className="text-[12px] text-warn">
          {armed
            ? `Still has ${placeholders.join(', ')}. Send again to send it as is.`
            : `Fill in ${placeholders.join(', ')} before sending.`}
        </p>
      ) : null}
      <textarea
        ref={ref}
        id={`mail-reply-${draftKey}`}
        name="replyBody"
        value={reply}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            if (!event.repeat) send();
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
          // The second click of a double-click is not an answer to the warning it raised.
          onClick={(event) => {
            if (event.detail < 2) send();
          }}
        >
          <SendIcon className="h-3.5 w-3.5" aria-hidden />
          Send reply
        </button>
        {blocked ? (
          // Beside the disabled Send, where the reader looks: one line, not a box above the reply.
          <p
            role="status"
            className="flex min-w-0 flex-1 items-start gap-1.5 text-[12px] leading-snug text-ink2 [&_a]:font-semibold [&_a]:text-ink [&_a]:underline"
          >
            <CircleSlashIcon className="mt-px h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0">{blocked}</span>
          </p>
        ) : (
          <span className="hidden items-center gap-0.5 text-[12px] text-ink3 sm:inline-flex">
            <span className="mx-kbd">{MOD_KEY_LABEL}</span>
            <span className="mx-kbd">↵</span>
          </span>
        )}
        {hasSignature && useSignature && !blocked ? (
          <span className="hidden min-w-0 flex-1 truncate text-[12px] text-ink3 sm:block">
            Signs off with: {signature.trim().split('\n')[0]}
          </span>
        ) : null}
      </div>
    </div>
  );
}
