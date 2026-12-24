import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, LayersIcon, Loader2Icon, PlusIcon, Settings2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { cn } from '@/lib/utils/cn';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { useJobsStudioOptional } from '@jobs/shell/studio/JobsStudioContext';
import { requestActiveRole, setActiveRole, useActiveRole } from './activeRole';
import { listRoles } from './rolesApi';
import { openRolesDialog } from './rolesDialogStore';

/** The roles, loaded when the menu opens, never on page load. */
function RoleMenu({
  activeId,
  close,
  onManage,
  onHeld,
}: {
  activeId: string | null;
  close: () => void;
  onManage: (adding: boolean) => void;
  /** An editor with unsaved edits is asking before the switch. */
  onHeld: () => void;
}) {
  const { queryClient } = useAppRuntime();
  const rolesQuery = useQuery(
    {
      queryKey: ['jobs', 'roles'],
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ signal }) => listRoles(signal),
    },
    queryClient,
  );
  const roles = rolesQuery.data?.roles ?? null;
  const limit = rolesQuery.data?.limit ?? 5;
  const error = rolesQuery.isError
    ? rolesQuery.error instanceof Error
      ? rolesQuery.error.message
      : 'Could not load roles'
    : null;

  useEffect(() => {
    // A role removed elsewhere stops being the active one.
    if (roles && activeId && !roles.some((r) => r.id === activeId)) setActiveRole(null);
  }, [activeId, roles]);

  return (
    <div className="flex flex-col gap-px p-1.5">
      {roles === null && !error ? (
        <p className="flex items-center gap-2 px-2 py-2 text-[length:var(--fs-xs)] text-ink3">
          <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          Loading roles…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="px-2 py-2 text-[length:var(--fs-xs)] text-bad">
          {error}
        </p>
      ) : null}
      {roles ? (
        <ul role="listbox" aria-label="Role searches" className="flex flex-col gap-px">
          {roles.map((role) => {
            const selected = role.isDefault
              ? !activeId || activeId === role.id
              : activeId === role.id;
            return (
              <li key={role.id} role="option" aria-selected={selected}>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => {
                    const next = role.isDefault ? null : { id: role.id, name: role.name };
                    const switched = requestActiveRole(next);
                    close();
                    if (!switched) onHeld();
                  }}
                  className={cn(
                    'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[length:var(--fs-xs)] transition-colors hover:bg-[var(--jobs-muted-fill)]',
                    selected ? 'font-semibold text-ink' : 'text-ink2',
                  )}
                >
                  <span className="grid size-4 shrink-0 place-items-center">
                    {selected ? <CheckIcon className="size-3.5" aria-hidden /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{role.name}</span>
                  <span
                    className="shrink-0 text-[length:var(--fs-2xs)] tabular-nums text-ink3"
                    title={role.paused ? undefined : `${role.applicationCount} tracked`}
                  >
                    {role.paused ? (
                      'Paused'
                    ) : (
                      <>
                        {role.applicationCount}
                        <span className="sr-only"> tracked</span>
                      </>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="my-1 h-px bg-border-muted" aria-hidden />
      <button
        tabIndex={0}
        type="button"
        disabled={roles !== null && roles.length >= limit}
        title={
          roles !== null && roles.length >= limit
            ? `You can run up to ${limit} role searches`
            : undefined
        }
        onClick={() => {
          close();
          onManage(true);
        }}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[length:var(--fs-xs)] text-ink2 hover:bg-[var(--jobs-muted-fill)] disabled:opacity-50"
      >
        <PlusIcon className="size-3.5" aria-hidden />
        Search for another role
      </button>
      <button
        tabIndex={0}
        type="button"
        onClick={() => {
          close();
          onManage(false);
        }}
        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[length:var(--fs-xs)] text-ink2 hover:bg-[var(--jobs-muted-fill)]"
      >
        <Settings2Icon className="size-3.5" aria-hidden />
        Manage roles
      </button>
    </div>
  );
}

/**
 * Switch between role searches (the AI Apply header; the nav drawer on a
 * phone). Preferences and the review deck follow the role picked here.
 */
export function RoleSwitcher({
  className,
  quiet = false,
}: {
  className?: string;
  quiet?: boolean;
}) {
  const active = useActiveRole();
  const studio = useJobsStudioOptional();
  const name = active?.name ?? 'Main search';
  // From the nav drawer (a modal dialog), close it first: it would cover
  // the roles dialog the layout opens.
  const openDialog = (adding: boolean) => {
    studio?.setMobileNavOpen(false);
    openRolesDialog(adding);
  };
  return (
    <FilterDropdown
      label="Role"
      value={name}
      active={!quiet}
      variant={quiet ? 'quiet' : 'pill'}
      icon={LayersIcon}
      width={260}
      ariaLabel={`Role search: ${name}`}
      {...(className ? { className } : {})}
    >
      {(close) => (
        <RoleMenu
          activeId={active?.id ?? null}
          close={close}
          onManage={openDialog}
          // The nav drawer covers the page asking about unsaved edits.
          onHeld={() => studio?.setMobileNavOpen(false)}
        />
      )}
    </FilterDropdown>
  );
}
