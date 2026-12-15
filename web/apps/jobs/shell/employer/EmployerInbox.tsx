import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, MessagesSquare, Search, Send, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { track } from '@/lib/analytics/track';
import {
  getEmployerMessageThread,
  isEmployerCapabilityUnavailable,
  listEmployerMessageThreads,
  replyToEmployerMessageThread,
  type EmployerMessageThread,
  type EmployerMessageThreadDetail,
  type EmployerOrganization,
} from '@jobs/platform/api/employerApi';
import {
  EmptyState,
  EmployerPageHeader,
  EmployerPanel,
  ErrorState,
  LoadingState,
  Monogram,
  compactError,
  compactInputClass,
  formatEmployerTimestamp,
  segmentClass,
  segmentTrackClass,
  textareaClass,
} from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import { useSettledSearch } from './useSettledSearch';

const REPLY_TEMPLATES = [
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

const INBOX_PAGE_SIZE = 50;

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

function createReplyIdempotencyKey(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `employer-reply-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function EmployerInbox({
  organization,
  onRouteChange,
  refreshVersion = 0,
  initialInboxThreadId,
  onInboxThreadOpened,
}: {
  organization: EmployerOrganization;
  onRouteChange?: (route: EmployerWorkspaceRoute) => void;
  refreshVersion?: number;
  initialInboxThreadId?: string | null | undefined;
  onInboxThreadOpened?: ((threadId: string) => void) | undefined;
}) {
  const [threads, setThreads] = useState<EmployerMessageThread[]>([]);
  const [totalThreads, setTotalThreads] = useState(0);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [page, setPage] = useState(0);
  const { query, search, setQuery, searchNow } = useSettledSearch();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState<EmployerMessageThreadDetail | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingThreads, setSendingThreads] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const listRequestRef = useRef(0);
  const threadRequestRef = useRef(0);
  const messagesRef = useRef<HTMLOListElement>(null);
  const hasLoadedRef = useRef(false);
  const replyAttemptsRef = useRef<
    Record<
      string,
      {
        body: string;
        key: string;
      }
    >
  >({});
  const initialThreadAttemptRef = useRef('');
  const previousRefreshVersionRef = useRef(refreshVersion);
  const verified =
    organization.verificationStatus === 'verified' ||
    organization.verificationStatus === 'manual_verified';

  const load = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    if (!hasLoadedRef.current) setLoading(true);
    else setRefreshing(true);
    setError('');
    setUnavailable(false);
    if (!verified) {
      setThreads([]);
      setTotalThreads(0);
      setUnreadTotal(0);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const result = await listEmployerMessageThreads(organization.id, {
        ...(search ? { q: search } : {}),
        ...(unreadOnly ? { unreadOnly: true } : {}),
        limit: INBOX_PAGE_SIZE,
        offset: page * INBOX_PAGE_SIZE,
      });
      if (requestId !== listRequestRef.current) return;
      setThreads(result.items);
      setTotalThreads(result.total);
      setUnreadTotal(result.unreadTotal);
    } catch (nextError) {
      if (requestId !== listRequestRef.current) return;
      if (isEmployerCapabilityUnavailable(nextError)) setUnavailable(true);
      else setError(compactError(nextError));
    } finally {
      if (requestId === listRequestRef.current) {
        hasLoadedRef.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [organization.id, page, search, unreadOnly, verified]);

  useEffect(() => {
    setPage(0);
  }, [organization.id, search, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load, refreshVersion]);

  const openThread = useCallback(
    async (id: string, preserveContent = false) => {
      const requestId = ++threadRequestRef.current;
      setSelectedId(id);
      if (!preserveContent) {
        setSelected(null);
        setThreadLoading(true);
      }
      setThreadError('');
      try {
        const next = await getEmployerMessageThread(organization.id, id);
        if (requestId !== threadRequestRef.current) return;
        const summary = threads.find((thread) => thread.id === id);
        const wasUnread = (summary?.unreadCount ?? next.unreadCount) > 0;
        setSelected(
          summary
            ? { ...next, ...summary, unreadCount: 0, messages: next.messages }
            : { ...next, unreadCount: 0 },
        );
        setThreads((current) =>
          unreadOnly
            ? current.filter((thread) => thread.id !== id)
            : current.map((thread) => (thread.id === id ? { ...thread, unreadCount: 0 } : thread)),
        );
        if (wasUnread) {
          setUnreadTotal((current) => Math.max(0, current - 1));
          if (unreadOnly) setTotalThreads((current) => Math.max(0, current - 1));
        }
        onInboxThreadOpened?.(id);
      } catch (nextError) {
        if (requestId !== threadRequestRef.current) return;
        // Surface the failure and let the user retry loading the thread explicitly
        // rather than silently firing a second request here.
        setThreadError(compactError(nextError));
      } finally {
        if (requestId === threadRequestRef.current) setThreadLoading(false);
      }
    },
    [onInboxThreadOpened, organization.id, threads, unreadOnly],
  );

  const closeThread = useCallback(() => {
    threadRequestRef.current += 1;
    setSelectedId('');
    setSelected(null);
    setThreadLoading(false);
  }, []);

  useEffect(() => {
    const threadId = initialInboxThreadId?.trim() ?? '';
    if (!threadId) {
      initialThreadAttemptRef.current = '';
      return;
    }
    if (initialThreadAttemptRef.current === threadId) return;
    initialThreadAttemptRef.current = threadId;
    void openThread(threadId);
  }, [initialInboxThreadId, openThread]);

  useEffect(() => {
    if (previousRefreshVersionRef.current === refreshVersion) return;
    previousRefreshVersionRef.current = refreshVersion;
    if (selectedId) void openThread(selectedId, true);
  }, [openThread, refreshVersion, selectedId]);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [selectedId, selected?.messages.length]);

  const submitReply = useCallback(
    async (targetId: string, rawBody: string) => {
      const body = rawBody.trim();
      if (!targetId || !body) return;
      const requestId = threadRequestRef.current;
      const existingAttempt = replyAttemptsRef.current[targetId];
      const attempt =
        existingAttempt?.body === body
          ? existingAttempt
          : { body, key: createReplyIdempotencyKey() };
      replyAttemptsRef.current[targetId] = attempt;
      setSendingThreads((current) => ({ ...current, [targetId]: true }));
      setThreadError('');
      try {
        const result = await replyToEmployerMessageThread(
          organization.id,
          targetId,
          body,
          attempt.key,
        );
        if (replyAttemptsRef.current[targetId]?.key === attempt.key) {
          delete replyAttemptsRef.current[targetId];
        }
        track('jobs_candidate_message');
        setReplyDrafts((current) => {
          const currentDraft = current[targetId] ?? '';
          if (currentDraft.trim() !== body) return current;
          return { ...current, [targetId]: '' };
        });
        setThreads((current) => {
          const existing = current.find((thread) => thread.id === targetId);
          if (!existing) return current;
          const updated = {
            ...existing,
            preview: body,
            lastMessageAt: result.message.sentAt || existing.lastMessageAt,
          };
          return [updated, ...current.filter((thread) => thread.id !== targetId)];
        });
        if (requestId !== threadRequestRef.current) return;
        setSelected((current) =>
          current
            ? {
                ...current,
                messages: current.messages.some((message) => message.id === result.message.id)
                  ? current.messages
                  : [...current.messages, result.message],
              }
            : current,
        );
      } catch (nextError) {
        if (requestId === threadRequestRef.current) {
          setThreadError(compactError(nextError));
        }
      } finally {
        setSendingThreads((current) => {
          const next = { ...current };
          delete next[targetId];
          return next;
        });
      }
    },
    [organization.id],
  );

  function sendReply() {
    if (!selectedId) return;
    void submitReply(selectedId, replyDrafts[selectedId] ?? '');
  }

  function applyReplyTemplate(templateId: string) {
    const template = REPLY_TEMPLATES.find((item) => item.id === templateId);
    if (!template) return;
    const candidate = selected?.applicantName?.trim().split(/\s+/)[0] || 'there';
    if (!selectedId) return;
    delete replyAttemptsRef.current[selectedId];
    setReplyDrafts((current) => ({
      ...current,
      [selectedId]: template.body.split('{candidate}').join(candidate),
    }));
  }

  const reply = selectedId ? (replyDrafts[selectedId] ?? '') : '';

  return (
    <div className="grid gap-3">
      <EmployerPageHeader title="Inbox" description="Shared with your hiring team" />
      {!verified ? (
        <EmployerPanel>
          <EmptyState
            art="lock"
            title="Verify your company to open the inbox"
            description="Messaging opens after domain or manual verification, so every conversation is tied to a confirmed company."
            action={
              onRouteChange ? (
                <Button variant="primary" onClick={() => onRouteChange('settings')}>
                  Verify company
                </Button>
              ) : undefined
            }
          />
        </EmployerPanel>
      ) : null}
      {verified && loading ? <LoadingState label="Loading the inbox" /> : null}
      {verified && !loading && unavailable ? (
        <EmployerPanel>
          <EmptyState
            art="letter"
            title="Messaging is not switched on yet"
            description="Hiring messages need the employer mail service, which is not enabled on this server. Candidates, notes and interviews still work."
            action={<Button onClick={() => void load()}>Check again</Button>}
          />
        </EmployerPanel>
      ) : null}
      {verified && !loading && error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : null}
      {verified && !loading && !error && !unavailable ? (
        // md+: the panel fills the view, and the list and the conversation scroll on their own.
        <EmployerPanel className="overflow-hidden md:h-[max(32rem,calc(100dvh-13.5rem))]">
          <div className="grid min-h-[30rem] md:h-full md:min-h-0 md:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
            <section
              className={`min-h-0 flex-col border-b border-edge md:flex md:border-b-0 md:border-r ${
                selectedId ? 'hidden' : 'flex'
              }`}
            >
              <div className="border-b border-edge p-2">
                <label className="relative block">
                  <span className="sr-only">Search employer inbox</span>
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                    aria-hidden
                  />
                  <input
                    className={cn(compactInputClass, 'pl-8')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') searchNow(query);
                    }}
                    placeholder="Search conversations"
                  />
                </label>
                <div className={cn(segmentTrackClass, 'mt-1.5 grid grid-cols-2')}>
                  <button
                    type="button"
                    aria-pressed={!unreadOnly}
                    onClick={() => setUnreadOnly(false)}
                    className={cn(
                      'h-7 px-2 text-xs font-medium max-sm:h-9',
                      segmentClass(!unreadOnly),
                    )}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    aria-pressed={unreadOnly}
                    onClick={() => setUnreadOnly(true)}
                    className={cn(
                      'h-7 px-2 text-xs font-medium max-sm:h-9',
                      segmentClass(unreadOnly),
                    )}
                  >
                    Unread{unreadTotal > 0 ? ` ${unreadTotal}` : ''}
                  </button>
                </div>
              </div>
              <div className="sr-only" role="status" aria-live="polite">
                {refreshing ? 'Updating conversations…' : ''}
              </div>
              {refreshing ? (
                <div className="border-b border-edge px-3 py-1.5 text-xs text-ink3" aria-hidden>
                  Updating…
                </div>
              ) : null}
              {threads.length ? (
                <ul
                  aria-busy={refreshing}
                  className="max-h-[28rem] min-h-0 flex-1 divide-y divide-edge overflow-y-auto md:max-h-none"
                >
                  {threads.map((thread) => (
                    <li key={thread.id}>
                      <button
                        type="button"
                        onClick={() => void openThread(thread.id)}
                        data-selected={selectedId === thread.id || undefined}
                        className={cn(
                          'jobs-row w-full border-l-2 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                          selectedId === thread.id ? 'border-accent' : 'border-transparent',
                        )}
                      >
                        <span className="flex items-start gap-2.5">
                          <Monogram
                            name={thread.applicantName || thread.participantEmail || 'Candidate'}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span
                                className={cn(
                                  'truncate text-[13px] text-ink',
                                  thread.unreadCount ? 'font-semibold' : 'font-medium',
                                )}
                              >
                                {thread.applicantName || thread.participantEmail || 'Candidate'}
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                <time
                                  dateTime={thread.lastMessageAt}
                                  className="text-[length:var(--fs-xs)] tabular-nums text-ink3"
                                >
                                  {formatEmployerTimestamp(thread.lastMessageAt)}
                                </time>
                                {thread.unreadCount ? (
                                  <span
                                    className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[0.65rem] font-semibold text-accent-contrast"
                                    aria-label={`${thread.unreadCount} unread`}
                                  >
                                    {thread.unreadCount}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            <span className="block truncate text-xs font-medium text-ink2">
                              {thread.jobTitle && !thread.subject.includes(thread.jobTitle)
                                ? `${thread.jobTitle} · ${thread.subject}`
                                : thread.subject}
                            </span>
                            {thread.preview ? (
                              <span className="block truncate text-[length:var(--fs-xs)] text-ink3">
                                {thread.preview}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  inline

                  art={query || unreadOnly ? 'search' : 'letter'}
                  title={query || unreadOnly ? 'No conversations match' : 'No conversations yet'}
                  description={
                    query || unreadOnly
                      ? 'Try a candidate name, email address, or message subject.'
                      : 'When a candidate who applied on LinearBits writes to you, the conversation appears here.'
                  }
                />
              )}
              {totalThreads > INBOX_PAGE_SIZE ? (
                <Pager
                  className="border-t border-edge p-2"
                  page={page}
                  pageCount={Math.ceil(totalThreads / INBOX_PAGE_SIZE)}
                  onPageChange={setPage}
                  label="Conversation pages"
                />
              ) : null}
            </section>

            <section className={`${selectedId ? 'block' : 'hidden md:block'} min-h-0 min-w-0`}>
              {!selectedId ? (
                <div className="grid min-h-48 place-content-center justify-items-center gap-1.5 px-4 text-center md:h-full">
                  <MessagesSquare className="size-5 text-ink3" aria-hidden />
                  <p className="text-[13px] font-medium text-ink2">
                    {threads.length ? 'Pick a conversation' : 'Nothing to read yet'}
                  </p>
                  <p className="max-w-[32ch] text-[length:var(--fs-xs)] text-ink3">
                    {threads.length
                      ? 'Read the thread and reply here; your team sees every message.'
                      : 'Candidate replies to your roles land here.'}
                  </p>
                </div>
              ) : null}
              {selectedId && threadLoading ? (
                <div>
                  <Button
                    size="xs"
                    variant="quiet"
                    className="m-3 mb-0 md:hidden"
                    onClick={closeThread}
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                    Back to conversations
                  </Button>
                  <LoadingState label="Loading conversation…" />
                </div>
              ) : null}
              {selectedId && !threadLoading && threadError && !selected ? (
                <div className="p-3">
                  <Button
                    size="xs"
                    variant="quiet"
                    className="mb-2 md:hidden"
                    onClick={closeThread}
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                    Back to conversations
                  </Button>
                  <ErrorState message={threadError} onRetry={() => void openThread(selectedId)} />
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
                        onClick={closeThread}
                      >
                        <ChevronLeft className="size-4" aria-hidden />
                      </Button>
                      <Monogram
                        name={selected.applicantName || selected.participantEmail || 'Candidate'}
                        size="md"
                      />
                      <div className="min-w-0">
                        <h3 className="truncate text-[13px] font-semibold text-ink">
                          {selected.subject}
                        </h3>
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
                          <p
                            className={`mt-1 text-[0.65rem] ${
                              outbound ? 'opacity-75' : 'text-ink3'
                            }`}
                          >
                            <span className="font-semibold">{senderLabel}</span>
                            {' · '}
                            {formatEmployerTimestamp(message.sentAt)}
                            {outbound && deliveryLabel(message.deliveryStatus) ? (
                              <>
                                {' '}
                                · {deliveryLabel(message.deliveryStatus)}
                                {failed ? (
                                  <button
                                    type="button"
                                    aria-label="Resend message"
                                    className="ml-2 font-semibold underline underline-offset-2 disabled:opacity-60"
                                    disabled={!!sendingThreads[selectedId]}
                                    onClick={() => void submitReply(selectedId, message.body)}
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
                      onChange={(event) => {
                        delete replyAttemptsRef.current[selectedId];
                        const next = event.target.value;
                        setReplyDrafts((current) => ({ ...current, [selectedId]: next }));
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                        event.preventDefault();
                        if (reply.trim() && !sendingThreads[selectedId]) sendReply();
                      }}
                      placeholder="Write a clear, respectful reply… (⌘↵ to send)"
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="relative min-w-0 flex-1 sm:max-w-60">
                        <span className="sr-only">Reply template</span>
                        <Sparkles
                          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                          aria-hidden
                        />
                        <select
                          className={cn(compactInputClass, 'pl-8')}
                          value=""
                          onChange={(event) => applyReplyTemplate(event.target.value)}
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
                        loading={!!sendingThreads[selectedId]}
                        disabled={!reply.trim()}
                        onClick={() => void sendReply()}
                      >
                        <Send className="size-4" aria-hidden />
                        Send reply
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </EmployerPanel>
      ) : null}
    </div>
  );
}
