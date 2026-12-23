import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRingIcon, PlusIcon, XIcon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';

import { Chip } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { track } from '@/lib/analytics/track';
import { useToast } from '@linearbits/shared/ui/toast';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  createSavedSearch,
  buildJobSearchQuery,
  deleteSavedSearch,
  previewSavedSearch,
  updateSavedSearch,
  type JobSearchQuery,
  type SavedSearch,
  type SavedSearchCadence,
  type SavedSearchInput,
} from '@jobs/shell/jobs/data/jobsApi';
import {
  testSavedSearchWebhook,
  updateSavedSearchFeed,
  type SavedSearchFeedConfig,
  type WebhookTestResult,
} from '@jobs/shell/jobs/data/featuresApi';
import { jobsHref, searchPath } from '@jobs/jobsPaths';

/**
 * Fired by the Jobs board's zero-results empty state to open this panel's save
 * form pre-seeded with the current filter. Kept as a window event so the board
 * can trigger it without threading a handle through the opaque `savedSearches`
 * node it renders.
 */
export const JOBS_SAVE_SEARCH_EVENT = 'jobs-board:open-save-search';
import {
  claimLocalSavedSearches,
  loadLocalSavedSearches,
  persistLocalSavedSearches,
} from '@jobs/store/guestPersistence/savedSearchesLocal';
import {
  cadenceLabel,
  cloudSavedSearchResumeId,
  describeSavedFilter,
  feedConfigFromSearch,
  GUEST_SAVED_SEARCH_LIMIT,
  loadAndMigrateSavedSearches,
  localToSavedSearch,
  savedToLocal,
  type PreviewState,
  type SavedSearchWithFeed,
} from './savedSearchesHelpers';
import { SavedSearchCreateForm } from './SavedSearchCreateForm';
import { SavedSearchFeedEditor } from './SavedSearchFeedEditor';
import { SavedSearchManageRow } from './SavedSearchManageRow';
import './jobSearch.css';

export { describeSavedFilter };

function persistGuestSearches(searches: SavedSearch[]): void {
  persistLocalSavedSearches(searches.map(savedToLocal));
}

interface Props {
  /** The board's current wire filter — captured when the user saves this search. */
  currentFilter: JobSearchQuery;
  /** Active résumé to score alerts against, or null when none is selected. */
  activeResumeId: string | null;
  /** The board's current match floor, seeded into the save form. */
  currentMatchFloor?: number;
  signedIn: boolean;
  /** Apply a saved search's filter in-place (SPA nav) instead of a full reload. */
  onViewResults?: (filter: JobSearchQuery) => void;
}

export function SavedSearchesPanel({
  currentFilter,
  activeResumeId,
  currentMatchFloor = 0,
  signedIn,
  onViewResults,
}: Props) {
  // Only this account's device searches, and a guest's, move into it.
  const userId = useAuthOptional()?.userId ?? null;
  const { push: toast } = useToast();
  const [searches, setSearches] = useState<SavedSearchWithFeed[]>([]);
  const [loading, setLoading] = useState(signedIn);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savingSearches, setSavingSearches] = useState<ReadonlySet<string>>(() => new Set());
  const [managing, setManaging] = useState(false);
  const [feedSearchId, setFeedSearchId] = useState<string | null>(null);
  const [webhookDraft, setWebhookDraft] = useState('');
  const [feedConfig, setFeedConfig] = useState<Record<string, SavedSearchFeedConfig>>({});
  const [webhookTestBusy, setWebhookTestBusy] = useState(false);
  const [webhookTest, setWebhookTest] = useState<WebhookTestResult | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const previewRequestRef = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const focusFormRef = useRef(false);

  // The board's empty state asks us to open the save form pre-seeded with the
  // current filter; open it, then scroll it in and focus the name field.
  // The form starts from the board's floor as it is when it opens: the floor
  // at mount is usually 0, before the résumés that set it have loaded.
  useEffect(() => {
    const openForm = () => {
      focusFormRef.current = true;
      setError(null);
      setThreshold(currentMatchFloor);
      setFormOpen(true);
    };
    window.addEventListener(JOBS_SAVE_SEARCH_EVENT, openForm);
    return () => window.removeEventListener(JOBS_SAVE_SEARCH_EVENT, openForm);
  }, [currentMatchFloor]);

  useEffect(() => {
    if (!formOpen || !focusFormRef.current) return;
    focusFormRef.current = false;
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nameInputRef.current?.focus();
  }, [formOpen]);

  const [name, setName] = useState('');
  const [cadence, setCadence] = useState<SavedSearchCadence>('hourly');
  const [threshold, setThreshold] = useState<number>(currentMatchFloor);
  const [emailAlerts, setEmailAlerts] = useState(false);
  const [priorityAlerts, setPriorityAlerts] = useState(false);
  const [priorityAlertsAvailable, setPriorityAlertsAvailable] = useState(false);
  const showPriorityAlerts = signedIn && priorityAlertsAvailable;
  const canCreateWithPriority = cadence === 'instant' && !emailAlerts;

  const { queryClient } = useAppRuntime();
  const savedSearchesQuery = useQuery(
    {
      queryKey: ['jobs', 'saved-searches', userId],
      enabled: signedIn,
      queryFn: async ({ signal }) => {
        const device = loadLocalSavedSearches(userId);
        // Stamped before the first await, so another account's pass leaves them alone.
        if (userId) claimLocalSavedSearches(userId, new Set(device.map((s) => s.id)));
        const local = device.map(localToSavedSearch);
        try {
          return {
            local,
            outcome: await loadAndMigrateSavedSearches(local, () => signal.aborted),
            failed: false,
          };
        } catch {
          return { local, outcome: null, failed: true };
        }
      },
      ...LIVE_READ,
    },
    queryClient,
  );
  useEffect(() => {
    setPriorityAlerts(false);
    setPriorityAlertsAvailable(false);
    if (!signedIn) {
      setSearches(loadLocalSavedSearches(null).map(localToSavedSearch));
      setLoading(false);
      return;
    }
    if (savedSearchesQuery.isFetching || !savedSearchesQuery.data) {
      setLoading(true);
      return;
    }
    const { local, outcome, failed } = savedSearchesQuery.data;
    setLoading(false);
    if (failed) {
      setSearches(local);
      setError('Could not load saved searches');
      return;
    }
    if (!outcome) return;
    setSearches(outcome.searches);
    setPriorityAlertsAvailable(outcome.priorityAlertsAvailable);
    setError(
      outcome.remaining.length > 0
        ? 'Some device searches could not sync yet. They remain saved on this device.'
        : null,
    );
  }, [signedIn, userId, savedSearchesQuery.data, savedSearchesQuery.isFetching]);

  const cleanedFilter: JobSearchQuery = { ...currentFilter };
  delete (cleanedFilter as Record<string, unknown>).limit;
  delete (cleanedFilter as Record<string, unknown>).offset;
  delete (cleanedFilter as Record<string, unknown>).status;
  delete (cleanedFilter as Record<string, unknown>).resumeId;
  delete (cleanedFilter as Record<string, unknown>).matchFloor;

  async function handleCreate() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give this search a name');
      return;
    }
    setBusy(true);
    setError(null);
    if (!signedIn) {
      if (loadLocalSavedSearches().length >= GUEST_SAVED_SEARCH_LIMIT) {
        setError(
          `You can save up to ${GUEST_SAVED_SEARCH_LIMIT} searches on this device. Delete one first.`,
        );
        setBusy(false);
        return;
      }
      const now = new Date().toISOString();
      const local = localToSavedSearch({
        id:
          typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `search-${Date.now().toString(36)}`,
        name: trimmed,
        filter: cleanedFilter,
        ...(activeResumeId ? { resumeId: activeResumeId } : {}),
        matchFloor: threshold,
        cadence,
        channels: emailAlerts ? ['inbox', 'email'] : ['inbox'],
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
        active: true,
        createdAt: now,
      });
      setSearches((prev) => {
        const next = [local, ...prev];
        persistGuestSearches(next);
        return next;
      });
      track('jobs_saved_search_create', { signed_in: 'no' });
      toast('Search saved on this device', 'good');
      setBusy(false);
      setName('');
      setThreshold(currentMatchFloor);
      setEmailAlerts(false);
      setPriorityAlerts(false);
      setCadence('hourly');
      setFormOpen(false);
      return;
    }
    const enablePriority = showPriorityAlerts && canCreateWithPriority && priorityAlerts;
    const result = await createSavedSearch({
      name: trimmed,
      filter: cleanedFilter,
      resumeId: cloudSavedSearchResumeId(activeResumeId),
      matchFloor: threshold,
      cadence,
      channels: emailAlerts ? ['inbox', 'email'] : ['inbox'],
      ...(enablePriority ? { priorityAlerts: true } : {}),
      // Daily digests and quiet hours run on the searcher's clock, not the server's.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
    });
    setBusy(false);
    if (!result.ok) {
      if (enablePriority && result.status === 403) {
        setPriorityAlertsAvailable(false);
        setPriorityAlerts(false);
      }
      setError(result.error);
      return;
    }
    setSearches((prev) => [result.data, ...prev]);
    track('jobs_saved_search_create', { signed_in: 'yes' });
    toast(emailAlerts ? 'Search saved — we’ll email new matches' : 'Search saved', 'good');
    setName('');
    setThreshold(currentMatchFloor);
    setEmailAlerts(false);
    setPriorityAlerts(false);
    setCadence('hourly');
    setFormOpen(false);
  }

  async function saveSearchSettings(id: string, patch: Partial<SavedSearchInput>) {
    if (savingSearches.has(id)) return;
    setError(null);
    setSavingSearches((prev) => new Set([...prev, id]));
    try {
      const result = await updateSavedSearch(id, patch);
      if (result.ok) {
        setSearches((prev) =>
          prev.map((search) => (search.id === id ? { ...search, ...result.data } : search)),
        );
      } else {
        if (patch.priorityAlerts === true && result.status === 403) {
          setPriorityAlertsAvailable(false);
          setPriorityAlerts(false);
        }
        setError(result.error);
      }
    } finally {
      setSavingSearches((prev) => new Set([...prev].filter((searchId) => searchId !== id)));
    }
  }

  async function handleToggleActive(search: SavedSearch) {
    setError(null);
    if (!signedIn) {
      setSearches((prev) => {
        const next = prev.map((item) =>
          item.id === search.id ? { ...item, active: !item.active } : item,
        );
        persistGuestSearches(next);
        return next;
      });
      return;
    }
    await saveSearchSettings(search.id, { active: !search.active });
  }

  async function handleCadence(search: SavedSearch, next: SavedSearchCadence) {
    setError(null);
    if (!signedIn) {
      setSearches((prev) => {
        const updated = prev.map((item) =>
          item.id === search.id ? { ...item, cadence: next } : item,
        );
        persistGuestSearches(updated);
        return updated;
      });
      return;
    }
    await saveSearchSettings(search.id, { cadence: next });
  }

  function toggleFeedSettings(search: SavedSearchWithFeed) {
    if (feedSearchId === search.id) {
      setFeedSearchId(null);
      return;
    }
    const known = feedConfig[search.id] ?? feedConfigFromSearch(search);
    if (known && !feedConfig[search.id]) {
      setFeedConfig((prev) => ({ ...prev, [search.id]: known }));
    }
    setWebhookDraft(known?.webhookUrl ?? '');
    setFeedSearchId(search.id);
  }

  /**
   * Saving keeps the current feed link; only "Rotate link" asks for a new one.
   * The webhook is sent only when the draft differs from the stored value, so
   * an untouched field never clears it.
   */
  async function saveFeed(searchId: string, rotate: boolean) {
    const known = feedConfig[searchId]?.webhookUrl ?? '';
    const draft = webhookDraft.trim();
    const res = await updateSavedSearchFeed(searchId, {
      enableFeed: true,
      ...(rotate ? { rotateToken: true } : {}),
      ...(!rotate && draft !== known ? { webhookUrl: draft } : {}),
    });
    if (!res.ok || !res.data?.feed) {
      toast(res.ok ? 'Could not update feed' : res.error || 'Could not update feed');
      return;
    }
    const feed = res.data.feed;
    setFeedConfig((prev) => ({ ...prev, [searchId]: feed }));
    if (feed.webhookUrl?.trim()) {
      setSearches((prev) =>
        prev.map((search) =>
          search.id === searchId ? { ...search, priorityAlerts: false } : search,
        ),
      );
    }
    if (!rotate) setWebhookDraft(feed.webhookUrl ?? '');
    toast(rotate ? 'Feed link rotated. Old links stop working.' : 'Saved search feed updated');
  }

  async function runWebhookTest(searchId: string, dryRun: boolean) {
    setWebhookTestBusy(true);
    setWebhookTest(null);
    const url = webhookDraft.trim();
    const res = await testSavedSearchWebhook(searchId, {
      ...(url ? { webhookUrl: url } : {}),
      dryRun,
    });
    setWebhookTestBusy(false);
    if (!res.ok || !res.data) {
      toast(!res.ok ? res.error || 'Webhook test failed' : 'Webhook test failed');
      return;
    }
    setWebhookTest(res.data);
    if (dryRun) {
      toast(
        `Generated ${res.data.format.toUpperCase()} preview (${res.data.matchCount} ${res.data.matchCount === 1 ? 'match' : 'matches'})`,
      );
    } else if (res.data.delivered) {
      toast(`Test webhook delivered (${res.data.statusCode ?? 200})`);
    } else {
      toast(res.data.error || `Webhook returned HTTP ${res.data.statusCode ?? 500}`);
    }
  }

  async function loadPreview(search: SavedSearch) {
    const request = ++previewRequestRef.current;
    setPreviewId(search.id);
    setPreview({ status: 'loading' });
    const result = await previewSavedSearch(search.id);
    if (request !== previewRequestRef.current) return;
    setPreview(
      result.ok
        ? { status: 'ready', ...result.data }
        : { status: 'error', error: result.error || 'Could not load matches. Try again.' },
    );
  }

  function togglePreview(search: SavedSearch) {
    if (previewId === search.id) {
      previewRequestRef.current++;
      setPreviewId(null);
      setPreview(null);
    } else {
      void loadPreview(search);
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    if (!signedIn) {
      setSearches((prev) => {
        const next = prev.filter((search) => search.id !== id);
        persistGuestSearches(next);
        return next;
      });
      return;
    }
    const ok = await deleteSavedSearch(id);
    if (ok) setSearches((prev) => prev.filter((s) => s.id !== id));
    else setError('Could not delete this saved search. Try again.');
  }

  // Nothing saved (or nothing loaded yet): the board's toolbar carries "Save
  // search", so the strip never flashes in and out on an empty account.
  if (!error && searches.length === 0 && !formOpen) return null;

  const viewResults = (search: SavedSearch) => (event: MouseEvent<HTMLAnchorElement>) => {
    // Plain left-click applies the filter in-place (no full reload);
    // modifier/middle clicks keep the href's open-in-new-tab behavior.
    if (
      onViewResults &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      onViewResults(search.filter);
    }
  };

  return (
    <section ref={sectionRef} className="jobs-card px-3 py-2.5" aria-label="Saved searches">
      <header
        className={cn(
          // Phones: title and actions share the first row; the chips get their own.
          'flex min-w-0 items-center gap-2 max-sm:flex-wrap max-sm:gap-y-2',
          (formOpen || managing || error) && 'mb-2.5',
        )}
      >
        <span className="grid size-6 shrink-0 place-items-center text-ink3">
          <BellRingIcon className="size-3.5" aria-hidden />
        </span>
        <h2 className="shrink-0 text-[13px] font-semibold text-ink">Saved searches</h2>
        {loading ? (
          <span className="text-[length:var(--fs-xs)] text-ink3">Loading…</span>
        ) : !managing && searches.length > 0 ? (
          <ul className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] max-sm:order-last max-sm:basis-full">
            {searches.map((search) => (
              <li key={search.id} className="shrink-0">
                <a
                  href={jobsHref(searchPath(buildJobSearchQuery(search.filter)))}
                  onClick={viewResults(search)}
                  title={`${describeSavedFilter(search.filter).join(' · ')} — ${cadenceLabel(search.cadence)}`}
                  className={cn(
                    'inline-flex h-6 items-center gap-1.5 rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-edge2 hover:text-ink',
                    !search.active && 'border-dashed',
                  )}
                >
                  <span className="max-w-[12rem] truncate">{search.name}</span>
                  {!search.active ? <span className="text-ink3">Paused</span> : null}
                  {search.hitCount > 0 && (
                    <span className="tabular-nums text-ink3">{search.hitCount}</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)] text-ink3">
            {signedIn
              ? 'Get alerted when a new role matches.'
              : 'Saved on this device; they sync when you sign in.'}
          </p>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {searches.length > 0 && !formOpen ? (
            <button
              tabIndex={0}
              type="button"
              onClick={() => setManaging((open) => !open)}
              aria-expanded={managing}
              className="inline-flex h-7 items-center rounded-lg px-2 text-[length:var(--fs-xs)] font-semibold text-ink3 transition hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
            >
              {managing ? 'Done' : 'Manage'}
            </button>
          ) : null}
          <button
            tabIndex={0}
            type="button"
            onClick={() => {
              setPriorityAlerts(false);
              if (!formOpen) setThreshold(currentMatchFloor);
              setFormOpen((open) => !open);
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-edge bg-panel px-2 text-[length:var(--fs-xs)] font-semibold text-ink transition hover:border-edge2 hover:bg-panel2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            {formOpen ? <XIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
            {formOpen ? 'Cancel' : 'Save this search'}
          </button>
        </div>
      </header>

      {formOpen && (
        <div className="mb-2 border-t border-[var(--jobs-hairline)] pt-2.5">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {describeSavedFilter(cleanedFilter).map((chip, i) => (
              <Chip key={`${chip}-${i}`}>{chip}</Chip>
            ))}
          </div>
          <SavedSearchCreateForm
            name={name}
            onNameChange={setName}
            nameInputRef={nameInputRef}
            cadence={cadence}
            onCadenceChange={(next) => {
              setCadence(next);
              if (next !== 'instant') setPriorityAlerts(false);
            }}
            threshold={threshold}
            onThresholdChange={setThreshold}
            activeResumeId={activeResumeId}
            emailAlerts={emailAlerts}
            onEmailAlertsChange={(checked) => {
              setEmailAlerts(checked);
              if (checked) setPriorityAlerts(false);
            }}
            showPriorityAlerts={showPriorityAlerts}
            canCreateWithPriority={canCreateWithPriority}
            priorityAlerts={priorityAlerts}
            onPriorityAlertsChange={setPriorityAlerts}
            busy={busy}
            onSubmit={() => void handleCreate()}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="mb-2 text-[length:var(--fs-xs)] text-bad">
          {error}
        </p>
      )}

      {loading || !managing || searches.length === 0 ? null : (
        <ul className="flex flex-col gap-1.5">
          {searches.map((search) => (
            <SavedSearchManageRow
              key={search.id}
              search={search}
              signedIn={signedIn}
              showPriorityAlerts={showPriorityAlerts}
              knownFeedConfig={feedConfig[search.id]}
              saving={savingSearches.has(search.id)}
              previewOpen={previewId === search.id}
              preview={preview}
              onViewResults={viewResults(search)}
              onSavePriorityAlert={(enabled) =>
                void saveSearchSettings(search.id, { priorityAlerts: enabled })
              }
              onChangeCadence={(next) => void handleCadence(search, next)}
              onTogglePreview={() => togglePreview(search)}
              onRetryPreview={() => void loadPreview(search)}
              onToggleFeedSettings={() => toggleFeedSettings(search)}
              onToggleActive={() => void handleToggleActive(search)}
              onDelete={() => void handleDelete(search.id)}
            />
          ))}
        </ul>
      )}
      {signedIn && feedSearchId && (
        <SavedSearchFeedEditor
          searchName={searches.find((search) => search.id === feedSearchId)?.name}
          feed={feedConfig[feedSearchId]}
          webhookDraft={webhookDraft}
          onWebhookDraftChange={setWebhookDraft}
          webhookTestBusy={webhookTestBusy}
          webhookTest={webhookTest}
          onDismissWebhookTest={() => setWebhookTest(null)}
          onClose={() => setFeedSearchId(null)}
          onSaveFeed={(rotate) => void saveFeed(feedSearchId, rotate)}
          onRunWebhookTest={(dryRun) => void runWebhookTest(feedSearchId, dryRun)}
        />
      )}
    </section>
  );
}
