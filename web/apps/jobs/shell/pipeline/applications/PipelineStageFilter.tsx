import { LayersIcon } from 'lucide-react';
import { JobsStatPills, type JobsStat } from '@jobs/design/components/JobsCommandRow';
import { PIPELINE_STAGES, type PipelineStageId } from '@jobs/shell/hub/applications/pipelineMeta';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';
import type { stageCounts } from './PipelineBoard';

/**
 * The stage filter on the Applications filter row: one pill that lists every
 * stage with its count. A picked stage shows on the pill with a clear button.
 */
export function PipelineStageFilter({
  activeStage,
  stageTotals,
  onSelectStage,
}: {
  activeStage: PipelineStageId | 'all';
  stageTotals: ReturnType<typeof stageCounts>;
  onSelectStage: (stage: PipelineStageId | 'all') => void;
}) {
  const active = PIPELINE_STAGES.find((stage) => stage.id === activeStage);
  const picked = active ? `${active.label} · ${stageTotals[active.id].total}` : null;
  return (
    <FilterDropdown
      label="Stage"
      // The table has a "Stage" column button too; this one says it filters.
      ariaLabel={picked ? `Stage filter: ${picked}` : 'Stage filter'}
      icon={LayersIcon}
      value={picked}
      active={Boolean(active)}
      onClear={() => onSelectStage('all')}
      width={240}
    >
      {(close) => {
        const items: JobsStat[] = PIPELINE_STAGES.map((stage) => ({
          id: stage.id,
          label: stage.label,
          value: stageTotals[stage.id].total,
          hue: stage.hue,
          title: `${stage.hint}. Show only ${stage.label}.`,
          active: activeStage === stage.id,
          onClick: () => {
            onSelectStage(activeStage === stage.id ? 'all' : stage.id);
            close();
          },
        }));
        return (
          <div className="p-2">
            <JobsStatPills label="Filter by stage" className="jobs-stats--stack" items={items} />
          </div>
        );
      }}
    </FilterDropdown>
  );
}
