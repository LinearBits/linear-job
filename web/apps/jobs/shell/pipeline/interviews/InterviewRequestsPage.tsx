import { lazy, Suspense } from 'react';
import { CalendarCheckIcon, CalendarClockIcon, InboxIcon, Link2Icon } from 'lucide-react';
import { ProductAuthGate } from '@/shell/auth/ProductAuthGate';
import { useAuth } from '@/platform/session/authContext';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsPageFallback } from '@jobs/shell/layout/JobsPageFallback';
import { InterviewRequestsPanel } from './InterviewRequestsPanel';
import { InterviewSidebar } from './InterviewSidebar';
import { InterviewStageList } from './InterviewStageList';
import { InterviewCalendar } from './InterviewCalendar';
import { InterviewEventsProvider } from './interviewEventsStore';

const InterviewLoopsPanel = lazy(() =>
  import('./InterviewLoopsPanel').then((m) => ({ default: m.InterviewLoopsPanel })),
);

/**
 * Job tracker › Interviews: interviews that need a time, upcoming and past
 * ones (found in apply mail or scheduled by an employer) and the roles you
 * moved to Interviewing; beside them a month calendar, your interview date and
 * booking links. One shared interview list feeds the list, calendar and prep.
 */
export function InterviewRequestsPage() {
  const signedIn = useSignedIn();
  const { loading } = useAuth();

  if (loading) return <JobsPageFallback label="Loading interviews…" />;
  if (!signedIn) {
    return (
      <ProductAuthGate
        variant="pipeline"
        icon={<CalendarClockIcon className="h-6 w-6" strokeWidth={1.5} />}
        eyebrow="Interviews"
        title="Never miss an interview request"
        lede="Sign in and every interview invitation that reaches your apply address shows up here, next to the application it belongs to."
        features={[
          { icon: <InboxIcon className="h-4 w-4" />, label: 'Requests found in your mail' },
          {
            icon: <CalendarCheckIcon className="h-4 w-4" />,
            label: 'Employer-scheduled interviews',
          },
          { icon: <Link2Icon className="h-4 w-4" />, label: 'Booking links in the Scheduler' },
        ]}
      />
    );
  }

  return (
    <InterviewEventsProvider>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 gap-3">
          <section aria-label="Your interviews" className="grid min-w-0 gap-2">
            <InterviewRequestsPanel />
          </section>
          <Suspense
            fallback={
              <p
                role="status"
                className="rounded-lg border border-edge bg-panel px-4 py-3 text-[12px] text-ink3"
              >
                Loading interview loops…
              </p>
            }
          >
            <InterviewLoopsPanel />
          </Suspense>
          <InterviewStageList />
        </div>
        <InterviewSidebar leading={<InterviewCalendar />} />
      </div>
    </InterviewEventsProvider>
  );
}
