import { lazy, Suspense } from 'react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { useFeaturePlanPrompt } from '@/surfaces/learning/learn/premium/featurePlanAccess';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useSchedulingAccess } from '../useSchedulingAvailable';
import './scheduler.css';

// Learn's scheduler, embedded: event types, availability, bookings, insights.
const CalendlyPage = lazy(() =>
  import('@/surfaces/career/calendly/CalendlyPage').then((m) => ({ default: m.CalendlyPage })),
);

const LOCK_FRAME = 'jobs-card grid min-h-[calc(100dvh-9.5rem)] place-items-center';

function PlanLocked() {
  const signedIn = useSignedIn();
  const { prompt, planName } = useFeaturePlanPrompt('scheduling', 'jobs-scheduler');
  return (
    <div className={LOCK_FRAME}>
      <JobsEmptyState
        art="lock"
        title="Scheduling isn’t open on your plan"
        hint={`Interview booking links and availability come with ${planName}.`}
        actions={
          <Button size="sm" variant="primary" onClick={prompt}>
            {signedIn ? `Upgrade to ${planName}` : 'Sign in'}
          </Button>
        }
      />
    </div>
  );
}

/** Job tracker › Scheduler: interview booking links and availability, inside Jobs. */
export function SchedulerPage() {
  const { reason } = useSchedulingAccess();
  if (reason === 'flag-off') {
    return (
      <div className={LOCK_FRAME}>
        <JobsEmptyState
          art="lock"
          title="Scheduling is turned off right now"
          hint="Interview booking links and availability will be back here when it’s on again."
        />
      </div>
    );
  }
  if (reason === 'plan') return <PlanLocked />;
  return (
    <div className="jobs-scheduler jobs-card min-h-[calc(100dvh-9.5rem)] overflow-hidden">
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <CalendlyPage embedded />
      </Suspense>
    </div>
  );
}
