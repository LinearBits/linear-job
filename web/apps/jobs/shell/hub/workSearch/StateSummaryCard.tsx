import {
  CalendarRangeIcon,
  ClockIcon,
  ExternalLinkIcon,
  FileCheck2Icon,
  FileTextIcon,
  InfoIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import type { StateWorkSearchSpec } from './stateRegistry';
import { getStateResearch } from './stateResearchData';

interface StateSummaryCardProps {
  spec: StateWorkSearchSpec;
  onInspectRules: () => void;
  /** Stacks into a side rail from xl up (the page's right column). */
  rail?: boolean;
}

/** "no fixed statewide number; …" → "No fixed statewide number; …" when it opens a line. */
export function sentenceStart(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function weeklyTarget(spec: StateWorkSearchSpec): string {
  if (spec.minActivitiesLabel) return sentenceStart(spec.minActivitiesLabel);
  const n = spec.minActivitiesPerWeek;
  return `${n} ${n === 1 ? 'activity' : 'activities'} a week`;
}

function Fact({ icon, title, detail }: { icon: ReactNode; title: string; detail: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      {icon}
      <div className="min-w-0">
        <span className="line-clamp-2 font-medium text-ink" title={title}>
          {title}
        </span>
        <span className="relative block truncate text-[length:var(--fs-2xs)] text-ink3">
          {detail}
        </span>
      </div>
    </div>
  );
}

/** Your state at a glance: who runs it, the weekly number, the week's end, and the form. */
export function StateSummaryCard({ spec, onInspectRules, rail = false }: StateSummaryCardProps) {
  const research = getStateResearch(spec.code);
  const hasOfficial = spec.officialForm !== null;
  const portalHost = research.portalUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  return (
    <section
      aria-labelledby="work-search-state-title"
      className={cn('jobs-card min-w-0 p-3', rail && 'xl:sticky xl:top-3')}
    >
      <div
        className={cn(
          'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
          rail && 'xl:flex-col xl:items-stretch xl:gap-2',
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--jh-line,var(--border))] bg-[var(--jh-soft,var(--panel-2))] text-sm font-bold tabular-nums text-[var(--jh-ink,var(--text))]"
          >
            {spec.code}
          </span>
          <div className="min-w-0">
            <h3
              id="work-search-state-title"
              className="text-[length:var(--fs-base)] font-semibold tracking-tight text-ink"
            >
              {spec.name} work search record
            </h3>
            <p className="relative break-words text-[length:var(--fs-xs)] text-ink3">
              {research.agencyName} ·{' '}
              <a
                href={research.portalUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="font-medium text-ink2 underline-offset-2 hover:text-ink hover:underline"
              >
                {portalHost}
                <span className="sr-only"> (opens the state’s site in a new tab)</span>
              </a>
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="quiet"
          className={cn('self-start sm:self-auto', rail && 'xl:self-start')}
          onClick={onInspectRules}
        >
          <InfoIcon className="size-3.5" aria-hidden />
          {spec.name} rules
        </Button>
      </div>

      <div
        className={cn(
          'mt-2.5 grid grid-cols-1 gap-x-4 gap-y-2 border-t border-[var(--jobs-hairline)] pt-2.5 text-[length:var(--fs-xs)] sm:grid-cols-3',
          rail && 'xl:grid-cols-1 xl:gap-y-3',
        )}
      >
        <Fact
          icon={<ClockIcon className="size-4 shrink-0 text-ink3" aria-hidden />}
          title={weeklyTarget(spec)}
          detail="Each benefit week"
        />
        <Fact
          icon={<CalendarRangeIcon className="size-4 shrink-0 text-ink3" aria-hidden />}
          title={`Weeks end ${spec.weekEndingDay === 0 ? 'Sunday' : 'Saturday'}`}
          detail="Activities count in the week they happen"
        />
        <Fact
          icon={
            hasOfficial ? (
              <FileCheck2Icon className="size-4 shrink-0 text-good" aria-hidden />
            ) : (
              <FileTextIcon className="size-4 shrink-0 text-ink3" aria-hidden />
            )
          }
          title={hasOfficial ? 'We fill in the state’s form' : 'Your log is the record'}
          detail={
            <>
              Keep records {research.auditRetention}
              {spec.officialFormUrl && !hasOfficial ? (
                <>
                  {' · '}
                  <a
                    href={spec.officialFormUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
                  >
                    State form
                    <ExternalLinkIcon className="size-3" aria-hidden />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </>
              ) : null}
            </>
          }
        />
      </div>
    </section>
  );
}
