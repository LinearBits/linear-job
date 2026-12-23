import type { RefObject } from 'react';
import { ChevronLeftIcon, MessagesSquareIcon, SendIcon, SparklesIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import type { EmployerMessageThreadDetail } from '@jobs/platform/api/employerApi';
import {
  ErrorState,
  LoadingState,
  Monogram,
  compactInputClass,
  formatEmployerTimestamp,
  textareaClass,
} from './employerUi';

export const REPLY_TEMPLATES = [
  {
    id: 'screening',
    label: 'Invite to screening',
    body: 'Hi {candidate},\n\nThank you for your interest. We would like to move you to the next step and schedule a short screening conversation. Please share a few times that work well for you.\n\nBest,\nThe hiring team',
  },
  {
    id: 'interview',
    label: 'Interview preparation',
    body: 'Hi {candidate},\n\nWe are looking forward to your interview. We will focus on your experience, how you approach decisions, and time for your questions. Let us know if you need any accommodations.\n\nBest,\nThe hiring team',
  },
  {
    id: 'update',
    label: 'Process update',
    body: 'Hi {candidate},\n\nA quick update: your application is still under active review. Thank you for your patience; we will share the next decision as soon as we can.\n\nBest,\nThe hiring team',
  },
] as const;

/** How an outbound message got to the candidate, in words (never the stored key). */
const DELIVERY_LABELS: Record<string, string> = {
  queued: 'Sending',
  sending: 'Sending',
  sent: 'Sent by email',
  delivered: 'Delivered',
  received: 'Delivered in LinearBits',
  failed: 'Failed to send',
};

export function deliveryLabel(status: string | null | undefined): string {
  if (!status) return '';
  return DELIVERY_LABELS[status] ?? '';
}

export function EmployerInboxThreadView({
  selectedId,
  selected,
  threadLoading,
  threadError,
  hasThreads,
  reply,
  sending,
  messagesRef,
  onClose,
  onRetry,
  onReplyChange,
  onSendReply,
  onResend,
  onApplyTemplate,
}: {
  selectedId: string;
  selected: EmployerMessageThreadDetail | null;
  threadLoading: boolean;
  threadError: string;
  hasThreads: boolean;
  reply: string;
  sending: boolean;
  messagesRef: RefObject<HTMLOListElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onReplyChange: (next: string) => void;
  onSendReply: () => void;
  onResend: (body: string) => void;
  onApplyTemplate: (templateId: string) => void;
}) {
  return (
    <section className={`${selectedId ? 'block' : 'hidden md:block'} min-h-0 min-w-0`}>
      {!selectedId ? (
        <div className="grid min-h-48 place-content-center justify-items-center gap-1.5 px-4 text-center md:h-full">
          <MessagesSquareIcon className="size-5 text-ink3" aria-hidden />
          <p className="text-[13px] font-medium text-ink2">
            {hasThreads ? 'Pick a conversation' : 'Nothing to read yet'}
          </p>
          <p className="max-w-[32ch] text-[length:var(--fs-xs)] text-ink3">
            {hasThreads
              ? 'Read the thread and reply here; your team sees every message.'
              : 'Candidate replies to your roles land here.'}
          </p>
        </div>
      ) : null}
      {selectedId && threadLoading ? (
        <div>
          <Button size="xs" variant="quiet" className="m-3 mb-0 md:hidden" onClick={onClose}>
            <ChevronLeftIcon className="size-4" aria-hidden />
            Back to conversations
          </Button>
          <LoadingState label="Loading conversation…" />
        </div>
      ) : null}
      {selectedId && !threadLoading && threadError && !selected ? (
        <div className="p-3">
          <Button size="xs" variant="quiet" className="mb-2 md:hidden" onClick={onClose}>
            <ChevronLeftIcon className="size-4" aria-hidden />
            Back to conversations
          </Button>
          <ErrorState message={threadError} onRetry={onRetry} />
        </div>
      ) : null}
      {selected ? (
        <div className="flex h-full min-h-[30rem] flex-col md:min-h-0">
          <header className="border-b border-[var(--jobs-hairline)] px-3 py-2">
            <div className="flex items-center gap-2.5">
              <Button
                size="icon"
                variant="quiet"
                className="-ml-2 md:hidden"
                aria-label="Back to conversations"
                onClick={onClose}
              >
                <ChevronLeftIcon className="size-4" aria-hidden />
              </Button>
              <Monogram
                name={selected.applicantName || selected.participantEmail || 'Candidate'}
                size="md"
              />
              <div className="min-w-0">
                <h3 className="truncate text-[13px] font-semibold text-ink">{selected.subject}</h3>
                <p className="truncate text-[length:var(--fs-xs)] text-ink3">
                  {[
                    selected.applicantName || selected.participantEmail || 'Candidate',
                    selected.applicantName ? selected.participantEmail : null,
                    selected.jobTitle,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </div>
          </header>
          <ol ref={messagesRef} className="flex-1 space-y-2 overflow-y-auto p-3">
            {selected.messages.map((message) => {
              const outbound = message.direction === 'outbound';
              const senderLabel = outbound
                ? message.senderName || 'Your team'
                : message.senderName ||
                  selected.applicantName ||
                  selected.participantEmail ||
                  'Candidate';
              const failed = outbound && message.deliveryStatus === 'failed';
              return (
                <li
                  key={message.id}
                  className={`max-w-[min(85%,42rem)] rounded-xl px-3 py-2 text-[13px] leading-relaxed ${
                    outbound
                      ? 'ml-auto bg-accent text-[var(--accent-contrast)]'
                      : 'bg-panel2 text-ink2'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{message.body}</p>
                  <p className={`mt-1 text-[0.65rem] ${outbound ? 'opacity-75' : 'text-ink3'}`}>
                    <span className="font-semibold">{senderLabel}</span>
                    {' · '}
                    {formatEmployerTimestamp(message.sentAt)}
                    {outbound && deliveryLabel(message.deliveryStatus) ? (
                      <>
                        {' '}
                        · {deliveryLabel(message.deliveryStatus)}
                        {failed ? (
                          <button
                            tabIndex={0}
                            type="button"
                            aria-label="Resend message"
                            className="ml-2 font-semibold underline underline-offset-2 disabled:opacity-60"
                            disabled={sending}
                            onClick={() => onResend(message.body)}
                          >
                            Resend
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </p>
                </li>
              );
            })}
          </ol>
          <div className="border-t border-edge p-3" data-feedback-yield>
            {threadError ? (
              <p role="alert" className="mb-2 text-xs text-bad">
                {threadError}
              </p>
            ) : null}
            <textarea
              aria-label="Reply to candidate"
              className={cn(textareaClass, 'min-h-20 md:max-h-48')}
              value={reply}
              maxLength={20_000}
              onChange={(event) => onReplyChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                if (reply.trim() && !sending) onSendReply();
              }}
              placeholder="Write a clear, respectful reply… (⌘↵ to send)"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="relative min-w-0 flex-1 sm:max-w-60">
                <span className="sr-only">Reply template</span>
                <SparklesIcon
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                  aria-hidden
                />
                <select
                  className={cn(compactInputClass, 'pl-8')}
                  value=""
                  onChange={(event) => onApplyTemplate(event.target.value)}
                >
                  <option value="">Use a template</option>
                  {REPLY_TEMPLATES.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.label}
                    </option>
                  ))}
                </select>
              </label>
              <span className="ml-auto text-xs tabular-nums text-ink3">
                {/* The count only matters near the limit. */}
                {reply.length > 16_000 ? `${reply.length.toLocaleString()} / 20,000` : null}
              </span>

              <Button
                variant="primary"
                loading={sending}
                disabled={!reply.trim()}
                onClick={onSendReply}
              >
                <SendIcon className="size-4" aria-hidden />
                Send reply
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
