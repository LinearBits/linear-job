import type { BoardEligibility, MatchCoverage } from '@jobs/lib/types/jobTypes';
import { DropdownList, DropdownOption } from './FilterDropdown';
import type { JobsFilterState } from './jobsFilterConstants';
import { effectiveExcludeClearance, eligibleOnlyActive } from './boardEligibilityState';

export { eligibleOnlyActive } from './boardEligibilityState';

/**
 * The eligibility and pay-transparency toggles: "Only roles I'm eligible for"
 * (from the applicant vault's work authorization, citizenship, sponsorship
 * need and clearance), "Hide roles needing clearance" and "Pay posted".
 */
export function BoardEligibilityFilters({
  filter,
  eligibility,
  payPostedCount,
  set,
}: {
  filter: JobsFilterState;
  eligibility: BoardEligibility | null | undefined;
  payPostedCount?: number | undefined;
  set: (patch: Partial<JobsFilterState>) => void;
}) {
  const eligibleOn = eligibleOnlyActive(filter, eligibility);
  const hideClearance = effectiveExcludeClearance(filter, eligibility);
  return (
    <DropdownList ariaLabel="Eligibility and pay filters">
      <DropdownOption
        multi
        selected={eligibleOn}
        disabled={!eligibility?.available}
        label="Only roles I'm eligible for"
        hint={
          eligibility?.available
            ? 'Uses your work authorization, citizenship, sponsorship need and clearance'
            : 'Add work authorization and clearance to your profile to use this'
        }
        onSelect={() => set({ eligibleOnly: !eligibleOn })}
      />
      <DropdownOption
        multi
        selected={hideClearance}
        label="Hide roles needing clearance"
        onSelect={() => set({ excludeClearance: !hideClearance })}
      />
      <DropdownOption
        multi
        selected={filter.payTransparency === 'disclosed'}
        label="Pay posted"
        hint="Only roles that state pay"
        count={payPostedCount}
        countLabel="roles with pay"
        onSelect={() => set({ payTransparency: filter.payTransparency ? '' : 'disclosed' })}
      />
    </DropdownList>
  );
}

/** "Scored 1,200 of 4,800" while score-on-ingest is still reaching the catalog. */
export function matchCoverageLabel(coverage: MatchCoverage | null | undefined): string | null {
  if (!coverage || coverage.total <= 0 || coverage.scored >= coverage.total) return null;
  return `Scored ${coverage.scored.toLocaleString()} of ${coverage.total.toLocaleString()}`;
}

export function MatchCoverageNote({ coverage }: { coverage: MatchCoverage | null | undefined }) {
  const label = matchCoverageLabel(coverage);
  if (!label) return null;
  return (
    <span
      className="ml-1.5 hidden text-[length:var(--fs-2xs)] text-ink3 sm:inline"
      title="Roles your résumé has a fit score for so far; new roles are scored as they arrive"
    >
      · {label}
    </span>
  );
}
