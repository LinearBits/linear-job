import { BriefcaseBusinessIcon, Clock3Icon, Trash2Icon } from 'lucide-react';
import { useJobsUiPrefs } from '@jobs/hooks/useJobsUiPrefs';
import { relativeTime } from '@jobs/lib/utils/relativeTime';
import { MenuItem, MenuLabel } from '../shared/JobsCondense';
import { FilterDropdown } from './FilterDropdown';

/**
 * Find jobs' "Recent" dropdown: the last postings the seeker opened (newest
 * first), each reopening its dialog, plus Clear. Its label folds to the clock
 * icon below `xl`; the name stays for screen readers.
 */
export function RecentJobsMenu({ onOpen }: { onOpen: (jobId: string) => void }) {
  const { prefs, update } = useJobsUiPrefs();
  const recent = prefs.recentJobs;
  return (
    <span className="inline-flex shrink-0">
      <FilterDropdown
        label="Recent"
        panelAriaLabel="Recent"
        icon={Clock3Icon}
        align="end"
        width={300}
        ariaLabel={
          recent.length > 0 ? `Recently viewed roles (${recent.length})` : 'Recently viewed roles'
        }
        className="[&_.jobs-filter-pill]:h-9 [&_.jobs-filter-pill>span]:sr-only xl:[&_.jobs-filter-pill>span]:not-sr-only"
      >
        {(close) => (
          <div className="flex flex-col gap-px p-1.5">
            <MenuLabel>Recently viewed</MenuLabel>
            {recent.length === 0 ? (
              <p className="px-2 pb-1.5 pt-0.5 text-[length:var(--fs-xs)] leading-5 text-ink3">
                Roles you open show up here so you can get back to them.
              </p>
            ) : (
              <>
                {recent.map((job) => (
                  <MenuItem
                    key={job.id}
                    icon={BriefcaseBusinessIcon}
                    label={job.title}
                    hint={[job.company, job.location, relativeTime(job.viewedAt)]
                      .filter(Boolean)
                      .join(' · ')}
                    close={close}
                    opensDialog
                    onClick={() => onOpen(job.id)}
                  />
                ))}
                <div className="mt-1 border-t border-edge/70 pt-1">
                  <MenuItem
                    icon={Trash2Icon}
                    label="Clear"
                    hint="Forget recently viewed roles"
                    close={close}
                    onClick={() => update({ recentJobs: [], viewedJobIds: [] })}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </FilterDropdown>
    </span>
  );
}
