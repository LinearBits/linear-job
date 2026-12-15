import { useId } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Activity, Banknote } from 'lucide-react';
import { JobsSegmented, type JobsSegment } from '@jobs/design/components/JobsCommandRow';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { SalaryInsightsPage } from '@jobs/shell/salaries/SalaryInsightsPage';
import { MarketPulsePage } from './pulse/MarketPulsePage';

type MarketView = 'trends' | 'salaries';

const VIEWS: readonly (JobsSegment<MarketView> & { to: string })[] = [
  { id: 'trends', label: 'Trends', icon: Activity, hue: 'sky', to: JOBS_PATHS.market },
  { id: 'salaries', label: 'Salaries', icon: Banknote, hue: 'emerald', to: JOBS_PATHS.salaries },
];

/**
 * Market & Salaries: one page with a Trends ⇄ Salaries switch in its command
 * row. Both routes (`/market`, `/market/salaries`) stay addressable; each view
 * renders the switch inside its own command row so the page opens on one row,
 * and its body is the tab panel the switch controls.
 */
export function MarketHubPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const baseId = useId();
  const activeId: MarketView = pathname.startsWith(JOBS_PATHS.salaries) ? 'salaries' : 'trends';
  const views = (
    <JobsSegmented
      label="Market views"
      className="max-w-full overflow-x-auto [scrollbar-width:none]"
      value={activeId}
      options={VIEWS}
      idPrefix={baseId}
      size="sm"
      onChange={(id) => {
        const next = VIEWS.find((view) => view.id === id);
        if (next && id !== activeId) void navigate(next.to);
      }}
    />
  );
  const viewPanel = {
    id: `${baseId}-panel-${activeId}`,
    labelledBy: `${baseId}-tab-${activeId}`,
  };

  return activeId === 'salaries' ? (
    <SalaryInsightsPage views={views} viewPanel={viewPanel} />
  ) : (
    <MarketPulsePage views={views} viewPanel={viewPanel} />
  );
}
