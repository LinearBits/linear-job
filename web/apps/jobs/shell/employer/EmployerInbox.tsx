import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { Button } from '@linearbits/shared/ui/formControls';
import { Pager } from '@linearbits/shared/ui/Pager';
import { track } from '@/lib/analytics/track';
import { useAuthOptional } from '@/platform/session/authContext';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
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
} from './employerUi';
import type { EmployerWorkspaceRoute } from './types';
import { useSettledSearch } from './useSettledSearch';
import { EmployerInboxThreadView, deliveryLabel } from './EmployerInboxThreadView';

export { deliveryLabel };

const INBOX_PAGE_SIZE = 50;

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
  useUnsavedGuard(Object.values(replyDrafts).some((draft) => draft.trim() !== ''));
  const [sendingThreads, setSendingThreads] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [failedList, setFailedList] = useState<'' | 'refresh' | 'view'>('');
  const [threadRefreshFailed, setThreadRefreshFailed] = useState(false);
  const sendingThreadIdsRef = useRef(new Set<string>());
  const listRequestRef = useRef(0);
  const threadRequestRef = useRef(0);
  const openThreadIdRef = useRef('');
  const messagesRef = useRef<HTMLOListElement>(null);
  // The search, filter and page the rows on screen answer; null until a first load.
  const shownViewRef = useRef<string | null>(null);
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
    const view = JSON.stringify([search, unreadOnly, page]);
    if (shownViewRef.current === null) setLoading(true);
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
      shownViewRef.current = view;
      setFailedList('');
    } catch (nextError) {
      if (requestId !== listRequestRef.current) return;
      if (shownViewRef.current !== null)
        setFailedList(shownViewRef.current === view ? 'refresh' : 'view');
      else if (isEmployerCapabilityUnavailable(nextError)) setUnavailable(true);
      else setError(compactError(nextError));
    } finally {
      if (requestId === listRequestRef.current) {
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
      openThreadIdRef.current = id;
      setSelectedId(id);
      if (!preserveContent) {
        setSelected(null);
        setThreadLoading(true);
        setThreadError('');
        setThreadRefreshFailed(false);
      }
      try {
        const next = await getEmployerMessageThread(organization.id, id);
        if (requestId !== threadRequestRef.current) return;
        setThreadRefreshFailed(false);
        const summary = threads.find((thread) => thread.id === id);
        const wasUnread = (summary?.unreadCount ?? next.unreadCount) > 0;
        setSelected(
          summary
            ? { ...summary, ...next, unreadCount: 0, messages: next.messages }
            : { ...next, unreadCount: 0 },
        );
        setThreads((current) =>
          unreadOnly
            ? current.filter((thread) => thread.id !== id)
            : current.map((thread) => (thread.id === id ? { ...thread, unreadCount: 0 } : thread)),
        );
        if (wasUnread && !preserveContent) {
          setUnreadTotal((current) => Math.max(0, current - 1));
          if (unreadOnly) setTotalThreads((current) => Math.max(0, current - 1));
        }
        onInboxThreadOpened?.(id);
      } catch (nextError) {
        if (requestId !== threadRequestRef.current) return;
        // Surface the failure and let the user retry loading the thread explicitly
        // rather than silently firing a second request here.
        if (preserveContent) setThreadRefreshFailed(true);
        else setThreadError(compactError(nextError));
      } finally {
        if (requestId === threadRequestRef.current) setThreadLoading(false);
      }
    },
    [onInboxThreadOpened, organization.id, threads, unreadOnly],
  );

  const closeThread = useCallback(() => {
    threadRequestRef.current += 1;
    openThreadIdRef.current = '';
    setSelectedId('');
    setSelected(null);
    setThreadLoading(false);
    setThreadRefreshFailed(false);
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
    if (selectedId) void openThread(selectedId, Boolean(selected));
  }, [openThread, refreshVersion, selected, selectedId]);

  useEffect(() => {
    const container = messagesRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [selectedId, selected?.messages.length]);

  const submitReply = useCallback(
    async (targetId: string, rawBody: string) => {
      const body = rawBody.trim();
      if (!targetId || !body || sendingThreadIdsRef.current.has(targetId)) return;
      sendingThreadIdsRef.current.add(targetId);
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
        setSelected((current) =>
          current?.id === targetId
            ? {
                ...current,
                messages: current.messages.some((message) => message.id === result.message.id)
                  ? current.messages
                  : [...current.messages, result.message],
              }
            : current,
        );
      } catch (nextError) {
        if (openThreadIdRef.current === targetId) setThreadError(compactError(nextError));
      } finally {
        sendingThreadIdsRef.current.delete(targetId);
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

  function retryRefresh() {
    void load();
    if (selectedId) void openThread(selectedId, Boolean(selected));
  }

  const sender = useAuthOptional()?.profile?.display_name?.trim();
  const candidateName = selected?.applicantName?.trim();
  const roleTitle = selected?.jobTitle?.trim();
  const templateContext = useMemo(
    () => ({
      company: organization.name,
      ...(candidateName ? { candidate: candidateName } : {}),
      ...(roleTitle ? { role: roleTitle } : {}),
      ...(sender ? { sender } : {}),
    }),
    [candidateName, organization.name, roleTitle, sender],
  );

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
        <EmployerPanel className="flex flex-col overflow-hidden md:h-[max(32rem,calc(100dvh-13.5rem))]">
          {failedList === 'refresh' || threadRefreshFailed ? (
            <div
              role="status"
              className="flex items-center gap-2 border-b border-edge px-3 py-1.5 text-xs text-ink3"
            >
              Could not refresh the inbox.
              <Button size="xs" variant="quiet" disabled={refreshing} onClick={retryRefresh}>
                Try again
              </Button>
            </div>
          ) : null}
          <div className="grid min-h-[30rem] md:min-h-0 md:flex-1 md:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
            <section
              className={`min-h-0 flex-col border-b border-edge md:flex md:border-b-0 md:border-r ${
                selectedId ? 'hidden' : 'flex'
              }`}
            >
              <div className="border-b border-edge p-2">
                <label className="relative block">
                  <span className="sr-only">Search employer inbox</span>
                  <SearchIcon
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
                <JobsSegmented
                  label="Show conversations"
                  size="sm"
                  fill
                  className="mt-1.5"
                  value={unreadOnly ? 'unread' : 'all'}
                  options={[
                    { id: 'all', label: 'All' },
                    { id: 'unread', label: unreadTotal > 0 ? `Unread ${unreadTotal}` : 'Unread' },
                  ]}
                  onChange={(id) => setUnreadOnly(id === 'unread')}
                />
              </div>
              <div className="sr-only" role="status" aria-live="polite">
                {refreshing ? 'Updating conversations…' : ''}
              </div>
              {refreshing ? (
                <div className="border-b border-edge px-3 py-1.5 text-xs text-ink3" aria-hidden>
                  Updating…
                </div>
              ) : null}
              {failedList === 'view' ? (
                <div className="min-h-0 flex-1 p-2">
                  <ErrorState
                    title="Could not load conversations"
                    message="Check your connection and try again."
                    onRetry={() => void load()}
                  />
                </div>
              ) : threads.length ? (
                <ul
                  aria-busy={refreshing}
                  className="max-h-[28rem] min-h-0 flex-1 divide-y divide-edge overflow-y-auto md:max-h-none"
                >
                  {threads.map((thread) => (
                    <li key={thread.id}>
                      <button
                        tabIndex={0}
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
                  action={
                    query || unreadOnly ? (
                      <Button
                        size="xs"
                        onClick={() => {
                          searchNow('');
                          setUnreadOnly(false);
                        }}
                      >
                        Show all
                      </Button>
                    ) : undefined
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

            <EmployerInboxThreadView
              selectedId={selectedId}
              selected={selected}
              threadLoading={threadLoading}
              threadError={threadError}
              hasThreads={threads.length > 0}
              reply={reply}
              sending={!!sendingThreads[selectedId]}
              messagesRef={messagesRef}
              onClose={closeThread}
              onRetry={() => void openThread(selectedId)}
              onReplyChange={(next) => {
                delete replyAttemptsRef.current[selectedId];
                setReplyDrafts((current) => ({ ...current, [selectedId]: next }));
              }}
              onSendReply={sendReply}
              onResend={(body) => void submitReply(selectedId, body)}
              templateContext={templateContext}
            />
          </div>
        </EmployerPanel>
      ) : null}
    </div>
  );
}
