import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FolderLockIcon, InboxIcon, SendIcon } from 'lucide-react';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { JOBS_PATHS, searchJobPath, type InboxFolderParam } from '@jobs/jobsPaths';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { publishInboxUnread } from '../pipelineBadges';
import type { ComposeInitial } from './EmailComposeDialog';
import { INBOX_FOLDERS } from './InboxParts';
import { MailThreadsPanel } from './MailThreadsPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function folderFrom(value: string | null): InboxFolderParam {
  return INBOX_FOLDERS.some((folder) => folder.id === value)
    ? (value as InboxFolderParam)
    : 'inbox';
}

/**
 * Pipeline › Inbox: employer messages, apply-mail replies, and application
 * updates. The URL carries the folder (`?folder=`), a role filter (`?app=`), a
 * deep-linked thread (`?thread=`), and a prefilled compose (`?compose=1&to=&subject=`).
 */
export function InboxPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { loading, userId, identityEpoch } = useAuth();
  const signedIn = useSignedIn();
  const readInitial = () => {
    const app = searchParams.get('app') ?? '';
    const compose: ComposeInitial | null =
      searchParams.get('compose') === '1'
        ? {
            ...(searchParams.get('to') ? { to: searchParams.get('to') ?? '' } : {}),
            ...(searchParams.get('subject') ? { subject: searchParams.get('subject') ?? '' } : {}),
            ...(UUID.test(app) ? { applicationId: app } : {}),
          }
        : null;
    return {
      folder: folderFrom(searchParams.get('folder')),
      // A compose link's role files the new mail; it does not filter the list.
      app: compose || !UUID.test(app) ? '' : app,
      compose,
    };
  };
  // The panel owns the view once mounted; it reports changes, which this page
  // mirrors into the URL. A URL that disagrees with that view came from a link
  // (the palette, a pipeline badge), so the panel starts over from it.
  const [initial, setInitial] = useState(readInitial);
  const [mountKey, setMountKey] = useState(0);
  const viewRef = useRef({ folder: initial.folder as InboxFolderParam, app: initial.app });
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const urlFolder = folderFrom(searchParams.get('folder'));
    const urlApp =
      searchParams.get('compose') === '1' ? viewRef.current.app : (searchParams.get('app') ?? '');
    const external =
      searchParams.get('compose') === '1' ||
      urlFolder !== viewRef.current.folder ||
      urlApp !== viewRef.current.app;
    if (!external) return;
    const next = readInitial();
    viewRef.current = { folder: next.folder, app: next.app };
    setInitial(next);
    setMountKey((value) => value + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleOpened = useCallback(() => {
    setSearchParams(
      (previous) => {
        if (!previous.has('thread')) return previous;
        const next = new URLSearchParams(previous);
        next.delete('thread');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const handleViewChange = useCallback(
    ({ folder, app }: { folder: InboxFolderParam; app: string }) => {
      viewRef.current = { folder, app };
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const key of ['compose', 'to', 'subject']) next.delete(key);
          if (folder === 'inbox') next.delete('folder');
          else next.set('folder', folder);
          if (app) next.set('app', app);
          else next.delete('app');
          return next.toString() === previous.toString() ? previous : next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  if (loading) return <JobsPageFallback label="Loading inbox…" />;
  if (!signedIn) {
    return (
      <div className="grid gap-3">
        <JobsCommandRow
          title="Inbox"
          hue="sky"
          subtitle="Employer messages, replies, and application updates"
        />
        <ProductAuthGate
          variant="pipeline"
          icon={<InboxIcon className="h-6 w-6" strokeWidth={1.5} />}
          eyebrow="Inbox"
          title="Keep every hiring conversation together"
          lede="Sign in to read employer messages, application mail, and interview replies in one private inbox."
          features={[
            { icon: <InboxIcon className="h-4 w-4" />, label: 'Threaded conversations' },
            { icon: <SendIcon className="h-4 w-4" />, label: 'Reply from LinearBits' },
            { icon: <FolderLockIcon className="h-4 w-4" />, label: 'Linked to each application' },
          ]}
        />
      </div>
    );
  }
  return (
    <MailThreadsPanel
      key={`${identityEpoch}:${userId ?? 'guest'}:${mountKey}`}
      initialThreadId={searchParams.get('thread')}
      initialFolder={initial.folder}
      initialApplicationId={initial.app}
      initialCompose={initial.compose}
      onViewChange={handleViewChange}
      onOpened={handleOpened}
      onOpenJob={(jobId) => void navigate(searchJobPath(jobId))}
      onOpenInterviews={() => void navigate(JOBS_PATHS.interviews)}
      onUnreadChange={publishInboxUnread}
    />
  );
}
