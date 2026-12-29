import { useMemo, type Ref } from 'react';
import { PageStack, PanelBoundary, SplitView } from '@linearbits/sdk/ui';
import { ResumeInsightLayer } from '@jobs/shell/resume-insight/ResumeInsightLayer';
import { toJobsResumeMapping } from '../lib/jobsResumeBridge';
import type { ParserResult } from '../lib/types';
import type { CopyState } from '../lib/useCopyFeedback';
import type { ProfileDisplay } from '../lib/useProfileDisplay';
import { ReviewNotices } from './ResultBanners';
import { ResultInspector } from './ResultInspector';
import { ResultToolbar, type ResumeView } from './ResultToolbar';
import { ResumeDetails } from './ResumeDetails';
import { ResumeInsights } from './ResumeInsights';
import { StructuredDataPanel } from './StructuredDataPanel';

export function ResultWorkspace({
  result,
  view,
  onViewChange,
  display,
  canUndo,
  onUndo,
  copyState,
  onCopy,
  onEdit,
  notices,
  corrected,
  json,
  headingRef,
}: {
  readonly result: ParserResult;
  readonly view: ResumeView;
  readonly onViewChange: (view: ResumeView) => void;
  readonly display: ProfileDisplay;
  readonly canUndo: boolean;
  readonly onUndo: () => void;
  readonly copyState: CopyState;
  readonly onCopy: () => void;
  readonly onEdit: () => void;
  readonly notices: readonly string[];
  readonly corrected: boolean;
  readonly json: string;
  readonly headingRef: Ref<HTMLHeadingElement>;
}) {
  const mapping = useMemo(() => toJobsResumeMapping(result.resume), [result.resume]);
  return (
    <SplitView
      inspectorTitle="Reading summary"
      width="20rem"
      inspector={<ResultInspector result={result} />}
      inspectorResetKeys={[result]}
    >
      <PageStack>
        <ResultToolbar
          view={view}
          onViewChange={onViewChange}
          display={display}
          canUndo={canUndo}
          onUndo={onUndo}
          copyState={copyState}
          onCopy={onCopy}
          onEdit={onEdit}
        />

        <ReviewNotices notices={notices} corrected={corrected} onReview={onEdit} />

        {view === 'profile' ? (
          <PanelBoundary what="the résumé profile" resetKeys={[result.resume]}>
            <ResumeInsightLayer resume={mapping} audience="candidate" eager>
              <ResumeDetails
                resume={result.resume}
                showHighlights={display.highlights}
                showEmptySections={display.emptySections}
                headingRef={headingRef}
              />
            </ResumeInsightLayer>
          </PanelBoundary>
        ) : (
          <StructuredDataPanel json={json} candidate={result.resume.name} />
        )}

        <ResumeInsights resume={result.resume} />
      </PageStack>
    </SplitView>
  );
}
