import { useEffect, useState } from 'react';
import { useLatestRequest, btnCls, ErrorRetry, inputCls } from './host';
import {
  listCompanyDiscovery,
  updateCompanyDiscovery,
  type CompanyDiscovery,
} from './jobsAdminApi';
import { relativeTime } from '@linearbits/shared/ui/relativeTime';
import { publicEvidenceUrl } from './jobsUi';

const states: Record<CompanyDiscovery['state'], string> = {
  queued: 'Queued',
  running: 'Checking',
  watching: 'Monitoring board',
  needs_website: 'Needs company website',
  retry: 'Will retry',
  paused: 'Paused',
  unsupported: 'Needs collection connector',
};

function DiscoveryRow({ row, onChanged }: { row: CompanyDiscovery; onChanged: () => void }) {
  const [websiteDraft, setWebsiteDraft] = useState<string | null>(null);
  const website = websiteDraft ?? row.websiteUrl;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: 'retry' | 'pause') {
    if (busy) return;
    setBusy(true);
    try {
      const result = await updateCompanyDiscovery(
        row.id,
        action,
        action === 'retry' ? website : '',
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError('');
      if (action === 'retry') setWebsiteDraft(null);
      onChanged();
    } catch {
      setError('Could not update discovery. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="rounded-lg border border-edge p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{row.company}</strong>
        <span>{states[row.state]}</span>
      </div>
      <p className="my-2 text-sm text-ink3">{row.detail || 'Waiting for a background check.'}</p>
      <p className="mb-2 text-xs text-ink3">
        {row.sources?.length ? `Seen through ${row.sources.join(', ')} · ` : ''}
        {row.applications} tracked {row.applications === 1 ? 'application' : 'applications'} · Retry
        attempts: {row.attempts} · Last checked{' '}
        {row.lastCheckedAt ? (
          <time dateTime={row.lastCheckedAt} title={row.lastCheckedAt}>
            {relativeTime(row.lastCheckedAt)}
          </time>
        ) : (
          '—'
        )}
      </p>
      {!!row.observations?.length && (
        <ul
          className="mb-3 space-y-1 text-xs text-ink3"
          aria-label={`Source evidence for ${row.company}`}
        >
          {row.observations.map((observation) => {
            const href = publicEvidenceUrl(observation.sampleUrl);
            return (
              <li key={observation.source}>
                {href ? (
                  <a className="underline" href={href} target="_blank" rel="noopener noreferrer">
                    View {observation.source} posting
                  </a>
                ) : (
                  observation.source
                )}
                {' · Last seen '}
                <time dateTime={observation.lastSeenAt} title={observation.lastSeenAt}>
                  {relativeTime(observation.lastSeenAt)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          className={`${inputCls} min-w-64 flex-1`}
          aria-label={`Careers URL for ${row.company}`}
          placeholder="https://company.com/careers"
          type="url"
          value={website}
          onChange={(event) => setWebsiteDraft(event.target.value)}
          disabled={busy || row.state === 'running'}
        />
        <button
          className={btnCls}
          disabled={busy || row.state === 'running'}
          onClick={() => void act('retry')}
        >
          Queue check
        </button>
        <button
          className={btnCls}
          disabled={busy || row.state === 'running' || row.state === 'paused'}
          onClick={() => void act('pause')}
        >
          Pause discovery
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
    </article>
  );
}

export function CompanyDiscoveryPanel() {
  const request = useLatestRequest();
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [rows, setRows] = useState<CompanyDiscovery[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const id = request.begin();
    setLoading(true);
    let active = true;
    const timer = setTimeout(() => {
      void listCompanyDiscovery(query, offset)
        .then((result) => {
          if (!active || !request.isLatest(id)) return;
          if (!result.ok) {
            setLoading(false);
            setError(result.error);
            return;
          }
          const count = result.data.total;
          if (count !== undefined && offset > 0 && offset >= count) {
            setTotal(count);
            setOffset(Math.floor(Math.max(0, count - 1) / 100) * 100);
            return;
          }
          setRows(result.data.items);
          setTotal(count ?? result.data.items.length);
          setError('');
          setLoading(false);
        })
        .catch(() => {
          if (!active || !request.isLatest(id)) return;
          setLoading(false);
          setError('Could not load company discovery.');
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, offset, nonce, request]);
  return (
    <section
      className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
      aria-label="Company discovery queue"
    >
      <p className="text-sm text-ink3">
        Feed publishers and saved applications help discover public career boards. Companies share
        one background check; known boards keep their regular polling schedule. Pausing discovery
        does not pause an existing board.
      </p>
      <div className="flex gap-2">
        <input
          className={`${inputCls} flex-1`}
          aria-label="Search company discovery"
          placeholder="Search companies"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOffset(0);
          }}
        />
        <button className={btnCls} onClick={() => setNonce((n) => n + 1)}>
          Refresh
        </button>
      </div>
      {error && <ErrorRetry message={error} onRetry={() => setNonce((n) => n + 1)} />}
      {loading && <p role="status">Loading discovery queue…</p>}
      {!loading && !error && rows.length === 0 && <p>No companies awaiting discovery.</p>}
      {rows.map((row) => (
        <DiscoveryRow key={row.id} row={row} onChanged={() => setNonce((n) => n + 1)} />
      ))}
      <div className="flex items-center gap-3" aria-label="Discovery pagination">
        <button
          className={btnCls}
          disabled={loading || offset === 0}
          onClick={() => setOffset((n) => Math.max(0, n - 100))}
        >
          Previous
        </button>
        <span className="text-xs text-ink3">
          {total} companies · Page {Math.floor(offset / 100) + 1}
        </span>
        <button
          className={btnCls}
          disabled={loading || offset + 100 >= total}
          onClick={() => setOffset((n) => n + 100)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
