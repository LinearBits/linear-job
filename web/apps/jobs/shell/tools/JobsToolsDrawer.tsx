import { useMemo, useState } from 'react';
import { SparklesIcon } from 'lucide-react';
import { JobsSheet } from '@jobs/shell/components/JobsSheet';
import {
  jobsFeatureRegistry,
  type BuiltInJobsToolId,
  type JobsFeatureSpec,
} from '@jobs/lib/featureRegistry';
import type { JobsToolContext } from './jobsToolTypes';
import {
  QuestionPredictorPanel,
  QueueAndATSPanel,
  SmartApplyPanel,
} from './SmartApplyToolPanel';
import {
  FollowUpSequencePanel,
  PipelineBulkPanel,
  PipelineForecastPanel,
  PipelineHealthPanel,
} from './PipelineToolsPanel';
import {
  CompanyRadarPanel,
  JDAnalyzerPanel,
  ResumeFitAndAuditPanel,
} from './DiscoveryResumeToolsPanel';
import {
  AnswerReadinessPanel,
  CoverLetterVariantsPanel,
  InboxSLAPanel,
} from './WritingInboxToolsPanel';
import {
  InterviewDossierAndMocksPanel,
  NetworkWarmPathsPanel,
  OfferModelerPanel,
  WorkSearchCompliancePanel,
} from './CareerOffersToolsPanel';
import {
  CapabilitiesInspectorPanel,
  EmployerInsightsPanel,
} from './EmployerCapabilitiesPanel';

export function JobsToolsDrawer({
  toolId,
  context,
  onSelectTool,
  onClose,
}: {
  readonly toolId: BuiltInJobsToolId;
  readonly context?: JobsToolContext | undefined;
  readonly onSelectTool: (id: BuiltInJobsToolId) => void;
  readonly onClose: () => void;
}) {
  const [filter, setFilter] = useState('');
  const allTools = useMemo(() => jobsFeatureRegistry.listAll(), []);
  const filteredTools = useMemo(
    () => (filter.trim() ? jobsFeatureRegistry.search(filter) : allTools),
    [allTools, filter],
  );
  const active: JobsFeatureSpec =
    jobsFeatureRegistry.get(toolId) ?? allTools[0]!;

  return (
    <JobsSheet
      open
      onClose={onClose}
      title={active.label}
      subtitle={active.summary}
      icon={SparklesIcon}
      hue="indigo"
      size="xl"
      scrollResetKey={toolId}
    >
      <div className="grid gap-4">
        <div className="grid gap-2 border-b border-edge pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="jobs-tools-filter"
              name="toolsFilter"
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter 19+ elastic Career OS tools..."
              aria-label="Filter Career OS tools"
              className="h-8 min-w-48 flex-1 rounded-md border border-edge bg-panel px-2.5 text-[12px] text-ink"
            />
            <span className="text-[12px] text-ink3">
              {filteredTools.length} tools available
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Career OS tools">
            {filteredTools.map((tool) => {
              const selected = tool.id === active.id;
              return (
                <button
                  key={tool.id}
                  tabIndex={0}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onSelectTool(tool.id as BuiltInJobsToolId)}
                  className={
                    selected
                      ? 'jobs-btn-hue h-8 px-2.5 text-[12px]'
                      : 'jobs-btn-soft h-8 px-2.5 text-[12px]'
                  }
                >
                  {tool.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div role="tabpanel" aria-label={active.label}>
          {renderToolPanel(active.id as BuiltInJobsToolId, context)}
        </div>
      </div>
    </JobsSheet>
  );
}

function renderToolPanel(toolId: BuiltInJobsToolId, context?: JobsToolContext) {
  switch (toolId) {
    case 'smart-apply':
      return <SmartApplyPanel context={context} />;
    case 'question-predictor':
      return <QuestionPredictorPanel context={context} />;
    case 'queue-optimizer':
      return <QueueAndATSPanel />;
    case 'pipeline-health':
      return <PipelineHealthPanel />;
    case 'pipeline-bulk':
      return <PipelineBulkPanel context={context} />;
    case 'pipeline-forecast':
      return <PipelineForecastPanel />;
    case 'follow-up-sequence':
      return <FollowUpSequencePanel context={context} />;
    case 'jd-analyzer':
      return <JDAnalyzerPanel context={context} />;
    case 'company-radar':
      return <CompanyRadarPanel />;
    case 'resume-fit-matrix':
      return <ResumeFitAndAuditPanel context={context} />;
    case 'cover-letter-studio':
      return <CoverLetterVariantsPanel context={context} />;
    case 'answer-readiness':
      return <AnswerReadinessPanel />;
    case 'inbox-sla':
      return <InboxSLAPanel />;
    case 'interview-dossier':
      return <InterviewDossierAndMocksPanel context={context} />;
    case 'network-warm-paths':
      return <NetworkWarmPathsPanel />;
    case 'offer-modeler':
      return <OfferModelerPanel />;
    case 'work-search-audit':
      return <WorkSearchCompliancePanel />;
    case 'employer-insights':
      return <EmployerInsightsPanel context={context} />;
    case 'capabilities':
      return <CapabilitiesInspectorPanel />;
    default:
      return <SmartApplyPanel context={context} />;
  }
}
