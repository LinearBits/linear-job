import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import {
  fetchApplicationsPage,
  updateApplication,
  type ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import type { Application } from '@jobs/lib/types/jobTypes';
import {
  replyFirstPartyApplication,
  replyMailThread,
  type EmailMessage,
  type EmailThread,
  type FirstPartyMessage,
  type FirstPartyMessageThread,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { linkMailThread, starMailThread } from './mailActionsApi';
import { draftKey, readDraft, writeDraft } from './mailDrafts';
import { suggestApplicationForThread } from './mailLinkSuggest';
import { queueMailSend } from './mailOutbox';
import type { InboxSource } from './mailThreadsHelpers';

export interface UseInboxThreadMutationsArgs {
  activeId: string | null;
  activeSource: InboxSource | null;
  active: EmailThread | null;
  activeFirstParty: FirstPartyMessageThread | null;
  activeCounterpartLabel: string;
  openRef: MutableRefObject<string | null>;
  openSourceRef: MutableRefObject<InboxSource | null>;
  setThreads: Dispatch<SetStateAction<EmailThread[]>>;
  setActiveThread: Dispatch<SetStateAction<EmailThread | null>>;
  setMessages: Dispatch<SetStateAction<EmailMessage[]>>;
  setFirstPartyThreads: Dispatch<SetStateAction<FirstPartyMessageThread[]>>;
  setFirstPartyMessages: Dispatch<SetStateAction<FirstPartyMessage[]>>;
  setReplyError: Dispatch<SetStateAction<string | null>>;
  loadThread: (id: string) => Promise<unknown>;
  patchMailThread: (id: string, patch: Partial<EmailThread>) => void;
  refreshCounts: () => void;
  toast: (
    message: string,
    tone: 'good' | 'bad' | 'info',
    action?: { label: string; onClick: () => void },
  ) => void;
}

/** Handles reply sending, stage updates, application linking suggestions, and starring for open inbox threads. */
export function useInboxThreadMutations({
  activeId,
  activeSource,
  active,
  activeFirstParty,
  activeCounterpartLabel,
  openRef,
  openSourceRef,
  setThreads,
  setActiveThread,
  setMessages,
  setFirstPartyThreads,
  setFirstPartyMessages,
  setReplyError,
  loadThread,
  patchMailThread,
  refreshCounts,
  toast,
}: UseInboxThreadMutationsArgs) {
  const runtime = useAppRuntime();
  const [composerReload, setComposerReload] = useState(0);
  const [stageBusy, setStageBusy] = useState(false);
  const [dismissedSuggest, setDismissedSuggest] = useState<Set<string>>(() => new Set());
  const [linkBusy, setLinkBusy] = useState(false);

  const handleReply = (body: string) => {
    if (!activeId) return;
    const replyThreadId = activeId;
    const replySource = activeSource;
    const firstPartyThread = activeFirstParty;
    const key = draftKey(replySource ?? 'mail', replyThreadId);
    const replyStillOpen = () =>
      openRef.current === replyThreadId && openSourceRef.current === replySource;
    setReplyError(null);
    const who =
      replySource === 'first-party'
        ? firstPartyThread?.organizationName || 'employer'
        : activeCounterpartLabel || 'thread';
    const idempotencyKey =
      replySource === 'first-party' && firstPartyThread
        ? `candidate-reply:${firstPartyThread.applicationId}:${
            globalThis.crypto?.randomUUID?.() ?? Date.now()
          }`
        : '';
    queueMailSend(
      {
        label: `Reply to ${who}`,
        run: async () => {
          if (replySource === 'first-party') {
            if (!firstPartyThread) throw new Error('Conversation is unavailable');
            const response = await replyFirstPartyApplication(
              firstPartyThread.applicationId,
              body,
              idempotencyKey,
            );
            return { firstParty: response.message, mail: null as EmailMessage | null };
          }
          const msg = await replyMailThread(replyThreadId, body);
          return { firstParty: null as FirstPartyMessage | null, mail: msg };
        },
        onSent: (result) => {
          if (result.firstParty && firstPartyThread) {
            const message = result.firstParty;
            if (replyStillOpen()) {
              setFirstPartyMessages((previous) =>
                previous.some((m) => m.id === message.id) ? previous : [...previous, message],
              );
            }
            setFirstPartyThreads((previous) =>
              previous.map((thread) =>
                thread.id === firstPartyThread.id
                  ? { ...thread, lastMessage: message.body, lastMessageAt: message.createdAt }
                  : thread,
              ),
            );
            return;
          }
          const msg = result.mail;
          if (!msg || msg.id === 0) {
            if (replyStillOpen()) void loadThread(replyThreadId).catch(() => {});
          } else if (replyStillOpen()) {
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          }
          patchMailThread(replyThreadId, {
            lastDirection: 'outbound',
            lastMessageAt: msg?.receivedAt || new Date().toISOString(),
            preview: `You: ${body.replace(/\s+/g, ' ').slice(0, 140)}`,
          });
          refreshCounts();
        },
        onUndo: () => {
          const newer = readDraft(key).trim();
          writeDraft(key, newer && newer !== body.trim() ? `${body}\n\n${newer}` : body);
          if (replyStillOpen()) setComposerReload((value) => value + 1);
        },
        onError: (err) => {
          if (replyStillOpen()) setReplyError(err.message || 'Could not send reply');
        },
      },
      runtime,
    );
  };

  const onStage = async (status: ApplicationStatus) => {
    if (!active?.applicationId || stageBusy) return;
    const threadId = active.id;
    const id = active.applicationId;
    const before = active.applicationStatus;
    setStageBusy(true);
    if (before !== undefined) patchMailThread(threadId, { applicationStatus: status });
    try {
      const res = await updateApplication(id, { status });
      if (!res.ok) {
        if (before !== undefined) patchMailThread(threadId, { applicationStatus: before });
        toast('Could not move the role. Try again.', 'bad');
        return;
      }
      const withStage = (thread: EmailThread) =>
        thread.applicationId === id ? { ...thread, applicationStatus: status } : thread;
      setThreads((prev) => prev.map(withStage));
      setActiveThread((prev) => (prev ? withStage(prev) : null));
      toast(`Moved to ${statusLabel(status)}.`, 'good');
    } finally {
      setStageBusy(false);
    }
  };

  const wantsSuggestion =
    activeSource === 'mail' && Boolean(active) && !active?.applicationId && !active?.deleted;
  const suggestAppsQuery = useQuery(
    {
      queryKey: ['jobs', 'inbox-suggest-applications'],
      queryFn: async () => (await fetchApplicationsPage(100))?.applications ?? [],
      enabled: wantsSuggestion,
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const suggestApps: Application[] | null = suggestAppsQuery.data ?? null;

  const suggestion =
    wantsSuggestion && active && suggestApps && !dismissedSuggest.has(active.id)
      ? suggestApplicationForThread(
          {
            counterpart: active.counterpart,
            counterpartName: activeCounterpartLabel,
            subject: active.subject,
          },
          suggestApps,
        )
      : null;

  const linkSuggested = async (app: Application) => {
    if (!active) return;
    const threadId = active.id;
    setLinkBusy(true);
    try {
      const next = await linkMailThread(threadId, app.id);
      if (openRef.current === threadId && openSourceRef.current === 'mail') {
        setActiveThread({
          ...next,
          jobTitle: app.jobTitle,
          jobCompany: app.jobCompany,
          applicationStatus: app.status,
        });
      }
      patchMailThread(threadId, {
        applicationId: app.id,
        jobId: app.jobId,
        jobTitle: app.jobTitle,
        jobCompany: app.jobCompany,
        applicationStatus: app.status,
      });
      toast(`Linked to ${app.jobCompany || app.jobTitle}.`, 'good');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link', 'bad');
    } finally {
      setLinkBusy(false);
    }
  };

  const toggleStar = (thread: EmailThread) => {
    const starred = !thread.starred;
    patchMailThread(thread.id, { starred });
    starMailThread(thread.id, starred)
      .then(refreshCounts)
      .catch(() => {
        patchMailThread(thread.id, { starred: !starred });
        toast('Could not update the star.', 'bad');
      });
  };

  return {
    composerReload,
    stageBusy,
    suggestion,
    setDismissedSuggest,
    linkBusy,
    handleReply,
    onStage,
    linkSuggested,
    toggleStar,
  };
}
