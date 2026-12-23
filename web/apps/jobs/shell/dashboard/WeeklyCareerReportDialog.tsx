import { useEffect, useState } from 'react';
import { BarChart3Icon, CheckCircle2Icon, DownloadIcon, FileTextIcon } from 'lucide-react';
import { countLabel } from '@/lib/utils/plural';
import { Skeleton } from '@linearbits/design/components';
import { cn } from '@/lib/utils/cn';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  getWeeklyCareerReport,
  weeklyCareerReportExportPath,
  type WeeklyCareerReport,
} from '@jobs/shell/jobs/data/featuresApi';
import { PipelineDialog } from '../pipeline/PipelineDialog';

export function WeeklyCareerReportDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [days, setDays] = useState(7);
  const [report, setReport] = useState<WeeklyCareerReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const signedIn = useSignedIn();

  useEffect(() => {
    if (!open || !signedIn) return;
    let active = true;
    setLoading(true);
    void getWeeklyCareerReport(days)
      .catch(() => null)
      .then((res) => {
        if (!active) return;
        setReport(res);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt, days, open, signedIn]);

  if (!open) return null;

  const stats = report
    ? [
        {
          label: 'Applied',
          value: report.pipeline.appliedInWindow,
          note: countLabel(report.pipeline.movedInWindow, 'stage move'),
        },
        {
          label: 'Interviewing',
          value: report.pipeline.interviewing,
          note: `${report.interviews.upcomingCount} scheduled · ${countLabel(report.pipeline.offers, 'offer')}`,
        },
        {
          label: 'Replies',
          value: report.inbox.inboundReplies,
          note: countLabel(report.inbox.interviewSignals, 'interview signal'),
        },
        {
          label: 'Problems solved',
          value: report.learning.problemsSolvedWindow,
          note: countLabel(report.learning.activeStudyDays, 'study day'),
        },
      ]
    : [];

  return (
    <PipelineDialog
      title="Weekly report"
      description="Applications, interviews, replies and practice in one place."
      icon={BarChart3Icon}
      onClose={onClose}
      className="max-w-2xl"
    >
      <div className="jobs-dialog__body grid gap-4 text-[length:var(--fs-xs)]">
        <div className="flex items-center gap-1" role="group" aria-label="Report period">
          {[7, 14, 30].map((w) => (
            <button
              tabIndex={0}
              key={w}
              type="button"
              aria-pressed={days === w}
              onClick={() => setDays(w)}
              className={cn(
                'h-7 rounded-md px-2.5 font-medium transition-colors',
                days === w
                  ? 'bg-[var(--jobs-muted-fill)] text-ink'
                  : 'text-ink3 hover:bg-[var(--jobs-muted-fill)] hover:text-ink',
              )}
            >
              Last {w} days
            </button>
          ))}
        </div>

        {!signedIn ? (
          <p className="text-ink3">Sign in to see your weekly report.</p>
        ) : loading ? (
          <div className="grid gap-2" role="status" aria-label="Loading weekly report">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : !report ? (
          <JobsInlineError
            message="Could not load the weekly report."
            onRetry={() => setAttempt((count) => count + 1)}
          />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-y-3 rounded-lg border border-[var(--jobs-hairline)] py-3 sm:grid-cols-4 sm:divide-x sm:divide-[color:var(--jobs-hairline)]">
              {stats.map((stat) => (
                <div key={stat.label} className="min-w-0 px-3">
                  <dt className="text-ink3">{stat.label}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums leading-6 text-ink">
                    {stat.value}
                  </dd>
                  <dd className="truncate text-[length:var(--fs-2xs)] text-ink3">{stat.note}</dd>
                </div>
              ))}
            </dl>

            <div className="grid gap-4 md:grid-cols-2">
              <section>
                <h3 className="mb-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">
                  Pipeline
                </h3>
                <ul className="grid gap-1 text-ink2">
                  <li>
                    <strong className="text-ink">{report.pipeline.saved}</strong> saved, not yet
                    applied
                  </li>
                  <li>
                    <strong className="text-ink">{report.aiApply.submitted}</strong> sent by AI
                    Apply
                    {report.aiApply.needsUser > 0 ? ` · ${report.aiApply.needsUser} need you` : ''}
                  </li>
                  <li>
                    <strong className="text-ink">{report.interviews.resumesCount}</strong>{' '}
                    {report.interviews.resumesCount === 1 ? 'résumé' : 'résumés'}
                  </li>
                  <li>
                    <strong className="text-ink">{report.learning.openMistakes}</strong> open
                    mistake-journal {report.learning.openMistakes === 1 ? 'item' : 'items'}
                  </li>
                </ul>
              </section>

              {report.actionItems.length > 0 ? (
                <section>
                  <h3 className="mb-1.5 text-[length:var(--fs-xs)] font-semibold text-ink">Next</h3>
                  <ul className="grid gap-1.5 text-ink2">
                    {report.actionItems.map((item) => (
                      <li key={item} className="flex items-start gap-1.5">
                        <CheckCircle2Icon
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good"
                          aria-hidden
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          </>
        )}
      </div>
      {signedIn && report ? (
        <div className="jobs-dialog__foot">
          <a
            href={weeklyCareerReportExportPath(days, 'markdown')}
            download={`linearbits-career-report-${days}d.md`}
            className="jobs-btn-soft"
          >
            <FileTextIcon className="h-3.5 w-3.5" aria-hidden />
            Markdown
          </a>
          <a
            href={weeklyCareerReportExportPath(days, 'csv')}
            download={`linearbits-career-report-${days}d.csv`}
            className="jobs-btn-soft"
          >
            <DownloadIcon className="h-3.5 w-3.5" aria-hidden />
            Export CSV
          </a>
        </div>
      ) : null}
    </PipelineDialog>
  );
}
