import { useCallback, useEffect, useState } from 'react';
import { Check, GitMerge, Loader2, RefreshCw, Scissors, Sparkles, X } from 'lucide-react';
import {
  btnCls,
  ErrorRetry,
  primaryBtnCls,
  useToast,
  useLatestRequest,
  ConfirmDialog,
} from './host';
import {
  approveCompanySuggestion,
  getDuplicatesAdmin,
  listCompanySuggestionsAdmin,
  mergeCompaniesManual,
  mergeJobsManual,
  rejectCompanySuggestion,
  runDedupeSweep,
  splitDuplicateJob,
  type AdminCompanySuggestion,
  type DedupeSweepReport,
  type DuplicateCompanyCandidate,
  type DuplicateJobCluster,
} from './jobsAdminApi';
import { sourceLabel } from './jobsVocabulary';

/** A merge or split that waits for the operator to confirm it. */
interface PendingAction {
  title: string;
  description: string;
  confirmLabel: string;
  run: () => Promise<void>;
}

export function DuplicatesMergePanel({ onBoardChanged }: { onBoardChanged?: () => void }) {
  const { toast } = useToast();
  const request = useLatestRequest();
  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<AdminCompanySuggestion[] | null>(null);
  const [suggestionOffset, setSuggestionOffset] = useState(0);
  const [suggestionTotal, setSuggestionTotal] = useState(0);
  const [suggestionPending, setSuggestionPending] = useState(0);
  const [clusters, setClusters] = useState<DuplicateJobCluster[]>([]);
  const [companyPairs, setCompanyPairs] = useState<DuplicateCompanyCandidate[]>([]);
  const [busyKey, setBusyKey] = useState('');
  const [loadError, setLoadError] = useState('');
  const [lastSweep, setLastSweep] = useState<DedupeSweepReport | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  const load = useCallback(async () => {
    const id = request.begin();
    setLoading(true);
    const [sugg, dupes] = await Promise.allSettled([
      listCompanySuggestionsAdmin(suggestionOffset),
      getDuplicatesAdmin(),
    ]);
    if (!request.isLatest(id)) return;
    if (sugg.status === 'fulfilled') {
      setSuggestions(sugg.value.suggestions);
      setSuggestionTotal(sugg.value.total);
      setSuggestionPending(sugg.value.pending);
      if (suggestionOffset > 0 && suggestionOffset >= sugg.value.total) {
        setSuggestionOffset(Math.floor(Math.max(0, sugg.value.total - 1) / 25) * 25);
      }
    }
    if (dupes.status === 'fulfilled') {
      setClusters(dupes.value.jobClusters);
      setCompanyPairs(dupes.value.companyCandidates);
    }
    const errors = [sugg, dupes].flatMap((result) =>
      result.status === 'rejected'
        ? [
            result.reason instanceof Error
              ? result.reason.message
              : 'Could not load the review queue.',
          ]
        : [],
    );
    setLoadError(errors.join(' '));
    setLoading(false);
  }, [request, suggestionOffset]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSweep = async () => {
    setBusyKey('sweep');
    const res = await runDedupeSweep();
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    setLastSweep(res.data.report);
    const r = res.data.report;
    toast(
      `Swept ${r.scannedJobs} jobs: merged ${r.mergedExact} exact and ${r.mergedFuzzy} fuzzy duplicates`,
      'good',
    );
    await load();
  };

  const handleApproveSuggestion = async (s: AdminCompanySuggestion) => {
    setBusyKey(`sugg:${s.id}`);
    const res = await approveCompanySuggestion(s.id);
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    toast(
      res.data.pollRequested
        ? `${s.companyName} approved and a poll was requested`
        : `${s.companyName} approved. The board is paused.`,
      'good',
    );
    onBoardChanged?.();
    await load();
  };

  const handleRejectSuggestion = async (s: AdminCompanySuggestion) => {
    setBusyKey(`sugg-rej:${s.id}`);
    const res = await rejectCompanySuggestion(s.id, { status: 'rejected' });
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    toast(`${s.companyName} marked rejected`, 'info');
    await load();
  };

  const handleMergeCompanies = async (pair: DuplicateCompanyCandidate) => {
    setBusyKey(`comp:${pair.keepId}:${pair.mergeId}`);
    const res = await mergeCompaniesManual(pair.keepId, pair.mergeId);
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    toast(
      `Merged ${pair.mergeName} into ${pair.keepName} (${res.data.result.movedJobs} moved, ${res.data.result.mergedJobs} deduped)`,
      'good',
    );
    onBoardChanged?.();
    await load();
  };

  const handlePromoteJob = async (cluster: DuplicateJobCluster, newWinnerId: string) => {
    setBusyKey(`job-merge:${newWinnerId}`);
    const res = await mergeJobsManual(newWinnerId, cluster.canonicalId);
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    toast('Promoted selected posting to canonical primary', 'good');
    await load();
  };

  const handleSplitJob = async (cluster: DuplicateJobCluster, childId: string) => {
    setBusyKey(`job-split:${childId}`);
    const res = await splitDuplicateJob(cluster.canonicalId, childId, 'admin_manual_split');
    setBusyKey('');
    if (!res.ok) {
      toast(res.error, 'bad');
      return;
    }
    toast('Split job out and saved exclusion so sweeps keep them separate', 'good');
    await load();
  };

  return (
    <div className="space-y-6">
      {loadError ? (
        <ErrorRetry message={loadError} onRetry={() => void load()} layout="banner" />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-b0 bg-bg1 px-4 py-3">
        <div>
          <h3 className="text-sm font-medium text-ink0">
            Company Suggestions &amp; Cross-Source Deduplication
          </h3>
          <p className="text-xs text-ink2">
            Promote submitted company websites, consolidate duplicate company boards, and review or
            split multi-source job clusters.
          </p>
          {lastSweep ? (
            <p className="mt-1 text-[11px] text-ink3">
              Last sweep: {lastSweep.scannedJobs} active jobs scanned · {lastSweep.mergedExact}{' '}
              exact · {lastSweep.mergedFuzzy} fuzzy merged
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={btnCls}
            disabled={loading || busyKey !== ''}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            className={primaryBtnCls}
            disabled={busyKey !== '' || loading}
            onClick={() => void handleSweep()}
          >
            {busyKey === 'sweep' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Run dedupe sweep
          </button>
        </div>
      </div>

      {/* Community Company Website Suggestions */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink2">
            Submitted Company Websites ({suggestionTotal} total, {suggestionPending} pending)
          </h4>
        </div>
        {suggestions === null ? null : suggestions.length === 0 ? (
          <p className="rounded-lg border border-b0 bg-bg1 px-4 py-3 text-xs text-ink3">
            No company websites submitted yet.
          </p>
        ) : (
          <div className="divide-y divide-b0 overflow-hidden rounded-lg border border-b0 bg-bg1">
            {suggestions.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink0">{s.companyName}</span>
                    <span className="rounded bg-bg2 px-1.5 py-0.5 text-[10px] uppercase text-ink2">
                      {s.status}
                    </span>
                    {s.detectedProvider ? (
                      <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent">
                        {sourceLabel(s.detectedProvider)}
                        {s.detectedToken ? ` (${s.detectedToken})` : ''}
                      </span>
                    ) : null}
                    {typeof s.liveJobCount === 'number' ? (
                      <span className="text-[11px] text-good">{s.liveJobCount} live jobs</span>
                    ) : null}
                  </div>
                  <div className="truncate text-[11px] text-ink3">{s.careersUrl}</div>
                  {s.notes ? <p className="break-words text-[11px] text-ink2">{s.notes}</p> : null}
                  {s.discoverySummary ? (
                    <div className="text-[11px] text-ink2">{s.discoverySummary}</div>
                  ) : null}
                </div>
                {s.status === 'pending' ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className={primaryBtnCls}
                      disabled={busyKey !== '' || loading}
                      onClick={() => void handleApproveSuggestion(s)}
                    >
                      {busyKey === `sugg:${s.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      Approve &amp; Poll
                    </button>
                    <button
                      type="button"
                      className={btnCls}
                      disabled={busyKey !== '' || loading}
                      onClick={() => void handleRejectSuggestion(s)}
                    >
                      <X className="h-3 w-3" />
                      Reject
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {suggestionTotal > 25 || suggestionOffset > 0 ? (
          <div className="flex items-center gap-2" aria-label="Company suggestions pagination">
            <button
              type="button"
              className={btnCls}
              disabled={loading || busyKey !== '' || suggestionOffset === 0}
              onClick={() => setSuggestionOffset((offset) => offset - 25)}
            >
              Previous
            </button>
            <button
              type="button"
              className={btnCls}
              disabled={loading || busyKey !== '' || suggestionOffset + 25 >= suggestionTotal}
              onClick={() => setSuggestionOffset((offset) => offset + 25)}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>

      {/* Duplicate Company Candidates */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink2">
          Duplicate Company Boards ({companyPairs.length})
        </h4>
        {companyPairs.length === 0 ? (
          <p className="rounded-lg border border-b0 bg-bg1 px-4 py-3 text-xs text-ink3">
            No duplicate company boards detected right now.
          </p>
        ) : (
          <div className="divide-y divide-b0 overflow-hidden rounded-lg border border-b0 bg-bg1">
            {companyPairs.map((pair) => (
              <div
                key={`${pair.keepId}:${pair.mergeId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink0">{pair.keepName}</span>
                    <span className="rounded bg-good/15 px-1.5 py-0.5 text-[10px] text-good">
                      Keep: {sourceLabel(pair.keepProvider)} ({pair.keepJobs} roles)
                    </span>
                    <span className="text-ink3">← merge</span>
                    <span className="rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn">
                      {pair.mergeName} · {sourceLabel(pair.mergeProvider)} ({pair.mergeJobs} roles)
                    </span>
                  </div>
                  <div className="text-[11px] text-ink3">
                    Match: {pair.reason} · keep token <code>{pair.keepToken || pair.keepSlug}</code>
                  </div>
                </div>
                <button
                  type="button"
                  className={btnCls}
                  disabled={busyKey !== '' || loading}
                  onClick={() =>
                    setPending({
                      title: `Merge ${pair.mergeName} into ${pair.keepName}?`,
                      description: `${pair.mergeName} is deleted and its ${pair.mergeJobs} roles move to ${pair.keepName}. This cannot be undone.`,
                      confirmLabel: 'Merge companies',
                      run: () => handleMergeCompanies(pair),
                    })
                  }
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  Merge companies
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Duplicate Job Clusters */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink2">
          Merged Job Clusters ({clusters.length})
        </h4>
        {clusters.length === 0 ? (
          <p className="rounded-lg border border-b0 bg-bg1 px-4 py-3 text-xs text-ink3">
            No active multi-source duplicate job clusters right now.
          </p>
        ) : (
          <div className="space-y-3">
            {clusters.map((cluster) => (
              <div
                key={cluster.canonicalId}
                className="overflow-hidden rounded-lg border border-b0 bg-bg1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-b0 bg-bg2/40 px-4 py-2 text-xs">
                  <div>
                    <span className="font-medium text-ink0">{cluster.title}</span>
                    <span className="ml-2 text-ink2">
                      {cluster.companyName} · {cluster.location || (cluster.remote ? 'Remote' : '')}
                    </span>
                  </div>
                  <span className="text-[11px] text-ink3">
                    {cluster.duplicateCount + 1} sightings (primary:{' '}
                    {sourceLabel(cluster.primaryProvider)})
                  </span>
                </div>
                {cluster.requisitionConflict && (
                  <p className="border-b border-b0 px-4 py-2 text-xs text-warn" role="status">
                    Review required: this cluster contains different requisitions from the same
                    board. Compare the requisition IDs and split separate vacancies.
                  </p>
                )}
                <div className="divide-y divide-b0">
                  {cluster.members.map((m) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              m.isCanonical ? 'bg-good/15 text-good' : 'bg-bg2 text-ink2'
                            }`}
                          >
                            {m.isCanonical ? 'Canonical' : 'Duplicate'}
                          </span>
                          <span className="font-medium text-ink0">
                            {sourceLabel(m.provider)} (priority {m.sourcePriority})
                          </span>
                          <span className="text-ink2">{m.title}</span>
                          {m.externalId && (
                            <span className="text-ink3">Requisition: {m.externalId}</span>
                          )}
                          {m.salaryMin || m.salaryMax ? (
                            <span className="text-[11px] text-good">
                              {m.salaryCurrency || 'USD'} {m.salaryMin ?? '?'}–{m.salaryMax ?? '?'}
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate text-[11px] text-ink3">{m.applyUrl}</div>
                      </div>
                      {!m.isCanonical ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            className={btnCls}
                            disabled={busyKey !== '' || loading}
                            onClick={() =>
                              setPending({
                                title: `Make the ${sourceLabel(m.provider)} posting primary?`,
                                description: `The current primary posting of ${cluster.title} merges into it, and any split between the two is lifted.`,
                                confirmLabel: 'Make primary',
                                run: () => handlePromoteJob(cluster, m.id),
                              })
                            }
                          >
                            <GitMerge className="h-3 w-3" />
                            Make primary
                          </button>
                          <button
                            type="button"
                            className={btnCls}
                            disabled={busyKey !== '' || loading}
                            onClick={() =>
                              setPending({
                                title: `Split the ${sourceLabel(m.provider)} posting out?`,
                                description: `It becomes a separate job, and dedupe sweeps never merge it into ${cluster.title} again.`,
                                confirmLabel: 'Split',
                                run: () => handleSplitJob(cluster, m.id),
                              })
                            }
                          >
                            <Scissors className="h-3 w-3" />
                            Split
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <ConfirmDialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending?.title ?? ''}
        description={pending?.description ?? ''}
        confirmLabel={pending?.confirmLabel ?? 'Confirm'}
        destructive
        onConfirm={async () => {
          const action = pending;
          setPending(null);
          if (action) await action.run();
        }}
      />
    </div>
  );
}
