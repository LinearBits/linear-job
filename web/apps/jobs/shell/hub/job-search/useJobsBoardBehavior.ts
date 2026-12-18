import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { DEFAULT_NEARBY_RADIUS_MI, type NearbyPlace } from './nearbyLocation';
import { useNearbyLocation } from './useNearbyLocation';
import { anyJobsPopoverOpen } from './FilterDropdown';
import {
  EMPTY_JOBS_FILTER,
  type JobsFilterState,
  type JobSort,
  type JobWorkMode,
} from './jobsFilterConstants';

/** True when a modal dialog (detail drawer, compare, or the filters sheet) is
 *  open, so board-level `/` and Escape shortcuts don't leak into it. */
function anyModalDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') != null;
}

/** Measures the sticky command deck so keyboard reveal and preview pane offset cleanly. */
export function useStickyDeckHeight(deckRef: React.RefObject<HTMLDivElement | null>): number {
  const [deckHeight, setDeckHeight] = useState(0);
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      setDeckHeight(
        getComputedStyle(deck).position === 'sticky'
          ? Math.round(deck.getBoundingClientRect().height)
          : 0,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(deck);
    return () => observer.disconnect();
  }, [deckRef]);
  return deckHeight;
}

export function useJobsBoardFocusAndPreview({
  displayJobs,
  selectedJobId,
  desktop,
  onOpen,
  searchRef,
}: {
  displayJobs: JobSummary[];
  selectedJobId: string | null;
  desktop: boolean;
  onOpen: (id: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [previewPreference, setSplitPreview] = useState<boolean | null>(null);
  const splitPreview = previewPreference ?? desktop;
  const [focusedJobId, setFocusedJobId] = useState<string | null>(selectedJobId);
  // j/k scroll the newly focused role into view (clicks don't need it).
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);

  const focusByKey = useCallback((id: string) => {
    setFocusedJobId(id);
    setReveal((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }, []);

  const openCard = useCallback(
    (id: string) => {
      setFocusedJobId(id);
      onOpen(id);
    },
    [onOpen],
  );

  useEffect(() => {
    if (selectedJobId) setFocusedJobId(selectedJobId);
  }, [selectedJobId]);

  const toggleSplitPreview = useCallback(() => {
    if (!splitPreview && !focusedJobId && displayJobs[0]) setFocusedJobId(displayJobs[0].id);
    setSplitPreview(!splitPreview);
  }, [displayJobs, focusedJobId, splitPreview]);

  const focusedIndex = useMemo(
    () => (focusedJobId ? displayJobs.findIndex((item) => item.id === focusedJobId) : -1),
    [displayJobs, focusedJobId],
  );
  const previewJob =
    splitPreview && displayJobs.length > 0
      ? ((focusedIndex >= 0 ? displayJobs[focusedIndex] : displayJobs[0]) ?? null)
      : null;

  const handleClosePreview = useCallback(
    (jobId: string) => {
      setSplitPreview(false);
      const row = document.querySelector<HTMLElement>(`[data-job-open="${CSS.escape(jobId)}"]`);
      (row ?? searchRef.current)?.focus({ preventScroll: true });
    },
    [searchRef],
  );

  return {
    splitPreview,
    focusedJobId,
    focusedIndex,
    previewJob,
    reveal,
    focusByKey,
    openCard,
    toggleSplitPreview,
    handleClosePreview,
  };
}

export function useJobsBoardKeyboard({
  searchRef,
  compareOpen,
  selectedSize,
  clearSelection,
  closeCompare,
  displayJobs,
  focusedIndex,
  onOpen,
  canSave,
  applicationsByJob,
  onSave,
  onUnsave,
  toggleSelect,
  onHideJob,
  toggleSplitPreview,
  focusByKey,
  desktop,
}: {
  searchRef: React.RefObject<HTMLInputElement | null>;
  compareOpen: boolean;
  selectedSize: number;
  clearSelection: () => void;
  closeCompare: () => void;
  displayJobs: JobSummary[];
  focusedIndex: number;
  onOpen: (id: string) => void;
  canSave: boolean;
  applicationsByJob: Map<string, Application>;
  onSave: (jobId: string) => Promise<string | null>;
  onUnsave?: ((applicationId: string) => Promise<string | null>) | undefined;
  toggleSelect: (job: JobSummary) => void;
  onHideJob?: ((jobId: string) => void) | undefined;
  toggleSplitPreview: () => void;
  focusByKey: (id: string) => void;
  desktop: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (anyJobsPopoverOpen()) return;
      if (e.key === '/' && !typing && !anyModalDialogOpen()) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'Escape' && !anyModalDialogOpen()) {
        if (e.defaultPrevented || typing) return;
        if (compareOpen) closeCompare();
        else if (selectedSize > 0) clearSelection();
      } else if (!typing && !anyModalDialogOpen() && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (displayJobs.length === 0) return;
        const focused = displayJobs[focusedIndex];
        if (e.key === 'j' || e.key === 'ArrowDown') {
          e.preventDefault();
          const next = displayJobs[Math.min(displayJobs.length - 1, Math.max(0, focusedIndex + 1))];
          if (next) focusByKey(next.id);
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = displayJobs[Math.max(0, focusedIndex - 1)];
          if (next) focusByKey(next.id);
        } else if (focused && e.key === 'Enter' && target === document.body) {
          e.preventDefault();
          onOpen(focused.id);
        } else if (focused && e.key === 's' && canSave) {
          e.preventDefault();
          const app = applicationsByJob.get(focused.id);
          if (app && onUnsave && app.status === 'saved') void onUnsave(app.id);
          else if (!app) void onSave(focused.id);
        } else if (focused && e.key === 'c') {
          e.preventDefault();
          toggleSelect(focused);
        } else if (focused && e.key === 'h' && onHideJob) {
          e.preventDefault();
          onHideJob(focused.id);
        } else if (e.key === 'p' && desktop) {
          // The pane only exists on wide screens; elsewhere p would toggle nothing visible.
          e.preventDefault();
          toggleSplitPreview();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    searchRef,
    compareOpen,
    selectedSize,
    clearSelection,
    closeCompare,
    displayJobs,
    focusedIndex,
    onOpen,
    canSave,
    applicationsByJob,
    onSave,
    onUnsave,
    toggleSelect,
    onHideJob,
    toggleSplitPreview,
    focusByKey,
    desktop,
  ]);
}

export function useJobsBoardLocationAndDefaults({
  filter,
  savedSort,
  savedWorkMode,
  hasActiveResume,
  matchSelectionResolved,
  onFilter,
}: {
  filter: JobsFilterState;
  savedSort: JobSort;
  savedWorkMode: JobWorkMode;
  hasActiveResume: boolean;
  matchSelectionResolved?: boolean | undefined;
  onFilter: (next: JobsFilterState) => void;
}) {
  const nearby = useNearbyLocation();
  const nearMeActive = nearby.isNearMeActive(filter);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const restoredNearbyRef = useRef(false);
  const discoveryDefaultsAppliedRef = useRef(false);
  const discoverySortDefaultAppliedRef = useRef(false);
  const defaultsRef = useRef({ sort: savedSort, workMode: savedWorkMode });
  defaultsRef.current = { sort: savedSort, workMode: savedWorkMode };

  useEffect(() => {
    const current = filterRef.current;
    const saved = defaultsRef.current;
    const next = { ...current };
    const routeParams =
      typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    let changed = false;

    // A saved "Best match" default must wait for résumé selection: on the first
    // commit `hasActiveResume` is still false because the résumé fetch is in
    // flight, and latching then would silently downgrade it to "fresh".
    const sortDefaultReady = saved.sort !== 'match' || (matchSelectionResolved ?? hasActiveResume);
    if (!discoverySortDefaultAppliedRef.current && sortDefaultReady) {
      discoverySortDefaultAppliedRef.current = true;
      if (
        !routeParams?.has('sort') &&
        current.sort === EMPTY_JOBS_FILTER.sort &&
        saved.sort !== current.sort
      ) {
        const defaultSort = saved.sort === 'match' && !hasActiveResume ? 'fresh' : saved.sort;
        if (defaultSort !== current.sort) {
          next.sort = defaultSort;
          changed = true;
        }
      }
    }
    if (!discoveryDefaultsAppliedRef.current) {
      discoveryDefaultsAppliedRef.current = true;
      if (
        !routeParams?.has('workMode') &&
        !routeParams?.has('remote') &&
        !current.workMode &&
        !current.remoteOnly &&
        saved.workMode
      ) {
        next.workMode = saved.workMode;
        changed = true;
      }
    }
    if (changed) {
      // The Near me restore below runs in this same commit; it must build on
      // these defaults, not on the render's stale filter.
      filterRef.current = next;
      onFilter(next);
    }
  }, [hasActiveResume, matchSelectionResolved, onFilter]);

  // Return visits: re-apply the last Near me place without requesting GPS again.
  useEffect(() => {
    if (restoredNearbyRef.current) return;
    restoredNearbyRef.current = true;
    if (!nearby.place) return;
    const current = filterRef.current;
    if (current.location || (current.nearLat != null && current.nearLng != null)) return;
    const urlSort =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('sort');
    const next: JobsFilterState = {
      ...current,
      location: nearby.place.filterQuery,
      nearLat: nearby.place.latitude ?? null,
      nearLng: nearby.place.longitude ?? null,
      radiusMi: current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
      // An order the link asked for wins over "Nearest".
      sort: nearby.place.latitude != null && !urlSort ? 'distance' : current.sort,
    };
    filterRef.current = next;
    onFilter(next);
  }, [nearby.place, onFilter]);

  const handleNearMe = useCallback(async () => {
    const place = await nearby.requestNearby();
    if (!place) return;
    const hasCoords = place.latitude != null && place.longitude != null;
    onFilter({
      ...filterRef.current,
      // Prefer a city string when geocode worked; a GPS origin otherwise
      // replaces the text filter so a stale city never narrows the radius.
      location: place.filterQuery || (hasCoords ? '' : filterRef.current.location),
      nearLat: place.latitude ?? null,
      nearLng: place.longitude ?? null,
      radiusMi: filterRef.current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
      sort: hasCoords ? 'distance' : filterRef.current.sort,
    });
  }, [nearby, onFilter]);

  const handleClearNearMe = useCallback(() => {
    nearby.clear();
    const current = filterRef.current;
    onFilter({
      ...current,
      location: '',
      nearLat: null,
      nearLng: null,
      sort: current.sort === 'distance' ? 'fresh' : current.sort,
    });
  }, [nearby, onFilter]);

  const handleSelectLocation = useCallback(
    (place: NearbyPlace) => {
      // Autocomplete origin replaces a prior Near me fix.
      nearby.clear();
      const isCityOrigin =
        place.kind !== 'region' &&
        place.kind !== 'country' &&
        place.latitude != null &&
        place.longitude != null;
      const current = filterRef.current;
      onFilter({
        ...current,
        location: place.filterQuery,
        country:
          place.country && place.country.toLowerCase() !== current.country.toLowerCase()
            ? ''
            : current.country,
        nearLat: isCityOrigin ? (place.latitude ?? null) : null,
        nearLng: isCityOrigin ? (place.longitude ?? null) : null,
        radiusMi: current.radiusMi || DEFAULT_NEARBY_RADIUS_MI,
        sort: isCityOrigin ? 'distance' : current.sort === 'distance' ? 'fresh' : current.sort,
        // Picking "Remote" asks for remote roles, so they must not stay hidden.
        ...(place.kind === 'remote'
          ? { includeRemote: undefined, workMode: 'remote' as const }
          : {}),
      });
    },
    [nearby, onFilter],
  );

  return {
    nearby,
    nearMeActive,
    filterRef,
    handleNearMe,
    handleClearNearMe,
    handleSelectLocation,
  };
}
