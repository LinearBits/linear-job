import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Profile } from '@linearbits/shared/api/types';
import type { AdminGrantLevel, AdminModuleId } from '@linearbits/shared/permissions';

/**
 * Typed host adapter seam between the sealed Admin console (`@admin/*`) and
 * the sibling Jobs operator console (`@jobs-platform/*` in `../linear-job`).
 *
 * The thin `JobsWorkbench.tsx` wrapper inside `@admin` provides the real
 * console primitives and hooks through `JobsAdminHostProvider`, keeping zero
 * `@admin/*` imports in `../linear-job` while preserving identical console UI.
 */

export type JobsAdminToastVariant = 'good' | 'bad' | 'info';

type JobsAdminInfo = {
  title?: ReactNode;
  summary: ReactNode;
  points?: readonly ReactNode[];
  note?: ReactNode;
  related?: readonly { label: ReactNode; summary: ReactNode; active?: boolean }[];
};

export type JobsAdminTabOption<T extends string> = {
  id: T;
  label: string;
  icon?: LucideIcon;
  badge?: ReactNode;
  disabled?: boolean;
  info?: Omit<JobsAdminInfo, 'related'> | undefined;
};

export type JobsAdminTabsProps<T extends string> = {
  id: string;
  label: string;
  tabs: readonly JobsAdminTabOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
};

export type JobsAdminTableSort = { id: string; direction: 'asc' | 'desc' };

type JobsAdminDetailField = {
  label: ReactNode;
  value: ReactNode;
  wide?: boolean;
};

export type JobsAdminColumn<Row> = {
  id: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  sortValue?: (row: Row) => string | number | null | undefined;
  align?: 'left' | 'right';
  hideBelow?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
  headerClassName?: string;
  detail?: false;
  detailLabel?: string;
};

export type JobsAdminTableDetail<Row> = {
  title?: (row: Row) => ReactNode;
  subtitle?: (row: Row) => ReactNode;
  badges?: (row: Row) => ReactNode;
  icon?: LucideIcon;
  render?: (row: Row) => ReactNode;
  fields?: (row: Row) => readonly JobsAdminDetailField[];
  actions?: (row: Row) => ReactNode;
};

export type JobsAdminTableProps<Row> = {
  label: string;
  rows: readonly Row[];
  columns: readonly JobsAdminColumn<Row>[];
  rowKey: (row: Row) => string;
  onRowClick?: (row: Row) => void;
  activeKey?: string | null;
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (next: Set<string>) => void;
  };
  sort?: JobsAdminTableSort | null;
  onSortChange?: (next: JobsAdminTableSort | null) => void;
  defaultSort?: JobsAdminTableSort;
  empty?: ReactNode;
  loading?: boolean;
  minWidth?: string;
  focusable?: boolean;
  detail?: JobsAdminTableDetail<Row> | false;
  className?: string;
};

type JobsAdminStatTone = 'accent' | 'good' | 'warn' | 'bad' | 'neutral' | 'info';

type JobsAdminStatDelta = {
  value: number;
  label?: string;
  format?: (value: number) => string;
  goodWhen?: 'up' | 'down';
};

export type JobsAdminStatCardProps = {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: LucideIcon;
  tone?: JobsAdminStatTone;
  trend?: readonly number[];
  bars?: readonly number[];
  ring?: { value: number; max: number; label?: string };
  delta?: JobsAdminStatDelta;
  alarm?: boolean;
  to?: string;
  info?: JobsAdminInfo;
  loading?: boolean;
  className?: string;
  wrapperClassName?: string;
  children?: ReactNode;
};

export type JobsAdminModuleHeaderProps = {
  icon: LucideIcon;
  title: string;
  subtitle?: string | undefined;
  accent?: string;
  meta?: ReactNode;
  tabs?: ReactNode;
  actions?: ReactNode;
  info?: JobsAdminInfo | false;
  className?: string;
};

export type JobsAdminInfoButtonProps = {
  info: JobsAdminInfo;
  label: string;
  icon?: LucideIcon;
  align?: 'start' | 'end';
  className?: string;
};

export type JobsAdminDialogProps = {
  open: boolean;
  onClose: () => void;
  icon?: LucideIcon;
  title: string;
  description?: string | undefined;
  accent?: string;
  children?: ReactNode;
  footer?: ReactNode;
  width?: string;
  confirmDismiss?: () => boolean;
};

export type JobsAdminConfirmDialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
};

export type JobsAdminFieldProps = {
  label: string;
  children: ReactNode;
  className?: string;
  hint?: string;
  error?: string;
  required?: boolean;
};

export type JobsAdminPagerProps = {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  disabled?: boolean;
  previous?: ReactNode;
  next?: ReactNode;
  previousName?: string;
  nextName?: string;
  className?: string;
  children?: ReactNode;
};

export type JobsAdminLoadingLineProps = {
  children: ReactNode;
  as?: 'div' | 'p';
};

export type JobsAdminErrorRetryProps = {
  message: ReactNode;
  onRetry: () => void;
  layout?: 'stack' | 'banner';
};

export type JobsAdminCreditSheetProps = {
  open: boolean;
  onClose: () => void;
  userId: string;
  userLabel: string;
  canAdjust?: boolean;
};

export type JobsAdminSaveScopeRef = (element: HTMLElement | null) => void;

export interface JobsAdminHost {
  useToast: () => { toast: (message: string, variant?: JobsAdminToastVariant) => void };
  useGuardedAction: () => (run: () => void) => void;
  useAuth: () => { profile: Profile | null; isAdmin: boolean };
  useAdminModulePermission: (moduleId: AdminModuleId, level?: AdminGrantLevel) => boolean;
  useAdminSaveShortcut: (onSave: () => void, enabled: boolean) => JobsAdminSaveScopeRef;
  useUnsavedChangesWarning: (dirty: boolean, panelKind?: string) => void;
  ModuleHeader: ComponentType<JobsAdminModuleHeaderProps>;
  AdminTabs: <T extends string>(props: JobsAdminTabsProps<T>) => ReactNode;
  AdminTable: <Row>(props: JobsAdminTableProps<Row>) => ReactNode;
  StatCard: ComponentType<JobsAdminStatCardProps>;
  InfoButton: ComponentType<JobsAdminInfoButtonProps>;
  Dialog: ComponentType<JobsAdminDialogProps>;
  ConfirmDialog: ComponentType<JobsAdminConfirmDialogProps>;
  Field: ComponentType<JobsAdminFieldProps>;
  Pager: ComponentType<JobsAdminPagerProps>;
  LoadingLine: ComponentType<JobsAdminLoadingLineProps>;
  ErrorRetry: ComponentType<JobsAdminErrorRetryProps>;
  UnsavedPill: ComponentType<{ className?: string }>;
  CreditSheet: ComponentType<JobsAdminCreditSheetProps>;
}

const JobsAdminHostContext = createContext<JobsAdminHost | null>(null);

export function JobsAdminHostProvider({
  host,
  children,
}: {
  host: JobsAdminHost;
  children: ReactNode;
}) {
  return <JobsAdminHostContext.Provider value={host}>{children}</JobsAdminHostContext.Provider>;
}

export function useJobsAdminHost(): JobsAdminHost {
  const host = useContext(JobsAdminHostContext);
  if (!host) {
    throw new Error('JobsPlatformConsole must be rendered inside JobsAdminHostProvider');
  }
  return host;
}
