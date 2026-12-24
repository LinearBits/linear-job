import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { BellRingIcon, DownloadIcon, LockKeyholeIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuthOptional } from '@/platform/session/authContext';
import { TextConfirmDialog, useQueryParam } from '@linearbits/sdk/ui';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { guideDestination } from './GuidesData';
import { GuideLink } from './GuidesMarkup';
import { payInputInvalid, trackerSnapshot, value, type Row, type Sheet } from './TrackerBook';
import { downloadTracker, trackerExport } from './TrackerExport';
import { DraftConflict } from './TrackerDraft';
import { inputs, Overview, Pay } from './TrackerSummary';
import { TrackerRecords, type ShowCell } from './TrackerRecords';
import { usePrivateReminders } from './PrivateReminders';
import { subscribePrivateChanges, useToday } from './privateTrackerEvents';
import { loadSyncedTracker, saveSyncedTracker, type SyncedTracker } from './privateTrackerSync';
import type { WorkspaceFile, WorkspaceProps } from './workspaceTypes';
import './Tracker.css';

type Props = WorkspaceProps & { file: WorkspaceFile };
type Session = Props & { profileId: string };
type Problem = 'save' | 'download' | 'conflict' | 'reset' | 'refresh';
const messages: Record<Problem, string> = {
  save: 'Couldn’t save. Your edits are still here. Try again.',
  download: 'Download failed. Your changes are still here. Try again.',
  conflict: 'The tracker changed elsewhere. Copy your edits before reloading the latest version.',
  reset: 'Couldn’t reset the tracker. Try again.',
  refresh: 'Couldn’t refresh the tracker. Reload to see the latest version.',
};

export function Tracker(props: Props) {
  const profileId = useAuthOptional()?.userId;
  if (!profileId) return null;
  return (
    <LoadTracker
      key={profileId + ':' + props.file.id + ':' + props.file.sha256}
      profileId={profileId}
      {...props}
    />
  );
}

function LoadTracker(props: Session) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: 0, gcTime: 0 },
        },
      }),
  );
  const { file, profileId } = props;
  const key = ['private', 'tracker', profileId, file.id, file.sha256] as const;
  const trackerQuery = useQuery(
    {
      queryKey: key,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => loadSyncedTracker(file, profileId, signal),
    },
    queryClient,
  );
  const update = useCallback(
    (next: SyncedTracker | null) => {
      queryClient.setQueryData<SyncedTracker | null>(key, next);
    },
    [queryClient, file.id, file.sha256, profileId],
  );
  function reload() {
    void queryClient.resetQueries({ queryKey: key });
  }
  if (trackerQuery.isPending) return <p role="status">Opening tracker…</p>;
  const data = trackerQuery.isError ? null : trackerQuery.data;
  if (!data)
    return (
      <JobsEmptyState
        art="lock"
        role="alert"
        title="Couldn’t open the tracker"
        hint="Check your access and connection, then try again."
        actions={
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={reload}>
            Retry
          </button>
        }
      />
    );
  return <Workbook {...props} copy={data} update={update} reload={reload} />;
}

function Workbook({
  profileId,
  copy,
  update,
  reload,
  files,
  file,
  openFile,
}: Session & {
  copy: SyncedTracker;
  update: (data: SyncedTracker | null) => void;
  reload: () => void;
}) {
  // A number, so the address never carries a private sheet name.
  const [sheetNumber, setSheetNumber] = useQueryParam<string>('sheet', '');
  const [editing, edit] = useState<number | null>(null);
  const [payDraft, setPayDraft] = useState<Sheet>();
  const [status, setStatus] = useState<'idle' | 'save' | 'reset' | 'download' | 'downloaded'>(
    'idle',
  );
  const [error, setError] = useState<Problem>();
  const [stale, setStale] = useState(false);
  const [resetting, setResetting] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const busy = status === 'save' || status === 'reset' || status === 'download';
  useUnsavedGuard(!!payDraft || busy);
  useEffect(() => () => operation.current?.abort(), []);

  const failed = useCallback(
    (reason: unknown, problem: Problem) => {
      if (reason instanceof ApiRequestError && [401, 403, 404].includes(reason.status)) {
        update(null);
        return;
      }
      setError(reason instanceof DraftConflict ? 'conflict' : problem);
    },
    [update],
  );

  const { reminders } = usePrivateReminders();
  const remoteRevision = reminders?.revision ?? 0;
  useEffect(() => {
    if (remoteRevision > copy.revision) setStale(true);
  }, [remoteRevision, copy.revision]);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: 0, gcTime: 0 },
        },
      }),
  );
  // A queue action in another tab must never replace an in-progress edit.
  useEffect(
    () =>
      subscribePrivateChanges(() => {
        if (!operation.current) setStale(true);
      }),
    [],
  );
  const shouldRefresh = stale && !busy && editing === null && !payDraft;
  const refreshQuery = useQuery(
    {
      queryKey: ['private', 'trackerRefresh', profileId, file.id, copy.revision],
      enabled: shouldRefresh,
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ signal }) => loadSyncedTracker(file, profileId, signal),
    },
    queryClient,
  );
  useEffect(() => {
    if (!shouldRefresh || refreshQuery.isFetching) return;
    if (refreshQuery.isError) {
      setStale(false);
      failed(refreshQuery.error, 'refresh');
      return;
    }
    if (refreshQuery.data) {
      update(refreshQuery.data);
      setStale(false);
      setError(undefined);
    }
  }, [
    failed,
    refreshQuery.data,
    refreshQuery.dataUpdatedAt,
    refreshQuery.error,
    refreshQuery.errorUpdatedAt,
    refreshQuery.isError,
    refreshQuery.isFetching,
    shouldRefresh,
    update,
  ]);

  // Keep the calculator draft independent. Applying a record must neither
  // save unrelated pay inputs nor be blocked by an incomplete number.
  const book = useMemo(
    () => (payDraft ? copy.book.map((s) => (s.name === payDraft.name ? payDraft : s)) : copy.book),
    [copy, payDraft],
  );
  const today = useToday();
  const all = useMemo(() => trackerSnapshot(book, today), [book, today]);
  const sheet =
    all[Number(sheetNumber) - 1] ?? all.find((s) => s.name === 'Applications') ?? all[0];
  if (!sheet) return null;
  const active = sheet.name;
  const invalid = payDraft && inputs.some((i) => payInputInvalid(i, value(payDraft.rows[i], 'C')));

  const changePay = (n: number, row: Row) => {
    setStatus('idle');
    setError(undefined);
    setPayDraft({ ...sheet, rows: { ...sheet.rows, [n]: row } });
  };

  async function save(action: 'save' | 'reset' | 'download', record?: { n: number; row: Row }) {
    if (operation.current) return false;
    const request = new AbortController();
    operation.current = request;
    setStatus(action);
    setError(undefined);
    try {
      if (action === 'download') {
        const snapshot = await trackerExport(all, files, file);
        if (request.signal.aborted) return false;
        downloadTracker(snapshot);
        setStatus('downloaded');
      } else {
        const next = record
          ? copy.book.map((s) =>
              s.name === active ? { ...s, rows: { ...s.rows, [record.n]: record.row } } : s,
            )
          : action === 'reset'
            ? copy.original
            : book;
        const saved = await saveSyncedTracker(
          file,
          profileId,
          copy,
          next,
          request.signal,
          action === 'reset',
        );
        if (request.signal.aborted) return false;
        update(saved);
        if (!record) setPayDraft(undefined);
        setStatus('idle');
      }
      return true;
    } catch (reason) {
      if (!request.signal.aborted) {
        setStatus('idle');
        failed(reason, action);
      }
      return false;
    } finally {
      operation.current = null;
    }
  }

  const show: ShowCell = (cell) => {
    if (!cell?.text) return '—';
    const destination = cell.href ? guideDestination(files, file, cell.href) : undefined;
    if (!destination || 'folder' in destination) return cell.text;
    return (
      <GuideLink
        destination={destination}
        className="jt-link"
        follow={(target) => {
          if ('file' in target) openFile(target.file, target.anchor);
        }}
      >
        {cell.text}
      </GuideLink>
    );
  };
  const warning = (error || stale) && (
    <div role="alert" className="jt-warning">
      {error ? messages[error] : 'The tracker changed elsewhere.'}
      {(stale || error === 'conflict' || error === 'refresh') && (
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          disabled={busy}
          onClick={() => {
            if (!payDraft && editing === null) {
              reload();
              return;
            }
            void requestConfirm({
              title: 'Reload latest tracker?',
              body: 'Discard unsaved edits and reload the latest tracker?',
              confirmLabel: 'Discard & reload',
            }).then((accepted) => {
              if (accepted) reload();
            });
          }}
        >
          Reload latest
        </button>
      )}
    </div>
  );
  return (
    <div className="jobs-private-tracker ph-no-capture">
      <div className="jt-tools" role="group" aria-label="Tracker sheets">
        {all.map((s, index) => (
          <button
            tabIndex={0}
            type="button"
            key={s.name}
            className="jobs-btn-soft"
            aria-pressed={active === s.name}
            disabled={busy || editing !== null}
            onClick={() => setSheetNumber(s.name === 'Applications' ? '' : String(index + 1))}
          >
            {s.name}
          </button>
        ))}
        <Link className="jobs-btn-soft jt-queue" to={JOBS_PATHS.pipeline + '?followups=1'}>
          <BellRingIcon size={14} aria-hidden /> Follow-up queue
        </Link>
      </div>
      <div className="jt-tools">
        <span className="jt-hint" role="status">
          <LockKeyholeIcon size={14} aria-hidden />
          {status === 'downloaded' && 'XLSX snapshot downloaded. '}
          {status === 'reset'
            ? 'Resetting tracker…'
            : status === 'save'
              ? 'Saving…'
              : payDraft
                ? 'Unsaved pay changes.'
                : 'Private tracker · Encrypted and synced'}
        </span>
        <button
          tabIndex={0}
          className="jobs-btn-soft"
          type="button"
          disabled={busy}
          onClick={() => setResetting(true)}
        >
          Reset to original
        </button>
        <button
          tabIndex={0}
          className="jobs-btn-soft"
          type="button"
          disabled={busy || invalid}
          onClick={() => save('download')}
        >
          <DownloadIcon size={14} aria-hidden />
          {status === 'download' ? 'Preparing…' : 'Download XLSX'}
        </button>
        {payDraft && (
          <button
            tabIndex={0}
            className="jobs-btn-hue"
            type="button"
            disabled={busy || invalid}
            onClick={() => save('save')}
          >
            Save pay changes
          </button>
        )}
      </div>
      {copy.legacyWarning && (
        <p role="alert">
          This browser has a separate saved copy. You’re viewing the synced tracker. The browser
          copy is unchanged.
        </p>
      )}
      {editing === null && warning}
      {invalid && (
        <p role="alert">
          Check the highlighted fields in Pay comparison before saving or downloading.
        </p>
      )}
      {sheet.name !== 'Applications' && value(sheet.rows[3], 'A') && (
        <p className="jt-intro">{value(sheet.rows[3], 'A')}</p>
      )}
      <fieldset disabled={busy} className="jt-page">
        {sheet.name === 'Overview' ? (
          <Overview sheet={sheet} />
        ) : sheet.name === 'Pay comparison' ? (
          <Pay sheet={sheet} change={changePay} />
        ) : (
          <TrackerRecords
            key={sheet.name}
            sheet={sheet}
            show={show}
            applications={copy.applications}
            editing={editing}
            edit={(n) => {
              setError(undefined);
              edit(n);
            }}
            save={(n, row) => save('save', { n, row })}
            busy={busy}
            warning={warning}
            today={today}
          />
        )}
      </fieldset>
      <TextConfirmDialog
        open={resetting}
        title="Reset private tracker?"
        description="On all your devices, your edits, new records and follow-up history are replaced with the original records. Reminders are recalculated."
        alert={{ type: 'destructive', title: 'This can’t be undone' }}
        confirmString="reset tracker"
        caseInsensitive
        confirmLabel="Reset tracker"
        onConfirm={() => {
          setResetting(false);
          void save('reset');
        }}
        onClose={() => setResetting(false)}
      />
    </div>
  );
}
