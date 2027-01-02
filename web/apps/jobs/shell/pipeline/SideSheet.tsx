import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { JobsSheet } from '@jobs/shell/components/JobsSheet';
import type { JobsHue } from '@jobs/design/jobsHue';
import type { GuardedCloseProps } from '@jobs/hooks/useGuardedClose';

export { PanelCancel as SideSheetCancel } from './PanelCancel';

/**
 * Right-hand Jobs sheet backed by the unified ERP-style `JobsSheet` shell.
 * Keeps `discardMode="confirm"` so existing `useGuardedClose` / `useUnsavedGuard`
 * callers and `AppConfirmDialogHost` work unchanged while gaining portal hue/density
 * propagation, the 2px top accent rule, `LoadingLine`, and persisted expand width.
 */
export function SideSheet({
  title,
  subtitle,
  icon,
  hue,
  leading,
  actions,
  tabs,
  scrollResetKey,
  onClose,
  children,
  footer,
  shortcutHint,
  size = 'md',
  expandable = true,
  defaultExpanded = false,
  sideRail,
  sideRailOpen,
  defaultSideRailOpen = false,
  onSideRailOpenChange,
  sideRailToggleLabel = 'Templates',
  sideRailCount,
  onSubmitShortcut,
  loading = false,
  dirty,
  discardBody,
  busy = false,
}: GuardedCloseProps & {
  title: string;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  hue?: JobsHue;
  leading?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  scrollResetKey?: unknown;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  shortcutHint?: ReactNode;
  size?: 'md' | 'lg' | 'xl';
  expandable?: boolean;
  defaultExpanded?: boolean;
  sideRail?: ReactNode;
  sideRailOpen?: boolean;
  defaultSideRailOpen?: boolean;
  onSideRailOpenChange?: (open: boolean) => void;
  sideRailToggleLabel?: string;
  sideRailCount?: number;
  onSubmitShortcut?: (() => void) | undefined;
  loading?: boolean;
}) {
  return (
    <JobsSheet
      open
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={icon}
      hue={hue}
      leading={leading}
      headerActions={actions}
      tabs={tabs}
      scrollResetKey={scrollResetKey}
      footer={footer}
      shortcutHint={shortcutHint}
      size={size}
      expandable={expandable}
      defaultExpanded={defaultExpanded}
      sideRail={sideRail}
      sideRailOpen={sideRailOpen}
      defaultSideRailOpen={defaultSideRailOpen}
      onSideRailOpenChange={onSideRailOpenChange}
      sideRailToggleLabel={sideRailToggleLabel}
      sideRailCount={sideRailCount}
      onSubmitShortcut={onSubmitShortcut}
      loading={loading}
      dirty={dirty}
      discardBody={discardBody}
      discardMode="confirm"
      busy={busy}
      padded={false}
      bodyClassName="jobs-dialog__body bg-studio"
    >
      {children}
    </JobsSheet>
  );
}
