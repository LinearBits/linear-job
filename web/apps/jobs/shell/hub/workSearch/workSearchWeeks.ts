import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { csvCell } from '@linearbits/shared/csv';
import type { StateWorkSearchSpec } from './stateRegistry';
import { fetchAllApplicationsForExport } from './workSearchData';
import {
  deriveRow,
  isoDateParts,
  partitionEligible,
  toIsoDate,
  weekEndingOf,
  type IsoDate,
  type WorkSearchRow,
} from './workSearchEntries';
import { manualActivityToRow, type ManualActivityOwner } from './manualActivities';
import type { ManualActivitiesState } from './workSearchStore';

export const WEEKS_SHOWN = 6;

/**
 * Whether the state sets a weekly number to check against. States whose rule
 * is "no fixed statewide number" or a recommendation store 1 as a placeholder;
 * passing or failing a week against that would be made up.
 */
export function hasFixedMinimum(spec: StateWorkSearchSpec): boolean {
  return !/no fixed|varies|recommend/i.test(spec.minActivitiesLabel ?? '');
}

/** Weeks that have ended; the current benefit week is still in progress. */
export function judgedWeeks<T extends { current: boolean }>(weeks: readonly T[]): T[] {
  return weeks.filter((week) => !week.current);
}

export interface RecentWeek {
  weekEnding: IsoDate;
  count: number;
  current: boolean;
  entries: WorkSearchRow[];
}

export type RecentWeeks =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | {
      status: 'ready';
      weeks: RecentWeek[];
      missingDate: number;
    };

/**
 * Activities per benefit week for the last WEEKS_SHOWN weeks, from the same
 * rules the export uses. Nothing is read until the session is known (`owner`
 * null): reading earlier counted a guest's empty history and flashed "0 logged".
 */
export function useRecentWeeks(
  signedIn: boolean,
  owner: ManualActivityOwner | null,
  spec: StateWorkSearchSpec,
  manual: ManualActivitiesState & { retry: () => void },
): RecentWeeks & { retry: () => void } {
  const { queryClient } = useAppRuntime();
  const ready = owner !== null;
  const appsQuery = useQuery(
    {
      queryKey: ['jobs', 'work-search', 'recent-weeks', signedIn, owner],
      enabled: ready,
      queryFn: async () => {
        const res = await fetchAllApplicationsForExport({ signedIn });
        if (!res.ok) throw new Error(res.error);
        return res.applications;
      },
      staleTime: 0,
      gcTime: 0,
      retry: false,
    },
    queryClient,
  );
  const apps = ready ? (appsQuery.data ?? null) : null;
  const error =
    ready && appsQuery.isError && !appsQuery.isFetching
      ? appsQuery.error instanceof Error
        ? appsQuery.error.message
        : String(appsQuery.error)
      : '';
  const refetchApps = appsQuery.refetch;
  const retryManual = manual.retry;
  const retry = useCallback(() => {
    void refetchApps();
    retryManual();
  }, [refetchApps, retryManual]);
  const weeks = useMemo((): RecentWeeks => {
    if (error) return { status: 'error', error };
    if (manual.status === 'error') return { status: 'error', error: manual.error };
    if (!apps || owner === null || manual.status === 'loading') return { status: 'loading' };
    const { eligible, excluded } = partitionEligible(apps);
    const byWeek = new Map<IsoDate, WorkSearchRow[]>();
    for (const { application, contactDate } of eligible) {
      const row = deriveRow(application, contactDate, spec.weekEndingDay);
      byWeek.set(row.weekEnding, [...(byWeek.get(row.weekEnding) ?? []), row]);
    }

    for (const act of manual.activities) {
      const row = manualActivityToRow(act, spec.weekEndingDay);
      byWeek.set(row.weekEnding, [...(byWeek.get(row.weekEnding) ?? []), row]);
    }

    const [y, m, d] = isoDateParts(weekEndingOf(new Date().toISOString(), spec.weekEndingDay));
    const recentWeeks = Array.from({ length: WEEKS_SHOWN }, (_, index) => {
      const weekEnding = toIsoDate(y, m - 1, d - 7 * (WEEKS_SHOWN - 1 - index));
      const entries = [...(byWeek.get(weekEnding) ?? [])].sort(
        (a, b) =>
          a.contactDate.localeCompare(b.contactDate) ||
          a.applicationId.localeCompare(b.applicationId),
      );
      return {
        weekEnding,
        count: entries.length,
        current: index === WEEKS_SHOWN - 1,
        entries,
      };
    });
    return {
      status: 'ready',
      weeks: recentWeeks,
      missingDate: excluded.filter((item) => item.reason === 'missing_date').length,
    };
  }, [apps, error, owner, spec.weekEndingDay, manual.status, manual.error, manual.activities]);
  return { ...weeks, retry };
}

export function buildWeeksCsvSummary(weeks: readonly RecentWeek[]): string {
  const lines = [
    'Week Ending,Date,Employer/Organization,Role/Activity,Method,Result',
    ...weeks.flatMap((week) =>
      week.entries.map((entry) =>
        [
          csvCell(week.weekEnding),
          csvCell(entry.contactDate),
          csvCell(entry.employerName),
          csvCell(entry.typeOfWork),
          csvCell(entry.methodOfContact),
          csvCell(entry.resultLong || entry.resultShort),
        ].join(','),
      ),
    ),
  ];
  return lines.join('\n');
}
