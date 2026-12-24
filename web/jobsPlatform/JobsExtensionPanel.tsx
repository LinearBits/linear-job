import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KeyRoundIcon, XIcon } from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useLatestRequest,
  AdminTable,
  type AdminColumn,
  AdminTabs,
  consoleChrome,
  btnCls,
  ErrorRetry,
  inputCls,
  Pager,
  ConfirmDialog,
  useToast,
} from './host';
import { listExtensionTokens, revokeExtensionToken, type ExtensionToken } from './jobsAdminApi';
import {
  Badge,
  FILTER_BAR_CLASS,
  FOOTER_CLASS,
  lastPageIfPastEnd,
  RangeLine,
  useMemberLinks,
  When,
} from './jobsUi';

const PAGE_SIZE = 50;

/** A full profile id (UUID); the server refuses anything else. */
const PROFILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TokenScope = 'active' | 'all';

export function tokenStatus(
  token: ExtensionToken,
  now = Date.now(),
): 'active' | 'revoked' | 'expired' {
  if (token.revokedAt) return 'revoked';
  return new Date(token.expiresAt).getTime() <= now ? 'expired' : 'active';
}

function pageFromParams(params: URLSearchParams): number {
  const n = Number(params.get('page'));
  return Number.isSafeInteger(n) && n > 1 ? n - 1 : 0;
}

export function JobsExtensionPanel({
  reload,
  onChanged,
}: {
  reload: number;
  onChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const scope: TokenScope = searchParams.get('status') === 'all' ? 'all' : 'active';
  const profileId = searchParams.get('profile') ?? '';
  const query = searchParams.get('q') ?? '';
  const page = pageFromParams(searchParams);
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [list, setList] = useState<{
    rows: ExtensionToken[];
    total: number;
    loading: boolean;
    error: string;
  }>({ rows: [], total: 0, loading: true, error: '' });
  const [revoking, setRevoking] = useState<ExtensionToken | null>(null);
  const { member, sheet } = useMemberLinks();

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          if (resetPage) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const updateParamsRef = useRef(updateParams);
  updateParamsRef.current = updateParams;

  // The id only reaches the URL (and the server) once it is a whole UUID.
  const [draftProfile, setDraftProfile] = useState(profileId);
  useEffect(() => setDraftProfile(profileId), [profileId]);
  const [draftQuery, setDraftQuery] = useState(query);
  useEffect(() => setDraftQuery(query), [query]);
  const draft = draftProfile.trim();
  const trimmedQuery = draftQuery.trim();
  const draftIncomplete = draft !== '' && !PROFILE_ID_RE.test(draft);
  useEffect(() => {
    if (draft === profileId || draftIncomplete) return;
    const timer = setTimeout(() => updateParams({ profile: draft || null }), 250);
    return () => clearTimeout(timer);
  }, [draft, draftIncomplete, profileId, updateParams]);
  useEffect(() => {
    if (trimmedQuery === query) return;
    const timer = setTimeout(() => updateParams({ q: trimmedQuery || null }), 250);
    return () => clearTimeout(timer);
  }, [query, trimmedQuery, updateParams]);

  useEffect(() => {
    const id = request.begin();
    setList((current) => ({ ...current, loading: true }));
    void listExtensionTokens({
      profileId,
      ...(query ? { q: query } : {}),
      active: scope === 'active',
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }).then((res) => {
      if (!request.isLatest(id)) return;
      const last = res.ok
        ? lastPageIfPastEnd(page, res.data.items.length, res.data.total, PAGE_SIZE)
        : null;
      if (last !== null) {
        updateParamsRef.current({ page: last > 0 ? String(last + 1) : null }, false);
        return;
      }
      setList((current) =>
        res.ok
          ? { rows: res.data.items, total: res.data.total, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
  }, [nonce, page, profileId, query, reload, request, scope]);

  const columns = useMemo<AdminColumn<ExtensionToken>[]>(
    () => [
      {
        id: 'member',
        header: 'Member',
        cell: (row) => member(row.profileId, row.email),
      },
      {
        id: 'name',
        header: 'Key',
        cell: (row) => (
          <span className="flex min-w-0 flex-col">
            <span className="max-w-[12rem] truncate text-ink2">{row.name || 'Unnamed key'}</span>
            <span className="font-mono text-[12px] text-ink3">{row.tokenPrefix}…</span>
          </span>
        ),
      },
      {
        id: 'used',
        header: 'Last used',
        cell: (row) => <When iso={row.lastUsedAt} empty="Never" />,
      },
      {
        id: 'expires',
        header: 'Expires',
        hideBelow: 'md',
        cell: (row) => <When iso={row.expiresAt} />,
      },
      {
        id: 'status',
        header: 'Status',
        hideBelow: 'sm',
        cell: (row) => {
          const status = tokenStatus(row);
          return (
            <Badge tone={status === 'active' ? 'good' : status === 'revoked' ? 'bad' : 'neutral'}>
              {status}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: <span className="sr-only">Actions</span>,
        detail: false,
        cell: (row) =>
          tokenStatus(row) === 'active' ? (
            <button
              tabIndex={0}
              type="button"
              className={cn(btnCls, 'hover:text-bad')}
              onClick={(event) => {
                event.stopPropagation();
                setRevoking(row);
              }}
            >
              <KeyRoundIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Revoke
              <span className="sr-only"> {row.name || row.tokenPrefix}</span>
            </button>
          ) : null,
      },
    ],
    [member],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="search" aria-label="Filter extension connections" className={FILTER_BAR_CLASS}>
        <AdminTabs
          id="jobs-extension-status"
          label="Connection status"
          value={scope}
          onValueChange={(next) => updateParams({ status: next === 'active' ? null : next })}
          tabs={[
            {
              id: 'active',
              label: 'Active',
              info: {
                summary:
                  'Keys the Job Companion extension can sign in with now: not revoked, not expired.',
                points: [
                  'Revoke a key that leaked or belongs to a suspended account.',
                  'The member can create a new key from Jobs settings → AI & connections.',
                ],
              },
            },
            {
              id: 'all',
              label: 'All',
              info: { summary: 'Every key ever created, including revoked and expired ones.' },
            },
          ]}
        />
        <input
          type="search"
          aria-label="Search keys"
          placeholder="Search email, key name, or prefix"
          value={draftQuery}
          onChange={(event) => setDraftQuery(event.target.value)}
          className={cn(inputCls, 'min-h-8 w-64 max-w-full flex-none')}
        />
        <input
          type="search"
          aria-label="Profile id"
          placeholder="Filter by profile id"
          value={draftProfile}
          onChange={(event) => setDraftProfile(event.target.value)}
          aria-invalid={draftIncomplete || undefined}
          aria-describedby={draftIncomplete ? 'jobs-extension-profile-hint' : undefined}
          className={cn(inputCls, 'min-h-8 w-72 max-w-full flex-none font-mono')}
        />
        {draftIncomplete ? (
          <span id="jobs-extension-profile-hint" role="status" className="text-[12px] text-warn">
            Enter a full profile id
          </span>
        ) : null}
        {profileId || draftProfile || query || draftQuery ? (
          <button
            tabIndex={0}
            type="button"
            className={btnCls}
            onClick={() => {
              setDraftProfile('');
              setDraftQuery('');
              updateParams({ profile: null, q: null });
            }}
          >
            <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        ) : null}
      </div>
      {list.error ? (
        <div className="shrink-0 px-3 pt-2">
          <ErrorRetry message={list.error} onRetry={() => setNonce((n) => n + 1)} layout="banner" />
        </div>
      ) : null}
      <AdminTable
        label="Job Companion connections"
        rows={list.rows}
        columns={columns}
        rowKey={(row) => row.id}
        loading={list.loading}
        minWidth="38rem"
        detail={{
          title: (row) => row.name || 'Unnamed key',
          subtitle: (row) => row.email || row.profileId,
          fields: (row) => [
            { label: 'Key id', value: <span className="font-mono text-[12px]">{row.id}</span> },
            {
              label: 'Prefix',
              value: <span className="font-mono text-[12px]">{row.tokenPrefix}</span>,
            },
            { label: 'Created', value: <When iso={row.createdAt} /> },
            { label: 'Revoked', value: <When iso={row.revokedAt} empty="No" /> },
            {
              label: 'Profile id',
              value: <span className="font-mono text-[12px]">{row.profileId}</span>,
            },
          ],
        }}
        empty={
          <div className={consoleChrome.empty}>
            {profileId
              ? 'This member has no matching extension key.'
              : query
                ? 'No key matches this search.'
                : scope === 'active'
                  ? 'No active Job Companion connection.'
                  : 'No extension key has been created yet.'}
          </div>
        }
      />
      <div className={FOOTER_CLASS}>
        <RangeLine
          offset={page * PAGE_SIZE}
          count={list.rows.length}
          total={list.total}
          noun="keys"
        />
        <Pager
          page={page}
          pageSize={PAGE_SIZE}
          total={list.total}
          disabled={list.loading}
          onPage={(next) => updateParams({ page: next > 0 ? String(next + 1) : null }, false)}
        />
      </div>
      <ConfirmDialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title="Revoke this extension key?"
        description={
          revoking
            ? `${revoking.name || revoking.tokenPrefix} for ${revoking.email || revoking.profileId} stops working at the extension’s next call. The member signs in again with a new key from Jobs settings → AI & connections. This cannot be undone.`
            : ''
        }
        confirmLabel="Revoke key"
        destructive
        onConfirm={async () => {
          if (!revoking) return;
          const res = await revokeExtensionToken(revoking.id);
          if (!res.ok) throw new Error(res.error);
          toast('Key revoked', 'good');
          setNonce((n) => n + 1);
          onChanged();
        }}
      />
      {sheet}
    </div>
  );
}
