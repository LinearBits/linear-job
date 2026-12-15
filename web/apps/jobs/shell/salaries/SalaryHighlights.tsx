import type { ReactNode } from 'react';
import { MarketCard } from '@jobs/shell/market/marketUi';
import type { SalaryComparisonRow, SalaryInsightsResponse } from './salaryInsightsApi';
import { formatSalary, hasAmount, TrendValue } from './components/SalaryInsightsCharts';

function Highlight({ label, title, detail }: { label: string; title: string; detail: ReactNode }) {
  return (
    <div className="min-w-0 py-2.5 first:pt-0 last:pb-0">
      <p className="text-[length:var(--fs-xs,0.75rem)] font-medium text-ink3">{label}</p>
      <p
        className="mt-0.5 truncate text-[length:var(--fs-sm,0.8125rem)] font-semibold text-ink"
        title={title}
      >
        {title}
      </p>
      <div className="text-[length:var(--fs-xs,0.75rem)] text-ink3">{detail}</div>
    </div>
  );
}

/** The few facts worth reading first, computed from the titles on screen. */
export function SalaryHighlights({
  data,
  titles,
}: {
  data: SalaryInsightsResponse;
  titles: readonly SalaryComparisonRow[];
}) {
  const topPaid =
    titles
      .filter((row): row is SalaryComparisonRow & { median: number } => hasAmount(row.median))
      .sort((a, b) => b.median - a.median)[0] ?? null;
  const trended = titles.filter(
    (row): row is SalaryComparisonRow & { changePercent90d: number } =>
      typeof row.changePercent90d === 'number' && Number.isFinite(row.changePercent90d),
  );
  const fastest =
    trended
      .filter((row) => row.changePercent90d > 0)
      .sort((a, b) => b.changePercent90d - a.changePercent90d)[0] ?? null;
  const remoteMedian = data.workModes.find((row) => row.key === 'remote')?.median ?? null;
  const onSiteMedian = data.workModes.find((row) => row.key === 'on-site')?.median ?? null;
  const medians =
    hasAmount(remoteMedian) && hasAmount(onSiteMedian)
      ? { remote: remoteMedian, onSite: onSiteMedian }
      : null;
  const remotePremium = medians ? medians.remote - medians.onSite : null;

  if (!topPaid && !fastest && remotePremium === null && trended.length === 0) return null;

  return (
    <MarketCard title="What stands out">
      <div className="divide-y divide-[var(--jobs-hairline)]">
        {topPaid ? (
          <Highlight
            label="Highest median"
            title={topPaid.label}
            detail={`${formatSalary(topPaid.median, data.currency)} median`}
          />
        ) : null}
        {trended.length > 0 ? (
          <Highlight
            label="Fastest-growing title"
            title={fastest ? fastest.label : 'No title is rising yet'}
            detail={
              fastest ? (
                <>
                  <TrendValue value={fastest.changePercent90d} /> over 90 days
                </>
              ) : (
                'Every median on screen is flat or down over 90 days.'
              )
            }
          />
        ) : null}
        {medians && remotePremium !== null ? (
          <Highlight
            label="Remote vs. on-site"
            title={
              Math.abs(remotePremium) < medians.onSite * 0.02
                ? 'About the same'
                : `Remote ${remotePremium >= 0 ? '+' : '−'}${formatSalary(Math.abs(remotePremium), data.currency)}`
            }
            detail={`Medians: ${formatSalary(medians.remote, data.currency)} remote · ${formatSalary(medians.onSite, data.currency)} on-site`}
          />
        ) : null}
      </div>
    </MarketCard>
  );
}
