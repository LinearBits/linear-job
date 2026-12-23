import {
  Children,
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import type { Profile } from '@linearbits/shared/api/types';
import {
  adminModuleGrantsOf,
  canAccessModule,
  resolveAdminRole,
  type AdminGrantLevel,
  type AdminModuleId,
} from '@linearbits/shared/permissions';
import {
  JobsAdminHostProvider,
  type JobsAdminConfirmDialogProps,
  type JobsAdminCreditSheetProps,
  type JobsAdminDialogProps,
  type JobsAdminErrorRetryProps,
  type JobsAdminFieldProps,
  type JobsAdminHost,
  type JobsAdminInfoButtonProps,
  type JobsAdminLoadingLineProps,
  type JobsAdminModuleHeaderProps,
  type JobsAdminPagerProps,
  type JobsAdminStatCardProps,
  type JobsAdminTableProps,
  type JobsAdminTabsProps,
  type JobsAdminToastVariant,
} from '@/lib/jobsPlatform/adminHost';

let unsavedCount = 0;

export function hasTestUnsavedChanges(): boolean {
  return unsavedCount > 0;
}

export function resetTestUnsavedChanges(): void {
  unsavedCount = 0;
}

function useTestUnsavedChangesWarning(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    unsavedCount += 1;
    return () => {
      unsavedCount = Math.max(0, unsavedCount - 1);
    };
  }, [dirty]);
}

function TestModuleHeader({ title, subtitle, tabs, actions, meta }: JobsAdminModuleHeaderProps) {
  return (
    <header>
      <h1>{title}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
      {meta}
      {tabs}
      {actions}
    </header>
  );
}

function TestAdminTabs<T extends string>({
  id,
  label,
  tabs,
  value,
  onValueChange,
}: JobsAdminTabsProps<T>) {
  return (
    <div role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          tabIndex={tab.disabled ? -1 : 0}
          key={tab.id}
          type="button"
          role="tab"
          id={`${id}-tab-${tab.id}`}
          aria-selected={tab.id === value}
          aria-controls={`${id}-panel-${tab.id}`}
          disabled={tab.disabled}
          onClick={() => onValueChange(tab.id)}
        >
          <span>{tab.label}</span>
          {tab.badge !== undefined ? <span>{tab.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

function TestAdminTable<Row>({
  label,
  rows,
  columns,
  rowKey,
  onRowClick,
  empty,
  loading,
}: JobsAdminTableProps<Row>) {
  if (loading && rows.length === 0) return <div role="status">Loading…</div>;
  if (rows.length === 0) return <>{empty ?? <p>No rows.</p>}</>;
  return (
    <table aria-label={label}>
      <thead>
        <tr>
          {columns.map((col) => (
            <th key={col.id}>{col.header}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined}>
            {columns.map((col) => (
              <td key={col.id}>{col.cell(row)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TestStatCard({ label, value, sub, to, children }: JobsAdminStatCardProps) {
  const inner = (
    <div>
      <span>{label}</span>
      <div>{value}</div>
      {sub ? <div>{sub}</div> : null}
      {children}
    </div>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

function TestInfoButton({ label }: JobsAdminInfoButtonProps) {
  return (
    <button tabIndex={0} type="button" aria-label={label}>
      i
    </button>
  );
}

function TestDialog({ open, onClose, title, description, children, footer }: JobsAdminDialogProps) {
  const titleId = useId();
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      {description ? <p>{description}</p> : null}
      <button tabIndex={0} type="button" aria-label={`Close ${title}`} onClick={onClose}>
        Close
      </button>
      <div>{children}</div>
      {footer ? <div>{footer}</div> : null}
    </div>
  );
}

function TestConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel = 'Confirm',
  onConfirm,
}: JobsAdminConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) {
      setBusy(false);
      setError('');
    }
  }, [open]);
  return (
    <TestDialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={title}
      description={description}
      footer={
        <>
          <button tabIndex={busy ? -1 : 0} type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            tabIndex={busy ? -1 : 0}
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError('');
              void Promise.resolve()
                .then(() => onConfirm())
                .then(() => {
                  setBusy(false);
                  onClose();
                })
                .catch((err: unknown) => {
                  setBusy(false);
                  setError(err instanceof Error ? err.message : 'Action failed');
                });
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {error ? <p role="alert">{error}</p> : null}
    </TestDialog>
  );
}

function TestField({ label, children, hint, error, required }: JobsAdminFieldProps) {
  const descId = useId();
  const described = Children.map(children, (child) => {
    if (
      !isValidElement<{
        'aria-describedby'?: string;
        'aria-invalid'?: boolean;
        'aria-required'?: boolean;
        required?: boolean;
      }>(child) ||
      typeof child.type !== 'string' ||
      !['input', 'select', 'textarea'].includes(child.type)
    ) {
      return child;
    }
    return cloneElement(child, {
      ...(hint || error ? { 'aria-describedby': descId } : {}),
      ...(error ? { 'aria-invalid': true } : {}),
      ...(required ? { 'aria-required': true, required: true } : {}),
    });
  });
  return (
    <div>
      <label>
        <span>{label}</span>
        <span>{described}</span>
      </label>
      {hint || error ? (
        <span id={descId} role={error ? 'alert' : undefined}>
          {error || hint}
        </span>
      ) : null}
    </div>
  );
}

function TestPager({
  page,
  pageSize,
  total,
  onPage,
  disabled = false,
  previous = 'Prev',
  next = 'Next',
  previousName,
  nextName,
  children,
}: JobsAdminPagerProps) {
  return (
    <div>
      <button
        tabIndex={0}
        type="button"
        disabled={disabled || page === 0}
        onClick={() => onPage(page - 1)}
        aria-label={previousName}
      >
        {previous}
      </button>
      {children}
      <button
        tabIndex={0}
        type="button"
        disabled={disabled || (page + 1) * pageSize >= total}
        onClick={() => onPage(page + 1)}
        aria-label={nextName}
      >
        {next}
      </button>
    </div>
  );
}

function TestLoadingLine({ children, as: Tag = 'div' }: JobsAdminLoadingLineProps) {
  return <Tag role="status">{children}</Tag>;
}

function TestErrorRetry({ message, onRetry }: JobsAdminErrorRetryProps) {
  return (
    <div role="alert">
      <p>{message}</p>
      <button tabIndex={0} type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function TestUnsavedPill() {
  return <span>Unsaved changes</span>;
}

function TestCreditSheet({ open, onClose, userLabel }: JobsAdminCreditSheetProps) {
  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Jobs credits — ${userLabel}`}>
      <h2>Jobs credit balance</h2>
      <p>{userLabel}</p>
      <button tabIndex={0} type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

export function TestJobsAdminHostProvider({
  children,
  profile,
  toast: customToast,
}: {
  children: ReactNode;
  profile?: Profile | null;
  toast?: (message: string, variant?: JobsAdminToastVariant) => void;
}) {
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const nextId = useRef(0);
  const customToastRef = useRef(customToast);
  customToastRef.current = customToast;
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const toast = useCallback((message: string, variant?: JobsAdminToastVariant) => {
    if (customToastRef.current) {
      customToastRef.current(message, variant);
    }
    const id = ++nextId.current;
    setToasts((prev) => [...prev, { id, message }]);
  }, []);

  const host = useMemo<JobsAdminHost>(() => {
    const defaultProfile = {
      id: 'owner-1',
      email: 'admin@linearbits.com',
      is_admin: true,
      admin_role: 'owner',
    } as unknown as Profile;
    const readProfile = () =>
      profileRef.current === undefined ? defaultProfile : profileRef.current;

    return {
      useToast: () => ({ toast }),
      useGuardedAction: () => (run: () => void) => run(),
      useAuth: () => {
        const p = readProfile();
        return { profile: p, isAdmin: resolveAdminRole(p) !== null };
      },
      useAdminModulePermission: (moduleId: AdminModuleId, level: AdminGrantLevel = 'view') => {
        const p = readProfile();
        return canAccessModule(resolveAdminRole(p), adminModuleGrantsOf(p), moduleId, level);
      },
      useAdminSaveShortcut: () => () => undefined,
      useUnsavedChangesWarning: useTestUnsavedChangesWarning,
      ModuleHeader: TestModuleHeader,
      AdminTabs: TestAdminTabs,
      AdminTable: TestAdminTable,
      StatCard: TestStatCard,
      InfoButton: TestInfoButton,
      Dialog: TestDialog,
      ConfirmDialog: TestConfirmDialog,
      Field: TestField,
      Pager: TestPager,
      LoadingLine: TestLoadingLine,
      ErrorRetry: TestErrorRetry,
      UnsavedPill: TestUnsavedPill,
      CreditSheet: TestCreditSheet,
    };
  }, [toast]);

  return (
    <JobsAdminHostProvider host={host}>
      {children}
      <div role="status" aria-live="polite">
        {toasts.map((item) => (
          <p key={item.id}>{item.message}</p>
        ))}
      </div>
    </JobsAdminHostProvider>
  );
}
