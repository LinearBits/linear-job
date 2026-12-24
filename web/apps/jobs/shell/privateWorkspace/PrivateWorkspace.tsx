import { useEffect, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { FolderLockIcon, LockKeyholeIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useQueryParam, WorkspacePageHeader } from '@linearbits/sdk/ui';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { Guides } from './Guides';
import { Records } from './Records';
import { Tracker } from './Tracker';
import { useWorkspaceIdentity } from './WorkspaceAccess';
import { OriginalDownload, WorkspacePreview } from './WorkspacePreview';
import { checkAccess, loadWorkspace, readText } from './workspaceApi';
import type { WorkspaceFile, WorkspaceProps } from './workspaceTypes';
import './workspace.css';

type Target = { file: WorkspaceFile; anchor?: string };

const VIEW_ROLES = ['home', 'guide', 'records-index', 'hours-calculator', 'tracker'];
const isView = (file: WorkspaceFile) => VIEW_ROLES.includes(file.role ?? '');

function Unavailable() {
  return (
    <JobsScrollFrame className="bg-studio">
      <div className="grid flex-1 place-items-center p-6">
        <div
          role="status"
          className="rounded-lg border border-border-default bg-surface-100 px-6 py-4"
        >
          <JobsEmptyState
            art="search"
            title="This page is unavailable"
            hint="The private workspace is only available to authorized accounts when configured."
            actions={
              <Link className="jobs-btn-hue" to={JOBS_PATHS.home}>
                Return to Jobs
              </Link>
            }
          />
        </div>
      </div>
    </JobsScrollFrame>
  );
}

function Content({ files }: { files: WorkspaceFile[] }) {
  const body = useRef<HTMLDivElement>(null);
  // The address holds the file's opaque id: never its name, path or section.
  const [view, setView] = useQueryParam<string>('view', '');
  const [section, setSection] = useState<{ id: string; anchor: string }>();
  const [preview, setPreview] = useState<Target>();
  const home = files.find((f) => f.role === 'home');
  const tracker = files.find((f) => f.role === 'tracker');
  const notes = files.find((f) => f.role === 'notes');
  const records = files.find((f) => f.role === 'records-index');
  const guides = files.filter((f) => f.role === 'guide');
  const file = files.find((f) => f.id === view && isView(f)) ?? home ?? records;
  const anchor = section && section.id === file?.id ? section.anchor : undefined;
  const showRecords = !file || file.role === 'records-index' || file.role === 'hours-calculator';
  const openFile: WorkspaceProps['openFile'] = (target, toAnchor) => {
    if (isView(target)) {
      const open = () => {
        setPreview(undefined);
        setSection(toAnchor ? { id: target.id, anchor: toAnchor } : undefined);
        setView(target === home ? '' : target.id, target === file ? {} : { resets: ['sheet'] });
      };
      if (file?.role === 'tracker' && file.id !== target.id) leaveUnsaved(open);
      else open();
    } else setPreview({ file: target, ...(toAnchor ? { anchor: toAnchor } : {}) });
  };
  const props: WorkspaceProps = {
    files,
    readText,
    openFile,
    ...(file ? { file } : {}),
    ...(anchor ? { anchor } : {}),
  };
  const nav = (target: WorkspaceFile | undefined, label: string, current = target === file) =>
    target && (
      <button
        tabIndex={0}
        type="button"
        aria-current={current ? 'page' : undefined}
        onClick={() => openFile(target)}
      >
        {label}
      </button>
    );

  return (
    <>
      <button
        type="button"
        tabIndex={0}
        className="sr-only focus:not-sr-only jobs-btn-soft"
        onClick={() => body.current?.focus()}
      >
        Skip to workspace content
      </button>
      <WorkspacePageHeader
        variant="inline"
        className="border-b-0 pb-0"
        icon={<FolderLockIcon />}
        title="Private workspace"
        subtitle={`${files.length.toLocaleString()} files`}
        actions={file ? <OriginalDownload file={file} /> : null}
      />
      <nav className="jw-nav" aria-label="Private workspace">
        {nav(home, 'Start here')}
        {nav(tracker, 'Tracker')}
        {guides.length > 0 && (
          <select
            aria-label="Open a guide"
            value={file?.role === 'guide' ? file.id : ''}
            onChange={(event) => {
              const match = guides.find((f) => f.id === event.target.value);
              if (match) openFile(match);
            }}
          >
            <option value="" disabled>
              Guides &amp; leads
            </option>
            {guides.map((guide) => (
              <option key={guide.id} value={guide.id}>
                {guide.path
                  .replace(/^\d+ /, '')
                  .replace(/\.html$/i, '')
                  .replaceAll('/', ' · ')}
              </option>
            ))}
          </select>
        )}
        {nav(records, 'Personal records', showRecords)}
        {notes && (
          <button tabIndex={0} type="button" onClick={() => openFile(notes)}>
            Profile notes
          </button>
        )}
      </nav>
      <div ref={body} tabIndex={-1} className="jw-body">
        {files.length === 0 ? (
          <p role="status">No files have been imported.</p>
        ) : showRecords ? (
          <Records key={(file?.id ?? '') + (anchor ?? '')} {...props} />
        ) : file.role === 'tracker' ? (
          <Tracker {...props} file={file} />
        ) : (
          <Guides {...props} file={file} />
        )}
      </div>
      {preview && (
        <WorkspacePreview key={preview.file.id} {...preview} close={() => setPreview(undefined)} />
      )}
    </>
  );
}

function WorkspaceReader() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: 0, gcTime: 0 },
        },
      }),
  );
  const [revoked, setRevoked] = useState(false);
  const [lock, setLock] = useState<'checking' | 'offline'>();
  const [check, retryCheck] = useState(0);
  const workspaceQuery = useQuery(
    {
      queryKey: ['private', 'workspace'],
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => loadWorkspace(signal),
    },
    queryClient,
  );
  const files = revoked ? undefined : workspaceQuery.data;
  const status: 'denied' | 'failed' | undefined = revoked
    ? 'denied'
    : workspaceQuery.isError
      ? workspaceQuery.error instanceof ApiRequestError &&
        [401, 403, 404].includes(workspaceQuery.error.status)
        ? 'denied'
        : 'failed'
      : undefined;

  // A tab may outlive the session that opened it. Hide the private surface
  // while returning from the background, and drop it on revocation. A
  // temporary network failure should not discard unsaved tracker edits.
  const accessQuery = useQuery(
    {
      queryKey: ['private', 'workspaceAccess', check],
      enabled: Boolean(files) && check > 0,
      staleTime: 0,
      gcTime: 0,
      queryFn: async ({ signal }) => {
        if (document.visibilityState === 'hidden') return { skipped: true as const };
        const data = await checkAccess(signal);
        return { skipped: false as const, available: data?.available === true };
      },
    },
    queryClient,
  );

  useEffect(() => {
    if (!files || check === 0) return;
    if (accessQuery.isError) {
      const error = accessQuery.error;
      if (error instanceof ApiRequestError && [401, 403, 404].includes(error.status)) {
        setRevoked(true);
      } else {
        setLock('offline');
      }
      return;
    }
    if (accessQuery.data && !accessQuery.data.skipped) {
      if (accessQuery.data.available) setLock(undefined);
      else setRevoked(true);
    }
  }, [
    accessQuery.data,
    accessQuery.dataUpdatedAt,
    accessQuery.error,
    accessQuery.errorUpdatedAt,
    accessQuery.isError,
    check,
    files,
  ]);

  useEffect(() => {
    if (!files) return;
    const refresh = (hide: boolean) => {
      if (hide) setLock('checking');
      if (document.visibilityState === 'hidden') {
        void queryClient.cancelQueries({ queryKey: ['private', 'workspaceAccess'] });
        return;
      }
      retryCheck((n) => n + 1);
    };
    const returned = () => refresh(true);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) returned();
    };
    if (document.visibilityState === 'hidden') returned();
    document.addEventListener('visibilitychange', returned);
    window.addEventListener('pageshow', restore);
    const poll = window.setInterval(() => refresh(false), 60_000);
    return () => {
      document.removeEventListener('visibilitychange', returned);
      window.removeEventListener('pageshow', restore);
      window.clearInterval(poll);
    };
  }, [files, queryClient]);

  if (status === 'denied') return <Unavailable />;
  if (status === 'failed')
    return (
      <JobsInlineError
        message="Couldn’t open your private workspace."
        onRetry={() => {
          setRevoked(false);
          void workspaceQuery.refetch();
        }}
      />
    );
  if (!files)
    return (
      <p role="status" className="flex items-center gap-2">
        <LockKeyholeIcon aria-hidden className="size-4" /> Opening workspace…
      </p>
    );
  return (
    <>
      {lock === 'checking' && <p role="status">Checking workspace access…</p>}
      {lock === 'offline' && (
        <JobsInlineError
          message="Couldn’t verify access. Reconnect to reopen your workspace."
          onRetry={() => {
            setLock('checking');
            retryCheck((n) => n + 1);
          }}
        />
      )}
      <div className="jw-content" hidden={!!lock} inert={!!lock}>
        <Content files={files} />
      </div>
    </>
  );
}

export default function PrivateWorkspace() {
  const identity = useWorkspaceIdentity();
  return (
    <JobsScrollFrame width="wide">
      <section
        className="jobs-private ph-no-capture"
        data-analytics-sensitive="true"
        data-route-replay="blocked"
      >
        {identity ? <WorkspaceReader key={identity} /> : <Unavailable />}
      </section>
    </JobsScrollFrame>
  );
}
