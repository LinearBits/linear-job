import { LayoutGridIcon } from 'lucide-react';
import { ROLE_VISUALS } from '@jobs/design/roleVisuals';
import {
  DropdownHeader,
  DropdownList,
  DropdownOption,
  FilterDropdown,
} from '@jobs/shell/hub/job-search/FilterDropdown';
import { ROLE_CATEGORIES, roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';

const OPTIONS: readonly { id: RoleCategory | null; label: string }[] = [
  { id: null, label: 'All tech roles' },
  ...ROLE_CATEGORIES.map((id) => ({ id, label: roleLabel(id) })),
];

/**
 * Role filter for salary insights: one pill that opens the role list. Each
 * pick is a server-side `role` filter on the postings' `roleCategory`, so
 * every figure on the page follows it.
 */
export function SalaryRoleFilter({
  value,
  onChange,
}: {
  value: RoleCategory | null;
  onChange: (role: RoleCategory | null) => void;
}) {
  const visual = value ? ROLE_VISUALS[value] : null;
  return (
    <FilterDropdown
      label="Role"
      value={value ? roleLabel(value) : 'All tech roles'}
      active={value !== null}
      icon={visual?.icon ?? LayoutGridIcon}
      width={260}
      onClear={() => onChange(null)}
    >
      {(close) => (
        <>
          <DropdownHeader title="Salaries for" />
          <DropdownList ariaLabel="Filter salaries by role">
            {OPTIONS.map((option) => (
              <DropdownOption
                key={option.id ?? 'all'}
                selected={option.id === value}
                label={option.label}
                icon={option.id ? ROLE_VISUALS[option.id].icon : LayoutGridIcon}
                onSelect={() => {
                  if (option.id !== value) onChange(option.id);
                  close();
                }}
              />
            ))}
          </DropdownList>
        </>
      )}
    </FilterDropdown>
  );
}
