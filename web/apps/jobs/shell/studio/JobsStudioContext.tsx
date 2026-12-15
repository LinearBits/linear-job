import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import {
  useJobsStudioStore,
  type JobsStudioPrefs,
  type StudioPinInput,
  type StudioRightTab,
} from './studioStore';

export interface StudioInspectorEntry {
  id: string;
  title: string;
  subtitle?: string | undefined;
  badge?: string | undefined;
  revision: string | number;
  render: () => ReactNode;
  onClear?: (() => void) | undefined;
}

export interface JobsStudioContextValue {
  prefs: JobsStudioPrefs;
  update: (updater: (prev: JobsStudioPrefs) => JobsStudioPrefs) => void;
  pinItem: (item: StudioPinInput) => void;
  unpinItem: (id: string) => void;
  movePin: (id: string, direction: -1 | 1) => void;
  togglePulseWidget: (widgetId: string) => void;
  toggleRightOpen: () => void;
  setRightTab: (tab: StudioRightTab) => void;
  setRightWidth: (width: number) => void;
  setScratchpad: (text: string) => void;
  /** The phone nav drawer: every Jobs page when the header has no room. */
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  mobileRightOpen: boolean;
  setMobileRightOpen: (open: boolean) => void;
  inspector: StudioInspectorEntry | null;
  setInspectorEntry: (entry: StudioInspectorEntry | null) => void;
  clearInspector: () => void;
  paletteOpenRequested: number;
  requestOpenPalette: () => void;
  /** Bumps each time something asks for the keyboard shortcuts sheet. */
  shortcutsOpenRequested: number;
  requestOpenShortcuts: () => void;
}

const JobsStudioContext = createContext<JobsStudioContextValue | null>(null);

export function JobsStudioProvider({ children }: { children: ReactNode }) {
  const store = useJobsStudioStore();
  const updateStore = store.update;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);
  const [inspector, setInspector] = useState<StudioInspectorEntry | null>(null);
  const [paletteOpenRequested, setPaletteOpenRequested] = useState(0);
  const [shortcutsOpenRequested, setShortcutsOpenRequested] = useState(0);

  const toggleRightOpen = useCallback(() => {
    updateStore((prev) => ({ ...prev, rightOpen: !prev.rightOpen }));
  }, [updateStore]);

  const setRightTab = useCallback(
    (tab: StudioRightTab) => {
      updateStore((prev) => ({ ...prev, rightOpen: true, rightTab: tab }));
    },
    [updateStore],
  );

  const setRightWidth = useCallback(
    (width: number) => {
      updateStore((prev) => ({ ...prev, rightWidth: width }));
    },
    [updateStore],
  );

  const setScratchpad = useCallback(
    (text: string) => {
      updateStore((prev) => ({ ...prev, scratchpad: text }));
    },
    [updateStore],
  );

  const setInspectorEntry = useCallback(
    (entry: StudioInspectorEntry | null) => {
      setInspector(entry);
      if (entry) {
        updateStore((prev) =>
          prev.rightTab === 'inspector' ? prev : { ...prev, rightTab: 'inspector' },
        );
      }
    },
    [updateStore],
  );

  // The page's onClear runs once, outside the state updater (StrictMode calls updaters twice).
  const clearInspector = useCallback(() => {
    inspector?.onClear?.();
    setInspector(null);
  }, [inspector]);

  const requestOpenPalette = useCallback(() => {
    setPaletteOpenRequested((n) => n + 1);
  }, []);

  const requestOpenShortcuts = useCallback(() => {
    setShortcutsOpenRequested((n) => n + 1);
  }, []);

  const value = useMemo<JobsStudioContextValue>(
    () => ({
      prefs: store.prefs,
      update: store.update,
      pinItem: store.pinItem,
      unpinItem: store.unpinItem,
      movePin: store.movePin,
      togglePulseWidget: store.togglePulseWidget,
      toggleRightOpen,
      setRightTab,
      setRightWidth,
      setScratchpad,
      mobileNavOpen,
      setMobileNavOpen,
      mobileRightOpen,
      setMobileRightOpen,
      inspector,
      setInspectorEntry,
      clearInspector,
      paletteOpenRequested,
      requestOpenPalette,
      shortcutsOpenRequested,
      requestOpenShortcuts,
    }),
    [
      store.prefs,
      store.update,
      store.pinItem,
      store.unpinItem,
      store.movePin,
      store.togglePulseWidget,
      toggleRightOpen,
      setRightTab,
      setRightWidth,
      setScratchpad,
      mobileNavOpen,
      mobileRightOpen,
      inspector,
      setInspectorEntry,
      clearInspector,
      paletteOpenRequested,
      requestOpenPalette,
      shortcutsOpenRequested,
      requestOpenShortcuts,
    ],
  );

  return <JobsStudioContext.Provider value={value}>{children}</JobsStudioContext.Provider>;
}

/**
 * The right dock sits inline beside the page only on wide screens (Tailwind
 * `2xl`, matching `JobsRightRail`); below that it opens as a drawer, so pages
 * must keep their own inline detail there.
 */
const STUDIO_DOCK_INLINE_QUERY = '(min-width: 1536px)';

export function useStudioDockInline(): boolean {
  return useMediaQuery(STUDIO_DOCK_INLINE_QUERY);
}

export function useJobsStudioOptional(): JobsStudioContextValue | null {
  return useContext(JobsStudioContext);
}

export function useJobsStudio(): JobsStudioContextValue {
  const ctx = useContext(JobsStudioContext);
  if (!ctx) {
    throw new Error('useJobsStudio must be used inside JobsStudioProvider');
  }
  return ctx;
}

/**
 * Registers an active inspector panel with the Studio Right Sidebar when inside
 * `JobsStudioProvider`. Safe to call inside standalone unit tests without a provider.
 */
export function useRegisterStudioInspector(entry: StudioInspectorEntry | null): void {
  const studio = useJobsStudioOptional();
  const renderRef = useRef<(() => ReactNode) | null>(null);
  const onClearRef = useRef<(() => void) | undefined>(undefined);
  renderRef.current = entry?.render ?? null;
  onClearRef.current = entry?.onClear;

  const id = entry?.id ?? null;
  const title = entry?.title ?? '';
  const subtitle = entry?.subtitle;
  const badge = entry?.badge;
  const revision = entry?.revision ?? '';
  const setInspectorEntry = studio?.setInspectorEntry;

  useEffect(() => {
    if (!setInspectorEntry) return;
    if (!id) {
      setInspectorEntry(null);
      return;
    }
    setInspectorEntry({
      id,
      title,
      subtitle,
      badge,
      revision,
      render: () => renderRef.current?.() ?? null,
      onClear: () => onClearRef.current?.(),
    });
  }, [setInspectorEntry, id, title, subtitle, badge, revision]);

  useEffect(() => {
    if (!setInspectorEntry) return;
    return () => setInspectorEntry(null);
  }, [setInspectorEntry]);
}
