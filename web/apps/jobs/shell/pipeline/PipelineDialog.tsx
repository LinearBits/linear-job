import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { JobsDialog } from '@jobs/shell/components/JobsDialog';
import type { JobsHue } from '@jobs/design/jobsHue';
import type { GuardedCloseProps } from '@jobs/hooks/useGuardedClose';

export { PanelCancel as PipelineDialogCancel } from './PanelCancel';

/**
 * Centered Jobs dialog backed by the unified ERP-style `JobsDialog` shell
 * (`SectionedDialog` + portal hue/density propagation + 2px top accent rule +
 * `LoadingLine` + sticky `DialogStepTabs` + collapsible `DialogTemplateRail`).
 * Keeps `padded={false}` and `discardMode="confirm"` so existing callers that
 * render `.jobs-dialog__body`/`.jobs-dialog__foot` and rely on `AppConfirmDialogHost`
 * upgrade seamlessly.
 */
export function PipelineDialog({
  title,
  description,
  icon,
  hue,
  headerActions,
  tabs,
  footer,
  shortcutHint,
  size,
  role,
  padded,
  bodyClassName,
  scrollResetKey,
  onClose,
  className,
  children,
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
  description?: ReactNode;
  icon?: LucideIcon;
  hue?: JobsHue;
  headerActions?: ReactNode;
  tabs?: ReactNode;
  footer?: ReactNode;
  shortcutHint?: ReactNode;
  size?: 'small' | 'medium' | 'large' | 'xlarge';
  role?: 'dialog' | 'alertdialog';
  padded?: boolean;
  bodyClassName?: string;
  scrollResetKey?: unknown;
  onClose: () => void;
  className?: string;
  children: ReactNode;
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
    <JobsDialog
      open
      onClose={onClose}
      title={title}
      subtitle={description}
      icon={icon}
      hue={hue}
      headerActions={headerActions}
      tabs={tabs}
      scrollResetKey={scrollResetKey}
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
      footer={footer}
      shortcutHint={shortcutHint}
      size={size}
      role={role}
      padded={padded ?? footer !== undefined}
      bodyClassName={bodyClassName}
      className={cn(className)}
    >
      {children}
    </JobsDialog>
  );
}
