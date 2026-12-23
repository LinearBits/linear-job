import {
  AlarmClockOffIcon,
  BellRingIcon,
  HourglassIcon,
  SunriseIcon,
  UserRoundCheckIcon,
} from 'lucide-react';
import type { Application, FollowUp } from '@jobs/shell/jobs/data/jobsApi';
import { DropdownOption, FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import { MenuItem, MenuLabel } from '@jobs/shell/hub/shared/JobsCondense';
import { applicationCompany, applicationTitle } from './applicationText';
import { FOLLOW_UP_AFTER_DAYS, followUpDue } from './trackerSignals';
import { formatWake } from './trackerSnooze';

export type TrackerSignal = 'follow-up' | 'stale';

const SIGNAL_NAMES: Record<TrackerSignal, string> = {
  'follow-up': 'Needs follow-up',
  stale: 'Stale',
};

export interface SnoozedEntry {
  id: string;
  until: string;
  /** The loaded row, when this page holds it. */
  app: Application | null;
}

/**
 * Everything on the tracker that asks for attention, behind one pill: the
 * follow-up and stale filters, contact follow-ups that are due, and the roles
 * snoozed until later (each one wakes from here).
 */
export function TrackerSignalsMenu({
  signal,
  followUpCount,
  staleCount,
  onToggleSignal,
  contactFollowUps,
  loadedIds,
  onOpenApplication,
  snoozed,
  onWake,
  onWakeAll,
}: {
  signal: TrackerSignal | null;
  followUpCount: number;
  staleCount: number;
  onToggleSignal: (signal: TrackerSignal) => void;
  contactFollowUps: readonly FollowUp[];
  loadedIds: ReadonlySet<string>;
  onOpenApplication: (id: string) => void;
  snoozed: readonly SnoozedEntry[];
  onWake: (id: string) => void;
  onWakeAll: () => void;
}) {
  const filters = followUpCount > 0 || staleCount > 0 || signal !== null;
  if (!filters && contactFollowUps.length === 0 && snoozed.length === 0) return null;
  const attention = followUpCount + contactFollowUps.length;
  const value = signal ? SIGNAL_NAMES[signal] : attention > 0 ? `Signals · ${attention}` : null;
  const ariaLabel = signal
    ? `Signals: showing ${SIGNAL_NAMES[signal].toLowerCase()}`
    : [
        'Signals',
        attention > 0 ? `${attention} need attention` : null,
        snoozed.length > 0 ? `${snoozed.length} snoozed` : null,
      ]
        .filter(Boolean)
        .join(', ');

  return (
    <FilterDropdown
      label="Signals"
      icon={BellRingIcon}
      active={value !== null}
      value={value}
      ariaLabel={ariaLabel}
      {...(signal ? { onClear: () => onToggleSignal(signal) } : {})}
      align="end"
      width={340}
      className="jobs-cmd-phone-icon"
    >
      {(close) => (
        <div className="flex flex-col gap-px p-1.5">
          {filters ? (
            <>
              <MenuLabel>Show only</MenuLabel>
              <DropdownOption
                selected={signal === 'follow-up'}
                label="Needs follow-up"
                hint={`Applied or interviewing, no change for ${FOLLOW_UP_AFTER_DAYS}+ days`}
                icon={BellRingIcon}
                count={followUpCount}
                countLabel="roles"
                onSelect={() => {
                  onToggleSignal('follow-up');
                  close();
                }}
              />
              <DropdownOption
                selected={signal === 'stale'}
                label="Stale"
                hint="Applied or interviewing, no change for two weeks or more"
                icon={HourglassIcon}
                count={staleCount}
                countLabel="roles"
                onSelect={() => {
                  onToggleSignal('stale');
                  close();
                }}
              />
            </>
          ) : null}
          {contactFollowUps.length > 0 ? (
            <>
              <MenuLabel>Contacts to follow up with</MenuLabel>
              <ul aria-label="Follow-ups due" className="flex min-w-0 flex-col gap-px">
                {contactFollowUps.map((item) => {
                  const label = item.contactName || item.companyName || 'your contact';
                  const unavailable = !item.applicationId
                    ? 'Not linked to a role'
                    : !loadedIds.has(item.applicationId)
                      ? 'Load more roles to open it'
                      : null;
                  return (
                    <li key={item.id} className="min-w-0">
                      <MenuItem
                        icon={UserRoundCheckIcon}
                        disabled={unavailable !== null}
                        opensDialog
                        close={close}
                        label={`Follow up with ${label}${
                          item.contactName && item.companyName ? ` · ${item.companyName}` : ''
                        }`}
                        hint={[followUpDue(item.followUpAt), item.summary, unavailable]
                          .filter(Boolean)
                          .join(' · ')}
                        onClick={() => item.applicationId && onOpenApplication(item.applicationId)}
                      />
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          {snoozed.length > 0 ? (
            <>
              <MenuLabel>Snoozed ({snoozed.length})</MenuLabel>
              <ul aria-label="Snoozed applications" className="flex min-w-0 flex-col gap-px">
                {snoozed.map((entry) => {
                  const title = entry.app ? applicationTitle(entry.app) : 'An application';
                  const company = entry.app ? applicationCompany(entry.app) : '';
                  return (
                    <li
                      key={entry.id}
                      className="flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-[length:var(--fs-xs)]"
                    >
                      <AlarmClockOffIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium text-ink">
                          {title}
                          {company ? (
                            <span className="font-normal text-ink3"> · {company}</span>
                          ) : null}
                        </span>
                        <span className="truncate text-[length:var(--fs-xs)] text-ink3">
                          Back {formatWake(entry.until)}
                        </span>
                      </span>
                      <button
                        tabIndex={0}
                        type="button"
                        data-option
                        aria-label={`Wake ${title} now`}
                        onClick={() => onWake(entry.id)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                      >
                        <SunriseIcon className="size-3" aria-hidden />
                        Wake now
                      </button>
                    </li>
                  );
                })}
              </ul>
              {snoozed.length > 1 ? (
                <MenuItem
                  icon={SunriseIcon}
                  label="Wake all"
                  hint="Bring every snoozed role back now"
                  close={close}
                  onClick={onWakeAll}
                />
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </FilterDropdown>
  );
}
