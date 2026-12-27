import type { RefObject } from 'react';
import { ChevronLeftIcon, MessagesSquareIcon, SendIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import type { EmployerMessageThreadDetail } from '@jobs/platform/api/employerApi';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { gapList, templateGaps } from '@jobs/shell/hub/templates/textTemplates';
import {
  ErrorState,
  LoadingState,
  Monogram,
  formatEmployerTimestamp,
  textareaClass,
} from './employerUi';
import { REPLY_TEMPLATES, REPLY_TEMPLATE_CATEGORIES } from './replyTemplates';

const REPLY_MAX_LENGTH = 20_000;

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
  templateContext,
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
  /** What a reply template can fill by itself: the candidate, the role and the sender. */
  templateContext: TemplateValues;
}) {
  const gaps = templateGaps(reply);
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
              maxLength={REPLY_MAX_LENGTH}
              onChange={(event) => onReplyChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                if (reply.trim() && !sending && gaps.length === 0) onSendReply();
              }}
              placeholder="Write a clear, respectful reply… (⌘↵ to send)"
            />
            {gaps.length > 0 ? (
              <p role="status" className="mt-1.5 text-xs text-warn">
                Fill in {gapList(gaps)} before you send. Look for the double brackets.
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <TextTemplateTools
                key={selectedId}
                surface="employer-replies"
                templates={REPLY_TEMPLATES}
                categories={REPLY_TEMPLATE_CATEGORIES}
                context={templateContext}
                noun="reply"
                value={reply}
                onChange={onReplyChange}
                maxLength={REPLY_MAX_LENGTH}
                disabled={sending}
              />
              <span className="ml-auto text-xs tabular-nums text-ink3">
                {/* The count only matters near the limit. */}
                {reply.length > 16_000 ? `${reply.length.toLocaleString()} / 20,000` : null}
              </span>

              <Button
                variant="primary"
                loading={sending}
                disabled={!reply.trim() || gaps.length > 0}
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
