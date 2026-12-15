import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  CircleAlert,
  Clock3,
  Globe2,
  Loader2,
  Radar,
  Save,
  Sparkles,
} from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  useLatestRequest,
  applyMutationResult,
  AdminTable,
  type AdminColumn,
  consoleChrome,
  btnCls,
  ErrorRetry,
  LoadingLine,
  primaryBtnCls,
  useUnsavedChangesWarning,
  StatCard,
  useToast,
} from './host';
import {
  getAdminIngestHealth,
  getIngestSettings,
  getSourceStats,
  testAdminSource,
  updateIngestSettings,
  type IngestMarket,
  type IngestSettings,
  type IngestSource,
  type SourceStats,
  type SourceYield,
} from './jobsAdminApi';
import { Badge, When } from './jobsUi';
import { probeStatus } from './IngestSourcesList';
import {
  isAtsProvider,
  ROLE_CATEGORIES,
  roleLabel,
  sourceLabel,
  type RoleCategory,
} from './jobsVocabulary';

const MARKET_OPTIONS: readonly { id: IngestMarket; label: string; hint: string }[] = [
  {
    id: 'us',
    label: 'United States',
    hint: 'Keep US roles; a remote role needs a US signal. Worldwide-only remote roles are dropped.',
  },
  {
    id: 'global',
    label: 'Worldwide',
    hint: 'Keep roles in every country, remote-anywhere roles included.',
  },
];

function sameCategories(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

type PolicyState = { settings: IngestSettings | null; loading: boolean; error: string };

/** The operator's ingest policy: market, kept tech roles, board discovery. */
function IngestPolicyCard({ onSaved }: { onSaved: () => void }) {
  const { toast } = useToast();
  const request = useLatestRequest();
  const [state, setState] = useState<PolicyState>({ settings: null, loading: true, error: '' });
  const [nonce, setNonce] = useState(0);
  const [market, setMarket] = useState<IngestMarket>('us');
  const [categories, setCategories] = useState<RoleCategory[]>([...ROLE_CATEGORIES]);
  const [discover, setDiscover] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const id = request.begin();
    setState((current) => ({ ...current, loading: true }));
    void getIngestSettings().then((res) => {
      if (!request.isLatest(id)) return;
      if (!res.ok) {
        setState((current) => ({ ...current, loading: false, error: res.error }));
        return;
      }
      setState({ settings: res.data, loading: false, error: '' });
      setMarket(res.data.market);
      setCategories(res.data.roleCategories);
      setDiscover(res.data.autoDiscoverBoards);
    });
  }, [request, nonce]);

  const settings = state.settings;
  const dirty =
    settings !== null &&
    (market !== settings.market ||
      discover !== settings.autoDiscoverBoards ||
      !sameCategories(categories, settings.roleCategories));
  useUnsavedChangesWarning(dirty);

  const save = async () => {
    setSaving(true);
    const res = await updateIngestSettings({
      market,
      roleCategories: categories,
      autoDiscoverBoards: discover,
    });
    setSaving(false);
    applyMutationResult(res, toast, {
      successMessage: 'Ingest policy saved; the next poll applies it',
      onSuccess: (saved) => {
        setState({ settings: saved, loading: false, error: '' });
        onSaved();
      },
    });
  };

  if (state.error && !settings) {
    return (
      <ErrorRetry message={state.error} onRetry={() => setNonce((n) => n + 1)} layout="banner" />
    );
  }
  if (!settings) return <LoadingLine>Loading the ingest policy…</LoadingLine>;

  return (
    <section
      aria-label="Ingest policy"
      className="flex flex-col gap-3 rounded-xl border border-edge bg-panel p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold text-ink">Ingest policy</h3>
        <Badge tone={settings.ingestEnabled ? 'good' : 'bad'}>
          {settings.ingestEnabled ? 'Polling on' : 'Polling off on this service'}
        </Badge>
        <Badge tone={settings.techOnly ? 'good' : 'warn'}>
          {settings.techOnly ? 'Tech roles only' : 'Tech filter off (JOBS_IT_ONLY)'}
        </Badge>
      </div>
      {!settings.ingestEnabled ? (
        <p className="flex items-start gap-1.5 text-[11px] text-bad">
          <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          JOBS_INGEST_ENABLED is not set on the API service, so no board or feed is polled. Set it
          on one service; the loops then run on one replica at a time.
        </p>
      ) : null}

      <fieldset className="flex flex-col gap-1.5">
        <legend className={consoleChrome.metaLabel}>Market</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {MARKET_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-xs',
                market === option.id ? 'border-accent bg-panel2' : 'border-edge',
              )}
            >
              <input
                type="radio"
                name="jobs-ingest-market"
                value={option.id}
                checked={market === option.id}
                onChange={() => setMarket(option.id)}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span className="block font-medium text-ink">{option.label}</span>
                <span className="block text-[11px] leading-4 text-ink3">{option.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-1.5">
        <legend className={consoleChrome.metaLabel}>
          Tech roles kept ({categories.length} of {ROLE_CATEGORIES.length})
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {ROLE_CATEGORIES.map((category) => {
            const checked = categories.includes(category);
            return (
              <label
                key={category}
                className={cn(
                  'flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]',
                  checked ? 'border-accent text-ink' : 'border-edge text-ink3',
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={checked && categories.length === 1}
                  onChange={() =>
                    setCategories((current) =>
                      checked
                        ? current.filter((value) => value !== category)
                        : ROLE_CATEGORIES.filter(
                            (value) => value === category || current.includes(value),
                          ),
                    )
                  }
                />
                {roleLabel(category)}
              </label>
            );
          })}
        </div>
        <p className="text-[11px] text-ink3">
          Every posting is classified from its title; anything outside these roles, and anything
          that is not a tech role at all, is never ingested.
        </p>
      </fieldset>

      <label className="flex cursor-pointer items-start gap-2 text-xs">
        <input
          type="checkbox"
          checked={discover}
          onChange={(event) => setDiscover(event.target.checked)}
          className="mt-0.5"
        />
        <span>
          <span className="block font-medium text-ink">Discover company boards from feeds</span>
          <span className="block text-[11px] leading-4 text-ink3">
            When a feed posting links to a public Greenhouse, Lever, Ashby, Workday or other ATS
            board, register that board so its complete listing is polled. Up to 100 new boards per
            feed poll; a discovered board that fails five polls in a row stops polling.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={primaryBtnCls}
          disabled={!dirty || saving}
          onClick={() => void save()}
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Save policy
        </button>
        {dirty ? (
          <button
            type="button"
            className={btnCls}
            onClick={() => {
              setMarket(settings.market);
              setCategories(settings.roleCategories);
              setDiscover(settings.autoDiscoverBoards);
            }}
          >
            Reset
          </button>
        ) : null}
      </div>
    </section>
  );
}

type YieldRow = SourceYield & {
  kind: 'ats' | 'feed';
  config: IngestSource | undefined;
  discoveredFromHere: number;
};

/** Joins the catalog counts with each feed's last-poll yield. */
export function yieldRows(stats: SourceStats, sources: readonly IngestSource[]): YieldRow[] {
  const bySource = new Map(stats.sources.map((row) => [row.source, row]));
  const keys = new Set<string>([...bySource.keys(), ...sources.map((source) => source.source)]);
  const config = new Map(sources.map((source) => [source.source, source]));
  return [...keys]
    .map((key) => {
      const row = bySource.get(key) ?? {
        source: key,
        boards: 0,
        polledBoards: 0,
        discoveredBoards: 0,
        failingBoards: 0,
        activeJobs: 0,
        new24h: 0,
        new7d: 0,
        new30d: 0,
        totalJobs: 0,
        lastNewAt: null,
      };
      const source = config.get(key);
      const kind: YieldRow['kind'] = source?.kind === 'ats' || isAtsProvider(key) ? 'ats' : 'feed';
      return { ...row, kind, config: source, discoveredFromHere: stats.discoveredBy[key] ?? 0 };
    })
    .sort((a, b) => b.activeJobs - a.activeJobs || a.source.localeCompare(b.source));
}

function share(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '';
  const pct = (part / whole) * 100;
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`;
}

/** "Where jobs come from": the catalog per feed and ATS, and the ingest policy. */
export function SourceYieldPanel({
  sources,
  reload,
  onChanged,
}: {
  sources: readonly IngestSource[];
  reload: number;
  onChanged: () => void;
}) {
  const request = useLatestRequest();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{
    stats: SourceStats | null;
    loading: boolean;
    error: string;
  }>({ stats: null, loading: true, error: '' });
  const [ingestHealth, setIngestHealth] = useState<
    Record<
      string,
      {
        runs24h: number;
        errorRuns24h: number;
        fetched24h: number;
        kept24h: number;
        yieldPct: number;
      }
    >
  >({});
  const [probingSources, setProbingSources] = useState<Set<string>>(() => new Set());
  const [probeResults, setProbeResults] = useState<
    Record<string, { ok: boolean; count?: number; durationMs?: number; error?: string }>
  >({});
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const id = request.begin();
    setState((current) => ({ ...current, loading: true }));
    void getSourceStats().then((res) => {
      if (!request.isLatest(id)) return;
      setState((current) =>
        res.ok
          ? { stats: res.data, loading: false, error: '' }
          : { ...current, loading: false, error: res.error },
      );
    });
    void Promise.resolve(getAdminIngestHealth())
      .then((items) => {
        if (!request.isLatest(id) || !Array.isArray(items)) return;
        const next: Record<
          string,
          {
            runs24h: number;
            errorRuns24h: number;
            fetched24h: number;
            kept24h: number;
            yieldPct: number;
          }
        > = {};
        for (const item of items) {
          next[item.source] = {
            runs24h: item.runs24h,
            errorRuns24h: item.errorRuns24h,
            fetched24h: item.fetched24h,
            kept24h: item.kept24h,
            yieldPct: item.yieldPct,
          };
        }
        setIngestHealth(next);
      })
      .catch(() => {});
  }, [request, nonce, reload]);

  const rows = useMemo(
    () => (state.stats ? yieldRows(state.stats, sources) : []),
    [state.stats, sources],
  );
  const totals = state.stats?.totals;
  const discoveredTotal = state.stats
    ? Object.values(state.stats.discoveredBy).reduce((sum, count) => sum + count, 0)
    : 0;

  const columns = useMemo<AdminColumn<YieldRow>[]>(
    () => [
      {
        id: 'source',
        header: 'Source',
        sortValue: (row) => sourceLabel(row.source),
        cell: (row) => (
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="truncate font-medium text-ink">
              {row.config?.displayName || sourceLabel(row.source)}
            </span>
            <Badge>{row.kind === 'ats' ? 'ATS' : 'Feed'}</Badge>
            {row.config && !row.config.enabled ? <Badge tone="warn">off</Badge> : null}
            {row.config?.missingCredentials?.length ? <Badge tone="warn">needs key</Badge> : null}
          </span>
        ),
      },
      {
        id: 'active',
        header: 'Live roles',
        align: 'right',
        sortValue: (row) => row.activeJobs,
        cell: (row) => (
          <span className="tabular-nums">
            {row.activeJobs.toLocaleString()}
            {totals ? (
              <span className="ms-1 text-[10px] text-ink3">
                {share(row.activeJobs, totals.activeJobs)}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'new24h',
        header: 'New 24 h',
        align: 'right',
        sortValue: (row) => row.new24h,
        cell: (row) => <span className="tabular-nums">{row.new24h.toLocaleString()}</span>,
      },
      {
        id: 'new7d',
        header: 'New 7 d',
        align: 'right',
        hideBelow: 'sm',
        sortValue: (row) => row.new7d,
        cell: (row) => <span className="tabular-nums">{row.new7d.toLocaleString()}</span>,
      },
      {
        id: 'new30d',
        header: 'New 30 d',
        align: 'right',
        hideBelow: 'md',
        sortValue: (row) => row.new30d,
        cell: (row) => <span className="tabular-nums">{row.new30d.toLocaleString()}</span>,
      },
      {
        id: 'boards',
        header: 'Boards',
        align: 'right',
        hideBelow: 'md',
        sortValue: (row) => row.boards,
        cell: (row) =>
          row.kind === 'ats' ? (
            <span
              className="tabular-nums"
              title={`${row.polledBoards} polling, ${row.failingBoards} failing`}
            >
              {row.polledBoards.toLocaleString()}
              <span className="text-ink3">/{row.boards.toLocaleString()}</span>
              {row.failingBoards > 0 ? (
                <span className="ms-1 text-[10px] text-bad">{row.failingBoards} failing</span>
              ) : null}
            </span>
          ) : (
            <span className="tabular-nums text-ink3" title="Employers seen on this feed">
              {row.boards.toLocaleString()} employers
            </span>
          ),
      },
      {
        id: 'lastPoll',
        header: 'Last feed poll',
        hideBelow: 'lg',
        sortValue: (row) => row.config?.lastJobCount ?? -1,
        cell: (row) => {
          const config = row.config;
          if (row.kind === 'ats' || !config) {
            return row.discoveredBoards > 0 ? (
              <span className="text-[11px] text-ink3">
                {row.discoveredBoards.toLocaleString()} discovered
              </span>
            ) : (
              <span className="text-ink3">—</span>
            );
          }
          if (config.lastError) {
            return (
              <span className="text-bad" title={config.lastError}>
                {config.lastError}
              </span>
            );
          }
          if (!config.lastSucceededAt) {
            return (
              <span className="text-ink3">
                {config.lastPolledAt ? 'No successful poll' : 'Not polled yet'}
              </span>
            );
          }
          return (
            <span className="text-[11px] tabular-nums text-ink2">
              {config.lastJobCount.toLocaleString()} fetched ·{' '}
              <span className="text-good">{(config.lastKeptCount ?? 0).toLocaleString()} kept</span>
              {row.discoveredFromHere > 0 ? (
                <span className="text-ink3">
                  {' '}
                  · {row.discoveredFromHere.toLocaleString()} boards found
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'lastNew',
        header: 'Last new role',
        hideBelow: 'lg',
        sortValue: (row) => row.lastNewAt ?? '',
        cell: (row) => <When iso={row.lastNewAt} empty="Never" />,
      },
      {
        id: 'healthProbe',
        header: '24h Yield / Probe',
        align: 'right',
        hideBelow: 'md',
        sortValue: (row) => ingestHealth[row.source]?.fetched24h ?? 0,
        cell: (row) => {
          const h = ingestHealth[row.source];
          const probe = probeResults[row.source];
          const busy = probingSources.has(row.source);
          return (
            <div className="flex items-center justify-end gap-1.5">
              {h ? (
                <span
                  className="text-[11px] tabular-nums text-ink3"
                  title={`${h.runs24h} runs, ${h.errorRuns24h} failed`}
                >
                  {h.kept24h}/{h.fetched24h} ({h.yieldPct.toFixed(0)}%)
                  {h.errorRuns24h > 0 ? (
                    <span className="ms-1 text-bad">· {h.errorRuns24h} err</span>
                  ) : null}
                </span>
              ) : null}
              {probe ? (
                <span className={cn('text-[11px] tabular-nums', probeStatus(probe).className)}>
                  {probeStatus(probe).text}
                </span>
              ) : null}
              {row.kind === 'feed' && row.config?.implemented ? (
                <button
                  type="button"
                  className={btnCls}
                  disabled={busy}
                  onClick={() => {
                    void (async () => {
                      setProbingSources((prev) => new Set(prev).add(row.source));
                      try {
                        const res = await testAdminSource(row.source);
                        if (res.ok && res.data) {
                          const data = res.data;
                          setProbeResults((prev) => ({
                            ...prev,
                            [row.source]: {
                              ok: data.ok,
                              ...(data.count !== undefined ? { count: data.count } : {}),
                              ...(data.durationMs !== undefined
                                ? { durationMs: data.durationMs }
                                : {}),
                              ...(data.error !== undefined ? { error: data.error } : {}),
                            },
                          }));
                        } else {
                          setProbeResults((prev) => ({
                            ...prev,
                            [row.source]: {
                              ok: false,
                              error: res.ok ? 'Empty response' : res.error,
                            },
                          }));
                        }
                      } catch {
                        setProbeResults((prev) => ({
                          ...prev,
                          [row.source]: { ok: false, error: 'Could not test source' },
                        }));
                      } finally {
                        setProbingSources((prev) => {
                          const next = new Set(prev);
                          next.delete(row.source);
                          return next;
                        });
                      }
                    })();
                  }}
                >
                  {busy ? '…' : 'Test'}
                </button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [ingestHealth, probeResults, probingSources, totals],
  );

  const maxCategory = Math.max(1, ...(state.stats?.categories.map((row) => row.activeJobs) ?? [1]));

  return (
    // Sections keep their natural height inside this scrolling column: the
    // AdminTable fills a flex parent (min-h-0 flex-1) and would collapse to 0.
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 [&>*]:shrink-0">
      {state.error ? <ErrorRetry message={state.error} onRetry={refresh} layout="banner" /> : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Live tech roles"
          value={totals ? totals.activeJobs.toLocaleString() : '—'}
          sub={totals ? `${totals.totalJobs.toLocaleString()} ever ingested` : undefined}
          icon={Briefcase}
          loading={state.loading && !state.stats}
        />
        <StatCard
          label="New roles"
          value={totals ? totals.new24h.toLocaleString() : '—'}
          sub={
            totals
              ? `last 24 h · ${totals.new7d.toLocaleString()} in 7 d · ${totals.new30d.toLocaleString()} in 30 d`
              : undefined
          }
          icon={Clock3}
          tone="good"
          loading={state.loading && !state.stats}
        />
        <StatCard
          label="Sources producing"
          value={rows.filter((row) => row.activeJobs > 0).length.toLocaleString()}
          sub={`of ${rows.length.toLocaleString()} feeds and ATS providers`}
          icon={Globe2}
          tone="info"
          loading={state.loading && !state.stats}
        />
        <StatCard
          label="Boards discovered"
          value={discoveredTotal.toLocaleString()}
          sub={
            totals
              ? `${totals.polledBoards.toLocaleString()} company boards polling in all`
              : undefined
          }
          icon={Radar}
          loading={state.loading && !state.stats}
        />
      </div>

      <section aria-label="Jobs by source" className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={consoleChrome.metaLabel}>Where jobs come from</h3>
          {state.stats?.generatedAt ? (
            <span className="text-[11px] text-ink3">
              Counted <When iso={state.stats.generatedAt} />
            </span>
          ) : null}
          <button type="button" className={cn(btnCls, 'ms-auto')} onClick={refresh}>
            {state.loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Recount
          </button>
        </div>
        <AdminTable
          label="Jobs by source"
          rows={rows}
          columns={columns}
          rowKey={(row) => row.source}
          loading={state.loading && !state.stats}
          defaultSort={{ id: 'active', direction: 'desc' }}
          minWidth="36rem"
          empty={<div className={consoleChrome.empty}>No source has produced a role yet.</div>}
        />
      </section>

      {state.stats && state.stats.categories.length > 0 ? (
        <section aria-label="Live roles by tech role" className="flex flex-col gap-1.5">
          <h3 className={consoleChrome.metaLabel}>Live roles by tech role</h3>
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
            {state.stats.categories.map((row) => (
              <li key={row.category} className="flex items-center gap-2 text-[11px]">
                <span className="w-28 shrink-0 truncate text-ink2">{roleLabel(row.category)}</span>
                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2">
                  <span
                    className="block h-full rounded-full bg-accent"
                    style={{ width: `${Math.max(2, (row.activeJobs / maxCategory) * 100)}%` }}
                  />
                </span>
                <span className="w-12 shrink-0 text-end tabular-nums text-ink2">
                  {row.activeJobs.toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <IngestPolicyCard
        onSaved={() => {
          refresh();
          onChanged();
        }}
      />
    </div>
  );
}
