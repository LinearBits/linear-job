import { useId } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  CalendarCheck2Icon,
  CalendarClockIcon,
  MessagesSquareIcon,
  SparklesIcon,
} from 'lucide-react';
import {
  JobsCommandRow,
  JobsSegmented,
  type JobsSegment,
} from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import { SchedulerPage } from '@jobs/shell/pipeline/scheduler/SchedulerPage';
import { InterviewRequestsPage } from './InterviewRequestsPage';
import { MockInterviewsGate } from './mock/MockInterviewsGate';
import { MockInterviewsList } from './mock/MockInterviewsList';
import { MockInterviewSession } from './mock/MockInterviewSession';

type InterviewView = 'interviews' | 'mock' | 'scheduler';

const VIEWS: readonly JobsSegment<InterviewView>[] = [
  { id: 'interviews', label: 'Requests & prep', icon: CalendarCheck2Icon, hue: 'violet' },
  { id: 'mock', label: 'Mock interviews', icon: MessagesSquareIcon, hue: 'fuchsia' },
  { id: 'scheduler', label: 'Scheduler', icon: CalendarClockIcon, hue: 'sky' },
];

const VIEW_PATHS: Readonly<Record<InterviewView, string>> = {
  interviews: JOBS_PATHS.interviews,
  mock: JOBS_PATHS.mockInterviews,
  scheduler: JOBS_PATHS.scheduler,
};

const SUBTITLES: Readonly<Record<InterviewView, string>> = {
  interviews: 'Upcoming interviews, requests from your mail, and prep',
  mock: 'Practice questions for a role, with feedback on every answer',
  scheduler: 'Availability and shareable booking links',
};

function viewFor(pathname: string): InterviewView {
  if (pathname.startsWith(JOBS_PATHS.scheduler)) return 'scheduler';
  if (pathname.startsWith(JOBS_PATHS.mockInterviews)) return 'mock';
  return 'interviews';
}

/**
 * Interviews: one page with three views — the requests, stage list, and prep
 * beside them; mock interviews to practise for a role; and the Scheduler's
 * availability and booking links. Each view keeps its own route, so deep links
 * to any of them still land on it.
 */
export function InterviewsHubPage() {
  const { pathname } = useLocation();
  const { mockId } = useParams();
  const navigate = useNavigate();
  const baseId = useId();
  const activeId = viewFor(pathname);

  return (
    // minmax(0,1fr): the view tabs' min-content width used to widen the whole
    // column past a phone screen, clipping every card on the right.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <JobsCommandRow
        title="Interviews"
        hue="amber"
        subtitle={SUBTITLES[activeId]}
        views={
          <JobsSegmented
            label="Interview workspace views"
            value={activeId}
            options={VIEWS}
            idPrefix={baseId}
            onChange={(id) => {
              // Re-picking the open view would stack a duplicate history entry.
              if (id !== activeId || mockId) void navigate(VIEW_PATHS[id]);
            }}
          />
        }
        actions={
          <button
            tabIndex={0}
            type="button"
            onClick={() => openJobsTool('interview-dossier')}
            className="jobs-btn-soft"
          >
            <SparklesIcon className="size-3.5" aria-hidden />
            Dossier &amp; Mocks
          </button>
        }
      />
      <div
        id={`${baseId}-panel-${activeId}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeId}`}
        className="min-w-0"
      >
        {activeId === 'scheduler' ? (
          <SchedulerPage />
        ) : activeId === 'mock' ? (
          <MockInterviewsGate>
            {mockId ? <MockInterviewSession id={mockId} /> : <MockInterviewsList />}
          </MockInterviewsGate>
        ) : (
          <InterviewRequestsPage />
        )}
      </div>
    </div>
  );
}
