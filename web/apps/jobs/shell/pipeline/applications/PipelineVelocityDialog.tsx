import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link } from 'react-router-dom';
import {
  ActivityIcon,
  ArrowRightIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  Clock3Icon,
  LayersIcon,
  LightbulbIcon,
  Share2Icon,
  TrendingUpIcon,
} from 'lucide-react';
import { Skeleton } from '@linearbits/design/components';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import {
  getPipelineVelocity,
  type PipelineVelocityReport,
} from '@jobs/shell/jobs/data/featuresApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { PipelineDialog } from '../PipelineDialog';

export function PipelineVelocityDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const runtime = useAppRuntime();
  const [days, setDays] = useState(60);

  const velocityQuery = useQuery(
    {
      queryKey: ['jobs', 'pipeline-velocity', days],
      queryFn: () => getPipelineVelocity(days),
      enabled: open,
      staleTime: 0,
    },
    runtime.queryClient,
  );
  const report: PipelineVelocityReport | null = velocityQuery.data ?? null;
  const loading = velocityQuery.isPending || velocityQuery.isFetching;

  if (!open) return null;

  return (
    <PipelineDialog
      title="Pipeline velocity"
      description="How long roles sit in each stage, and which channels get replies."
      icon={ActivityIcon}
      hue="amber"
      loading={loading}
      padded
      onClose={onClose}
      className="max-w-3xl"
      bodyClassName="grid gap-4 text-[length:var(--fs-xs)]"
    >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <JobsSegmented
            label="Time window"
            value={String(days)}
            options={['30', '60', '90', '180'].map((id) => ({ id, label: `${id}d` }))}
            onChange={(id) => setDays(Number(id))}
          />
          {report ? (
            <span className="tabular-nums text-ink3">
              {report.submittedCount} submitted · {report.overallReplyRate.toFixed(1)}% reply rate ·{' '}
              {report.interviewedCount} interviewed · {report.offerCount}{' '}
              {report.offerCount === 1 ? 'offer' : 'offers'}
            </span>
          ) : null}
        </div>

        {loading ? (
          <div className="grid gap-2" role="status" aria-label="Loading velocity analytics">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : !report ? (
          <JobsInlineError
            message="Could not load pipeline velocity."
            onRetry={() => void velocityQuery.refetch()}
          />
        ) : (
          <div className="grid gap-4">
            <section className="grid gap-2">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                <Clock3Icon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                Time in stage
              </h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(7.25rem,1fr))] gap-1.5">
                {report.stageDwell.map((stage) => (
                  <div
                    key={stage.status}
                    className="rounded-lg border border-edge bg-panel2/60 px-2.5 py-2"
                  >
                    <div className="truncate font-medium text-ink2">{stage.label}</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                      {stage.activeCount}
                    </div>
                    <div className="text-[12px] tabular-nums text-ink3">
                      {stage.medianDays != null ? `${stage.medianDays.toFixed(1)}d median` : '—'}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <div className="grid gap-3 md:grid-cols-2">
              <section className="rounded-lg border border-edge bg-panel p-3">
                <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <LayersIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                  Channel conversion
                </h3>
                {report.channelConversion.length === 0 ? (
                  <p className="text-ink3">No submitted channels recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-start tabular-nums">
                      <thead className="border-b border-edge text-[12px] text-ink3">
                        <tr>
                          <th className="py-1 text-start font-medium">Channel</th>
                          <th className="py-1 text-end font-medium">Sent</th>
                          <th className="py-1 text-end font-medium">Int %</th>
                          <th className="py-1 text-end font-medium">Offer %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--jobs-hairline)]">
                        {report.channelConversion.map((ch) => (
                          <tr key={ch.channel}>
                            <td className="py-1.5 font-medium text-ink">{ch.label}</td>
                            <td className="py-1.5 text-end text-ink2">{ch.submitted}</td>
                            <td className="py-1.5 text-end text-ink2">
                              {ch.interviewRate.toFixed(0)}%
                            </td>
                            <td className="py-1.5 text-end text-ink2">
                              {ch.offerRate.toFixed(0)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-lg border border-edge bg-panel p-3">
                <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <TrendingUpIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                  Replies by match score
                </h3>
                {report.matchBandBreakdown.length === 0 ? (
                  <p className="text-ink3">Link résumés to score conversion across match bands.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-start tabular-nums">
                      <thead className="border-b border-edge text-[12px] text-ink3">
                        <tr>
                          <th className="py-1 text-start font-medium">Score band</th>
                          <th className="py-1 text-end font-medium">Sent</th>
                          <th className="py-1 text-end font-medium">Reply %</th>
                          <th className="py-1 text-end font-medium">Int %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--jobs-hairline)]">
                        {report.matchBandBreakdown.map((band) => (
                          <tr key={band.band}>
                            <td className="py-1.5 font-medium text-ink">{band.band}</td>
                            <td className="py-1.5 text-end text-ink2">{band.submitted}</td>
                            <td className="py-1.5 text-end text-ink2">
                              {band.responseRate.toFixed(0)}%
                            </td>
                            <td className="py-1.5 text-end text-ink2">
                              {band.interviewRate.toFixed(0)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            {report.transitions.length > 0 || report.fastestEmployers.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {report.transitions.length > 0 ? (
                  <section className="rounded-lg border border-edge bg-panel p-3">
                    <h3 className="mb-2 text-[13px] font-semibold text-ink">Stage transitions</h3>
                    <ul className="grid gap-1 text-ink2">
                      {report.transitions.slice(0, 6).map((tr) => (
                        <li
                          key={`${tr.fromStatus}-${tr.toStatus}`}
                          className="flex items-center justify-between"
                        >
                          <span>
                            {statusLabel(tr.fromStatus as ApplicationStatus)} →{' '}
                            <strong className="text-ink">
                              {statusLabel(tr.toStatus as ApplicationStatus)}
                            </strong>
                          </span>
                          <span className="tabular-nums text-ink3">
                            {tr.count}×
                            {tr.medianDays != null ? ` · ${tr.medianDays.toFixed(1)}d median` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {report.fastestEmployers.length > 0 ? (
                  <section className="rounded-lg border border-edge bg-panel p-3">
                    <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                      <Building2Icon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                      Fastest replying employers
                    </h3>
                    <ul className="grid gap-1 text-ink2">
                      {report.fastestEmployers.slice(0, 6).map((emp) => (
                        <li key={emp.company} className="flex items-center justify-between">
                          <span className="truncate font-medium text-ink">{emp.company}</span>
                          <span className="shrink-0 tabular-nums text-ink3">
                            {emp.medianResponseDays != null
                              ? `${emp.medianResponseDays.toFixed(1)}d · `
                              : ''}
                            {emp.interviews} int
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            ) : null}

            {(report.jobTypeConversion?.length ?? 0) > 0 ||
            (report.leadSourceConversion?.length ?? 0) > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {(report.jobTypeConversion?.length ?? 0) > 0 ? (
                  <section className="rounded-lg border border-edge bg-panel p-3">
                    <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                      <BriefcaseBusinessIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                      Conversion by job type
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-start tabular-nums">
                        <thead className="border-b border-edge text-[12px] text-ink3">
                          <tr>
                            <th className="py-1 text-start font-medium">Type</th>
                            <th className="py-1 text-end font-medium">Sent</th>
                            <th className="py-1 text-end font-medium">Reply %</th>
                            <th className="py-1 text-end font-medium">Int %</th>
                            <th className="py-1 text-end font-medium">Reply d</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--jobs-hairline)]">
                          {report.jobTypeConversion!.map((jt) => (
                            <tr key={jt.employmentType}>
                              <td className="py-1.5 font-medium text-ink">{jt.label}</td>
                              <td className="py-1.5 text-end text-ink2">{jt.submitted}</td>
                              <td className="py-1.5 text-end text-ink2">
                                {jt.responseRate.toFixed(0)}%
                              </td>
                              <td className="py-1.5 text-end text-ink2">
                                {jt.interviewRate.toFixed(0)}%
                              </td>
                              <td className="py-1.5 text-end text-ink3">
                                {jt.medianDaysToReply != null
                                  ? `${jt.medianDaysToReply.toFixed(1)}d`
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}

                {(report.leadSourceConversion?.length ?? 0) > 0 ? (
                  <section className="rounded-lg border border-edge bg-panel p-3">
                    <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                      <Share2Icon className="h-3.5 w-3.5 text-ink3" aria-hidden />
                      Conversion by lead source
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-start tabular-nums">
                        <thead className="border-b border-edge text-[12px] text-ink3">
                          <tr>
                            <th className="py-1 text-start font-medium">Source</th>
                            <th className="py-1 text-end font-medium">Sent</th>
                            <th className="py-1 text-end font-medium">Reply %</th>
                            <th className="py-1 text-end font-medium">Int %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--jobs-hairline)]">
                          {report.leadSourceConversion!.slice(0, 6).map((ls) => (
                            <tr key={ls.leadSource}>
                              <td className="py-1.5 font-medium text-ink">{ls.label}</td>
                              <td className="py-1.5 text-end text-ink2">{ls.submitted}</td>
                              <td className="py-1.5 text-end text-ink2">
                                {ls.responseRate.toFixed(0)}%
                              </td>
                              <td className="py-1.5 text-end text-ink2">
                                {ls.interviewRate.toFixed(0)}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}

            {(report.diagnosticTips?.length ?? 0) > 0 ? (
              <section className="grid gap-2 rounded-lg border border-edge bg-panel2/40 p-3">
                <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <LightbulbIcon className="h-3.5 w-3.5 text-warn" aria-hidden />
                  How to get hired faster — funnel diagnostics
                </h3>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {report.diagnosticTips!.map((tip) => (
                    <li
                      key={tip.id}
                      className="flex flex-col justify-between gap-1.5 rounded-lg border border-edge bg-panel p-2.5"
                    >
                      <div>
                        <p className="font-semibold text-ink">{tip.title}</p>
                        <p className="mt-0.5 text-ink3">{tip.detail}</p>
                      </div>
                      {tip.actionLabel && tip.actionPath ? (
                        <Link
                          to={tip.actionPath}
                          onClick={onClose}
                          className="inline-flex items-center gap-1 self-start font-medium text-accent hover:underline"
                        >
                          {tip.actionLabel}
                          <ArrowRightIcon className="h-3 w-3" aria-hidden />
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}
    </PipelineDialog>
  );
}
