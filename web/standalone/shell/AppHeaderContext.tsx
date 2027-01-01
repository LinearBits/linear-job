import {
  AppHeaderActions,
  AppHeaderContextPortal,
  AppHeaderProvider,
  COMPACT_HEADER_PRIMARY_IDS,
  SidebarPulsePortal,
  useAppHeader as useBaseAppHeader,
  useAppHeaderActionsAvailable,
  useAppHeaderContextMounted,
  useAppHeaderExtraNotificationHost as useBaseExtraNotificationHost,
  useAppHeaderState,
  useHeaderSmallScreen,
  useSidebarPulseHostSetter,
  type AppHeaderState,
  type AppHeaderVariant,
} from '@linearbits/shell-kit/chrome/AppHeaderContext';

export {
  AppHeaderActions,
  AppHeaderContextPortal,
  AppHeaderProvider,
  COMPACT_HEADER_PRIMARY_IDS,
  SidebarPulsePortal,
  useAppHeaderActionsAvailable,
  useAppHeaderContextMounted,
  useAppHeaderState,
  useHeaderSmallScreen,
  useSidebarPulseHostSetter,
  type AppHeaderState,
  type AppHeaderVariant,
};

export function useAppHeaderActionHostRefs() {
  const { setActionsHost } = useBaseAppHeader({ enabled: false });
  return { setActionsHost };
}

export function useAppHeaderExtraNotificationHost() {
  const base = useBaseExtraNotificationHost();
  return {
    ...base,
    closePanel: (base as { closePanel?: (() => void) | null }).closePanel ?? null,
  };
}

export function useAppHeader(options?: Partial<AppHeaderState> & { enabled?: boolean }) {
  return useBaseAppHeader(options);
}
