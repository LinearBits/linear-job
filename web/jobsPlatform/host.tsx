import { useMemo, useRef } from 'react';
import type { AdminGrantLevel, AdminModuleId } from '@linearbits/shared/permissions';
import {
  useJobsAdminHost,
  type JobsAdminColumn,
  type JobsAdminConfirmDialogProps,
  type JobsAdminCreditSheetProps,
  type JobsAdminDialogProps,
  type JobsAdminErrorRetryProps,
  type JobsAdminFieldProps,
  type JobsAdminInfoButtonProps,
  type JobsAdminLoadingLineProps,
  type JobsAdminModuleHeaderProps,
  type JobsAdminPagerProps,
  type JobsAdminSaveScopeRef,
  type JobsAdminStatCardProps,
  type JobsAdminTableDetail,
  type JobsAdminTableProps,
  type JobsAdminTableSort,
  type JobsAdminTabOption,
  type JobsAdminTabsProps,
  type JobsAdminToastVariant,
} from '@/lib/jobsPlatform/adminHost';

export type {
  JobsAdminColumn as AdminColumn,
  JobsAdminTableDetail as AdminTableDetail,
  JobsAdminTableSort as AdminTableSort,
  JobsAdminTabOption as AdminTabOption,
  JobsAdminToastVariant as ToastVariant,
};

export const consoleChrome = {
  metaLabel: 'block font-sans text-[11px] font-semibold uppercase tracking-[0.08em] text-ink3',
  badge:
    'inline-flex min-h-6 items-center rounded-full border border-edge px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] leading-none text-ink3',
  statusChip:
    'inline-flex min-h-6 max-w-full items-stretch overflow-hidden rounded-lg border border-edge text-xs font-mono',
  statusChipLabel: 'flex shrink-0 items-center bg-panel2 px-2 py-1 text-ink3',
  statusChipValue: 'flex min-w-0 items-center break-all px-2 py-1 tabular-nums text-ink',
  empty:
    'flex flex-col items-center justify-center gap-1 rounded-md border border-dashed border-edge bg-[color:color-mix(in_srgb,var(--surface-2)_40%,transparent)] px-3 py-4 text-center text-xs text-ink3',
  listRow:
    'flex min-h-8 items-center gap-2 rounded-lg px-2 text-xs transition-colors hover:bg-panel2',
  ctrlTiny:
    'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold',
} as const;

export const inputCls =
  'w-full min-w-0 rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 text-xs text-ink outline-none transition placeholder:text-ink3 focus:border-[color:color-mix(in_srgb,var(--accent)_60%,transparent)] focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] disabled:cursor-not-allowed disabled:opacity-60';
export const btnCls =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-edge bg-panel px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-[color:color-mix(in_srgb,var(--accent)_50%,transparent)] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] disabled:cursor-not-allowed disabled:opacity-50';
export const primaryBtnCls =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] bg-accent px-2.5 py-1 text-xs font-semibold text-accent-contrast transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_45%,transparent)] focus-visible:ring-offset-1 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-50';
export const dangerCls =
  'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-[color:color-mix(in_srgb,var(--bad)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--bad)_10%,transparent)] px-2.5 py-1 text-xs font-semibold text-bad transition hover:bg-[color:color-mix(in_srgb,var(--bad)_20%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--bad)_40%,transparent)] disabled:cursor-not-allowed disabled:opacity-50';

export const READABLE_DATE_TIME: Intl.DateTimeFormatOptions = {
  dateStyle: 'medium',
  timeStyle: 'short',
};

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

export function formatDateTime(iso: string, options?: Intl.DateTimeFormatOptions): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid Date';
  const resolved = options ?? {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  };
  const key = JSON.stringify(resolved);
  let fmt = dateTimeFormats.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(undefined, resolved);
    dateTimeFormats.set(key, fmt);
  }
  return fmt.format(date);
}

export function useLatestRequest() {
  const seq = useRef(0);
  return useMemo(
    () => ({
      begin: () => {
        seq.current += 1;
        return seq.current;
      },
      isLatest: (id: number) => id === seq.current,
    }),
    [],
  );
}

export type MutationResult<T> =
  | { ok: true; data: T; status?: number }
  | { ok: false; error: string; status?: number };

export function applyMutationResult<T>(
  res: MutationResult<T>,
  toast: (message: string, variant?: JobsAdminToastVariant) => void,
  opts: { successMessage: string; onSuccess?: (data: T) => void },
): res is { ok: true; data: T; status?: number } {
  if (res.ok) {
    toast(opts.successMessage, 'good');
    opts.onSuccess?.(res.data);
    return true;
  }
  toast(res.error?.trim() || 'Request failed', 'bad');
  return false;
}

export function useToast() {
  return useJobsAdminHost().useToast();
}

export function useGuardedAction() {
  return useJobsAdminHost().useGuardedAction();
}

export function useAuth() {
  return useJobsAdminHost().useAuth();
}

export function useAdminModulePermission(
  moduleId: AdminModuleId,
  level?: AdminGrantLevel,
): boolean {
  return useJobsAdminHost().useAdminModulePermission(moduleId, level);
}

export function useAdminSaveShortcut(onSave: () => void, enabled: boolean): JobsAdminSaveScopeRef {
  return useJobsAdminHost().useAdminSaveShortcut(onSave, enabled);
}

export function useUnsavedChangesWarning(dirty: boolean, panelKind?: string): void {
  useJobsAdminHost().useUnsavedChangesWarning(dirty, panelKind);
}

export function ModuleHeader(props: JobsAdminModuleHeaderProps) {
  const { ModuleHeader: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function AdminTabs<T extends string>(props: JobsAdminTabsProps<T>) {
  const { AdminTabs: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function AdminTable<Row>(props: JobsAdminTableProps<Row>) {
  const { AdminTable: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function StatCard(props: JobsAdminStatCardProps) {
  const { StatCard: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function InfoButton(props: JobsAdminInfoButtonProps) {
  const { InfoButton: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function Dialog(props: JobsAdminDialogProps) {
  const { Dialog: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function ConfirmDialog(props: JobsAdminConfirmDialogProps) {
  const { ConfirmDialog: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function Field(props: JobsAdminFieldProps) {
  const { Field: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function Pager(props: JobsAdminPagerProps) {
  const { Pager: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function LoadingLine(props: JobsAdminLoadingLineProps) {
  const { LoadingLine: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function ErrorRetry(props: JobsAdminErrorRetryProps) {
  const { ErrorRetry: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function UnsavedPill(props: { className?: string }) {
  const { UnsavedPill: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}

export function CreditSheet(props: JobsAdminCreditSheetProps) {
  const { CreditSheet: Impl } = useJobsAdminHost();
  return <Impl {...props} />;
}
