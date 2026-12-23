import { BookOpenCheckIcon } from 'lucide-react';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import type { SalaryConfidence, SalaryInsightsResponse } from './salaryInsightsApi';
import { CONFIDENCE_RULES } from './components/SalaryInsightsCharts';

const CONFIDENCE_ORDER: readonly SalaryConfidence[] = ['high', 'medium', 'low', 'insufficient'];
const CONFIDENCE_DOT: Readonly<Record<SalaryConfidence, string>> = {
  high: 'bg-good',
  medium: 'bg-warn',
  low: 'bg-accent',
  insufficient: 'bg-ink3/50',
};

/**
 * How to read the page, in a side sheet opened from the command row's More
 * menu: where the numbers come from, what the sample-size rules are and what
 * each confidence level means. Server methodology wins when it is present;
 * otherwise the published defaults explain the same rules.
 */
export function SalaryMethodology({
  data,
  onClose,
}: {
  data: SalaryInsightsResponse;
  onClose: () => void;
}) {
  return (
    <SideSheet
      title="How to read these numbers"
      subtitle="Sources, sample sizes and confidence"
      icon={BookOpenCheckIcon}
      hue="teal"
      onClose={onClose}
    >
      <MethodologyBody data={data} />
    </SideSheet>
  );
}

function MethodologyBody({ data }: { data: SalaryInsightsResponse }) {
  const rules = data.methodology;
  return (
    <div className="p-3 sm:p-4">
      <div className="space-y-2.5 text-[length:var(--fs-xs,0.75rem)] leading-relaxed text-ink3">
        <p>
          <span className="font-medium text-ink2">This view.</span>{' '}
          {data.disclosed.toLocaleString()} of {data.total.toLocaleString()} tracked postings list a{' '}
          {data.currency} range
          {typeof data.sampleSize === 'number'
            ? `; ${data.sampleSize.toLocaleString()} of them are complete ranges behind the figures`
            : ''}
          . All amounts are yearly.
        </p>
        <p>
          <span className="font-medium text-ink2">Source.</span>{' '}
          {rules
            ? `${rules.source[0]?.toUpperCase() ?? ''}${rules.source.slice(1)}, ${rules.basis}.`
            : 'Employer-disclosed ranges in tech postings, annualized.'}{' '}
          Hourly and monthly pay is converted to a yearly figure. Currencies are never mixed or
          converted.
        </p>
        <p>
          <span className="font-medium text-ink2">Sample size.</span> A group is published only with
          at least {rules?.minimumSampleSize ?? 5} complete ranges from{' '}
          {rules?.minimumCompanyCount ?? 2} different companies, so one employer can’t set the
          number. One-sided ranges (“from $120K”) count toward disclosure but not percentiles.
        </p>
        {rules?.outlierPolicy ? (
          <p>
            <span className="font-medium text-ink2">Outliers.</span> Extreme ranges are left out of
            large title groups
            {rules.minimumOutlierCohort
              ? ` (${rules.minimumOutlierCohort.toLocaleString()}+ ranges)`
              : ''}
            ; smaller groups keep every value.
          </p>
        ) : null}
        <div>
          <p className="font-medium text-ink2">Confidence</p>
          <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            {CONFIDENCE_ORDER.map((level) => (
              <div key={level} className="contents">
                <dt className="inline-flex items-center gap-1.5 font-medium capitalize text-ink2">
                  <span aria-hidden className={`size-1.5 rounded-full ${CONFIDENCE_DOT[level]}`} />
                  {level}
                </dt>
                <dd>{CONFIDENCE_RULES[level]}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p>
          Posted ranges describe offers employers advertise, not what people are actually paid. Use
          the middle 50% as the realistic band.
        </p>
      </div>
    </div>
  );
}
